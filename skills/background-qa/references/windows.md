# Windows 后台交互

## 运行门槛

先看 [版本和边界](windows-review.md)。只为获准测试的经典桌面程序使用这一条路径。在可信构建和测试专用环境中确认以下条件后，才传 `--isolated-app`。

- 程序支持独立实例、独立测试配置和临时数据。不会经单实例转交、外部启动器、托盘通知、提权窗口、剪贴板监视或系统热键影响用户。未确认时只做离屏测试，或使用关闭剪贴板及目录共享的一次性虚拟机。
- 核对 EXE 来源、测试构建路径、哈希及启动参数。不要用商店应用、系统程序、浏览器、命令解释器或安装包。仅提供合成样例的绝对路径，禁止传递用户文档、外部链接、令牌及可执行指令。只有测试程序支持相关参数时才指定参数。
- 测试仅涉及当前窗口中可安全重复、无外部副作用的操作。不能用 Ctrl+C、Ctrl+V、剪贴板菜单、系统文件选择器、启动外部链接或切换应用。应用另开对话框或重建窗口时停止，改用项目自带测试。
- 先执行 `node scripts/windows.mjs doctor`。它只核对本机的 v0.3.0 EXE 长度与 SHA-256，不启动程序。默认检查 `$HOME\.background-qa\agent-workspace-windows.exe`。可将 `BGQA_RUNTIME` 指向可信专用绝对目录，或用 `BGQA_WORKSPACE_EXE` 指定本地绝对路径。不要双击该文件。

启动前检查同名进程。若用户正在运行同名程序，不得改名、结束进程或附加窗口来绕过限制。改用独立测试入口或虚拟机。

## 从观察到复现

示例在技能目录运行，请把示例 EXE 替换为核实过的测试构建。第一轮保存初始状态，不做点击。测试目录、文件和每次启动的进程都必须可丢弃。

```powershell
$exe = (Get-Item -LiteralPath 'D:\qa\build\SampleApp.exe').FullName
$plan = Join-Path ([IO.Path]::GetTempPath()) ("qa-" + [guid]::NewGuid().ToString('N') + ".json")
@{ exe=$exe; sha256=(Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash
   args=@(); steps=@() } | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $plan -Encoding utf8
node scripts/windows.mjs $plan --isolated-app
```

从输出的 `evidenceDir` 查看 `001.png`，核对画面、尺寸及可执行动作。根据真实窗口重写 `steps`，使用相同命令在新实例重放。样例是给临时编辑框输入文字后撤销，仅在该位置确实为目标控件时使用。

```json
[
  ["wait", 350],
  ["tap", 160, 120],
  ["type", "QA 样例"],
  ["key", "ctrl+z"]
]
```

坐标取原始 PNG 左上角起的整数像素。每轮最多 24 步，单次等待 0–3000 毫秒，文本限 500 个 UTF-16 单元，不含控制字符。按键可选 `enter tab escape up down left right backspace space home end` 以及 `ctrl+a ctrl+z ctrl+y ctrl+f ctrl+l ctrl+b ctrl+i ctrl+s`。只在确认保存目标为可丢弃文件时使用保存快捷键。需要 AI 视觉探索时先读 [模型与授权](vision.md)。

## 证据与故障

- 适配器只以受限 MCP 模式运行，使用新桌面和精确到 EXE 的白名单，关闭 viewer 及修改注册表的渲染选项。启动前检查同名进程。每次输入前核对暂停状态、桌面、进程、顶层窗口、尺寸和位置范围。主程序截取、输入都通过绑定窗口完成。测试进程的部分配置与临时目录环境变量指向本次 `fixture`，这不能阻止程序通过系统 API 访问实际用户目录。
- 检查 `run.json`、编号 PNG 与项目产物。`evidence-only` 只代表收集到证据，逐步核对实际结果。`visual-assertion-passed` 仅表示模型断言通过。输入未生效、截图空白、弹窗、超时、窗口变化和已有同名进程均不算产品缺陷。先排除驱动兼容性。不会自动改用前台。
- 整轮约 180 秒，最多 48 张截图及 36 个动作。输出位于系统临时目录 `bgqa-win-*`。上游还在 `%LOCALAPPDATA%\agent-workspace-windows\<本次ID>` 保留清单、事件与截图，可能包含输入。不要上传原始日志。停止前检查本轮任务对象中的进程归属，无法确认时报告本次 ID、保留目录和未清理状态，禁止结束同名进程或批量清理。
