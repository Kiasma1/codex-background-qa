# Windows 隐藏桌面测试边界

仅在离屏测试无法验证所需交互时，才考虑 agent-workspace-windows。优先放进一次性虚拟机，关闭主机剪贴板和个人目录共享。隐藏桌面仍使用当前账户的文件和网络权限。无法保证不影响用户桌面时，跳过该项，继续后台检查并说明缺口。

## 版本核对

- [v0.3.0 发布记录](https://github.com/agent-sh/agent-workspace-windows/releases/tag/v0.3.0) 对应 [`2118f0f9287599b8d290924adfc9948871e1ccc5`](https://github.com/agent-sh/agent-workspace-windows/tree/2118f0f9287599b8d290924adfc9948871e1ccc5)。下表行号以此版本的 `src/` 为准。
- [GitHub 发布 API](https://api.github.com/repos/agent-sh/agent-workspace-windows/releases/tags/v0.3.0) 中 `agent-workspace-windows.exe` 为 7,724,032 字节，EXE 本身的 SHA-256 为 `b440aa2344081d768ac0576df506e882475ba33566496c35ce8ba18a35de246e`。
- 如使用该预编译文件，运行前用 `Get-FileHash -LiteralPath $exe -Algorithm SHA256` 核对。缺失或不符时停用该文件，记录预期值与实际值，复核来源和版本。不要自动更新预期值或下载最新版替代。摘要仅核对文件一致性，本次静态审阅未验证二进制与源码一致性。
- 另查了 [main 快照 `5ee3160e69600da5342c18cec25b84fe16484517`](https://github.com/agent-sh/agent-workspace-windows/tree/5ee3160e69600da5342c18cec25b84fe16484517)。新增的每屏 DPI 感知和 WPF 单击处理见 [main.rs:80–83](https://github.com/agent-sh/agent-workspace-windows/blob/5ee3160e69600da5342c18cec25b84fe16484517/src/main.rs#L80-L83) 与 [actions.rs:260–266](https://github.com/agent-sh/agent-workspace-windows/blob/5ee3160e69600da5342c18cec25b84fe16484517/src/actions.rs#L260-L266)，不计入发布版能力。

[主分支发布流程](https://github.com/agent-sh/agent-workspace-windows/blob/5ee3160e69600da5342c18cec25b84fe16484517/.github/workflows/release.yml) 使用 Cargo 锁文件构建并生成摘要。此处只核对了源码与发布元数据，未对 EXE 做可复现构建比对、签名验证或动态行为观测。运行时不安装随发行版附带的其他指令。服务器仍可能在本地保留应用输出、事件、截图和启动参数，停止工作区后也要保护这些文件。

## 只开放本次测试所需操作

| 检查点 | 执行限制 |
|---|---|
| [main.rs:51–72](https://github.com/agent-sh/agent-workspace-windows/blob/2118f0f9287599b8d290924adfc9948871e1ccc5/src/main.rs#L51-L72) | 只用 `mcp --permissions` 和非空应用白名单，空列表不限制程序。调用方另行固定测试 EXE 绝对路径、参数、工作目录和输出目录。禁用任意命令、终端、浏览器、外部配置与未审配方。 |
| [installer.rs:138–184](https://github.com/agent-sh/agent-workspace-windows/blob/2118f0f9287599b8d290924adfc9948871e1ccc5/src/installer.rs#L138-L184) | 禁止无参、双击和 `install`。安装器会弹窗或直接安装，改写 Claude 配置并尝试结束和重启 Claude。 |
| [viewer.rs:193](https://github.com/agent-sh/agent-workspace-windows/blob/2118f0f9287599b8d290924adfc9948871e1ccc5/src/viewer.rs#L193) | 置顶镜像窗口会显示在用户屏幕。固定 `open_viewer=false`，禁用 `viewer` 与 `workspace_open_viewer`。 |
| [ws.rs:241–285](https://github.com/agent-sh/agent-workspace-windows/blob/2118f0f9287599b8d290924adfc9948871e1ccc5/src/ws.rs#L241-L285) | 固定 `software_render=false`。启用后会写入当前用户的 WPF 注册表设置，已有的 `DisableHWAcceleration` 值可能无法还原。排除商店应用和会把请求转交现有用户窗口的程序。 |
| [actions.rs:553–564](https://github.com/agent-sh/agent-workspace-windows/blob/2118f0f9287599b8d290924adfc9948871e1ccc5/src/actions.rs#L553-L564) 与 [ws.rs:545–567](https://github.com/agent-sh/agent-workspace-windows/blob/2118f0f9287599b8d290924adfc9948871e1ccc5/src/ws.rs#L545-L567) | 常见复制、剪切、粘贴组合键由工具拦截，私有文本写入 `clipboard.txt`。应用菜单等仍可能操作系统剪贴板。只用合成数据，禁用共享剪贴板路径。真实剪贴板测试留在隔离虚拟机。 |
| [ws.rs:184–204](https://github.com/agent-sh/agent-workspace-windows/blob/2118f0f9287599b8d290924adfc9948871e1ccc5/src/ws.rs#L184-L204) | 每轮新建独立工作区、配置和样本副本。停止逻辑还按清单 PID 结束进程，避免复用旧清单或批量清理。只关闭能确认属于本次测试的进程。 |

## 验收证据

[win.rs:367–400](https://github.com/agent-sh/agent-workspace-windows/blob/2118f0f9287599b8d290924adfc9948871e1ccc5/src/win.rs#L367-L400) 通过 PrintWindow 截取窗口，[win.rs:447–465](https://github.com/agent-sh/agent-workspace-windows/blob/2118f0f9287599b8d290924adfc9948871e1ccc5/src/win.rs#L447-L465) 和 [win.rs:641–678](https://github.com/agent-sh/agent-workspace-windows/blob/2118f0f9287599b8d290924adfc9948871e1ccc5/src/win.rs#L641-L678) 通过窗口消息模拟输入。先核对目标窗口、进程和桌面归属，再以状态变化、有效截图或文件回读判断结果。空白截图、输入未确认、单实例转交都标记为未验证，禁止自动切换到用户前台。真实焦点、输入法与鼠标捕获需在独立活动桌面复测。
