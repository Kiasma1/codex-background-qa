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

## TypeX 整段输入与重开

测试 TypeX 0.5.1 的中文整段输入时，使用专用命令。普通 `windows.mjs` 的 `type` 通过上游发送独立字符，Winit 0.30 可能丢弃这一类消息。不要用普通入口启动会迁移个人数据的 TypeX。专用命令要求 Node.js 24 和本机 Python 3.12 标准库。默认使用 `%LOCALAPPDATA%\Programs\Python\Python312\python.exe`，其他安装位置由 `BGQA_PYTHON` 指定可信的本地 python.exe 绝对路径。

先按上文核对构建来源、哈希和隔离条件。将示例中的路径替换为已验证的测试构建。测试计划只接受一个 `type` 步骤，内容需为合成单行可打印文本，上限 500 个 UTF-16 单元。禁止提供文档路径、启动参数或视觉操作。

```powershell
node scripts/windows.mjs doctor
$exe = (Get-Item -LiteralPath 'D:\qa\build\TypeX.exe' -ErrorAction Stop).FullName
$plan = Join-Path ([IO.Path]::GetTempPath()) ("qa-" + [guid]::NewGuid().ToString('N') + ".json")
@{ exe=$exe
   sha256=(Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash
   steps=,('type','潮位记录，中文标点、English 和 0.03 米。')
} | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $plan -Encoding utf8
node scripts/typex.mjs $plan --isolated-app
```

- 命令在 `bgqa-typex-*` 内新建测试文稿，输入和重开各用全新隐藏桌面、进程和 `TYPEX_DATA_DIR`。已有同名进程、控制暂停、窗口不唯一或无法确认归属时停止。等待文稿主窗口稳定，排除 Winit 辅助窗口。
- 仅一次性 Python 工作线程绑定本次隐藏桌面，无切换桌面的权限。它核对桌面与进程、类名、文稿标题和窗口状态，用一对无字符按键消息包住连续 UTF-16 字符消息。上游程序保持原样。加 `--legacy` 可在同样隔离条件下跑旧方式对照。
- 查看命令输出的 `evidenceDir` 和 `run.json`。只有退出码为 0、`passed` 为真且两次 `closed` 均为真才算通过。程序先核对原文件未变和完整草稿，再保存、核对 UTF-8 字节、草稿清除及两版历史。重开后在开头输入 `!`，核对完整草稿和未变的磁盘文件。每轮失败保留证据，禁止往同一文稿盲目重发。后台队列投递无法保证每次都连续，必须以回读为准。
- 该测试覆盖已确定的文本输入，真实拼音组词、候选选择及图形显示需另验。合成文本将保存在本机测试记录中。

## 证据与故障

- 适配器只以受限 MCP 模式运行，使用新桌面和精确到 EXE 的白名单，关闭 viewer 及修改注册表的渲染选项。启动前检查同名进程。每次输入前核对暂停状态、桌面、进程、顶层窗口、尺寸和位置范围。主程序截取、输入都通过绑定窗口完成。测试进程的部分配置与临时目录环境变量指向本次 `fixture`，这不能阻止程序通过系统 API 访问实际用户目录。
- 检查 `run.json`、编号 PNG 与项目产物。`evidence-only` 只代表收集到证据，逐步核对实际结果。`visual-assertion-passed` 仅表示模型断言通过。输入未生效、截图空白、弹窗、超时、窗口变化和已有同名进程均不算产品缺陷。先排除驱动兼容性。不会自动改用前台。
- 整轮约 180 秒，最多 48 张截图及 36 个动作。输出位于系统临时目录 `bgqa-win-*`。上游还在 `%LOCALAPPDATA%\agent-workspace-windows\<本次ID>` 保留清单、事件与截图，可能包含输入。不要上传原始日志。停止前检查本轮任务对象中的进程归属，无法确认时报告本次 ID、保留目录和未清理状态，禁止结束同名进程或批量清理。
