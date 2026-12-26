<p align="center">
  <img src="docs/banner.svg" alt="Background QA for AI agents — Run tests. Keep your desktop." width="100%">
</p>

<p align="center">
  <a href="https://github.com/Kiasma1/agent-background-qa/actions/workflows/qa.yml"><img src="https://github.com/Kiasma1/agent-background-qa/actions/workflows/qa.yml/badge.svg" alt="Windows QA"></a>
  <img src="https://img.shields.io/badge/Agent_Skills-background--qa-165D98?style=flat" alt="Agent Skills • background-qa">
  <img src="https://img.shields.io/badge/Node.js-24-24775E?style=flat" alt="Node.js 24 recommended">
  <img src="https://img.shields.io/badge/Windows_runtime-PowerShell_7.2%2B-34476B?style=flat" alt="Windows runtime • PowerShell 7.2+">
</p>

<p align="center">
  <strong>让 AI 助手在后台模拟用户、复现 Bug。你继续用自己的电脑。</strong>
</p>

<p align="center">
  <a href="#安装">一键安装</a>　·　<a href="#独立验收与回归">独立验收</a>　·　<a href="#跨项目缺陷知识库">缺陷知识库</a>　·　<a href="#github-私有备份">私有备份</a>　·　<a href="#无打扰式智能体开发">开发愿景</a>　·　<a href="#第一次测试">第一次测试</a>　·　<a href="#运行边界">运行边界</a>　·　<a href="#常见问题">常见问题</a>　·　<a href="README.md">English</a>
</p>

---

`background-qa` 是一项可跨智能体宿主（Agent Harness）使用的技能。给它一项用户任务，它会先看项目已有的测试入口，再选无头浏览器、离屏渲染或 Windows 隐藏桌面。发现异常后，用新样本重跑，给出最短复现步骤和证据。

> 请用 `background-qa` 帮我测一下编辑器。新建一篇中文文稿，保存后重新打开，再试一次同名导出。检查内容有没有丢，旧文件有没有被覆盖。只报告问题，别动我的前台。

**默认不接管鼠标、键盘、剪贴板和窗口焦点。** 无法确认隔离时，跳过对应交互并说明原因，其他后台检查继续。

## 独立验收与回归

项目接入后，主助手在改动完成时执行 `node qa/regression/run.mjs auto`。用 `watch` 监听本次会话，用 `release` 执行交付检查。报告在各项目的 `qa/reports/<本轮>/index.html`。独立 QA 的观察与自动结果分列。详见[触发与交付条件](skills/background-qa/references/regression.md#触发与交付条件)。

交付时由可信适配器单独提供审阅者、任务、轮次、范围、必验集合和本地证据目录。只有自测、缺失附件或问题未复验时，保留待核或阻断状态。视觉验收单独判定。

适配器把 `trigger` 的完整结果交给 `runSuite`，无变更时快速范围没有自动项才扩大选例。人工项在封存前逐条核验。需要联动评审时，按[导出约定](skills/background-qa/references/regression.md#可选的界面评审交接)传递本地证据，导出不会重复执行或同步入库。

[联合验收与补测约定](docs/review-handoff.md) · [本地联调测试](tests/review-bridge.mjs)

采用统计区分稳定、过期和历史未知。可选的[来源复核](skills/background-qa/references/knowledge.md#追加经过复核的独立来源)先预览，核准后再追加。写入新格式前必须升级全部读写、恢复与备份端。

宿主支持独立上下文时，主助手按[独立验收步骤](skills/background-qa/references/independent-qa.md)委派新的 QA Agent。先根据产品要求独立设计测试，记录黑盒观察，再对照实现复验。没有独立子助手时，明确标为自测。项目在自己的 `qa/` 目录登记功能和历史用例，按[接入说明](skills/background-qa/references/regression.md)绑定本项目的可信执行器。清单数据不执行命令，历史失败与本轮结果分列。自动化通过后仍可有手动场景尚未执行。

## 安装

### 在你的 Agent 中使用

**[下载 ZIP](https://github.com/Kiasma1/agent-background-qa/archive/refs/heads/main.zip)** 并解压，或用 Git 获取仓库。准备 [Node.js 24](https://nodejs.org/)。注册技能只使用 Node.js 内置模块，无需下载浏览器或配置模型。

~~~sh
git clone --depth 1 https://github.com/Kiasma1/agent-background-qa.git
cd agent-background-qa
~~~

在仓库根目录选择一种安装方式。使用共享目录时，运行以下命令。

~~~sh
node install.mjs
node install.mjs --check
~~~

默认安装位置为 `~/.agents/skills/background-qa`。`--check` 只读核对安装内容。

| 宿主能力 | 安装与调用 |
| --- | --- |
| 支持共享技能目录 | [Codex](https://learn.chatgpt.com/docs/build-skills)、[Gemini CLI](https://geminicli.com/docs/cli/skills/)、[OpenCode](https://opencode.ai/docs/skills/) 和 [Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-skills) 等支持该目录的版本可使用默认安装。新开会话，让助手使用 `background-qa`。Codex 也可用 `$background-qa` 点名 |
| 使用其他技能目录 | 把**技能父目录的绝对路径**传给 `--skills-dir`。例如 [Claude Code](https://code.claude.com/docs/en/skills) 可用 `node install.mjs --skills-dir "$HOME/.claude/skills"`，复查时在同一命令末尾加 `--check` |
| 只支持读文件和运行命令 | 给出可信本地副本中 [SKILL.md](skills/background-qa/SKILL.md) 的绝对路径，让助手先读该文件，再从它所在的目录定位脚本和参考资料 |
| 不能运行命令 | 可根据需求制定测试计划，清楚标明哪些步骤尚未执行 |

技能能否自动发现，取决于宿主版本、配置和权限。项目原有的命令行测试可以直接使用。需要网页交互时，按 [Web 指南](skills/background-qa/references/web.md) 准备独立浏览器环境。Windows 隐藏桌面另需下方运行环境。

### Windows x64 一键安装

准备 [PowerShell 7.2+](https://aka.ms/powershell) 和 [Node.js 24 x64](https://nodejs.org/)（含 npm）。双击解压目录中的 [Install.cmd](Install.cmd)，或在仓库根目录执行以下命令。安装只面向当前用户，无需管理员权限或模型密钥。

~~~powershell
pwsh -NoProfile -File .\install.ps1
~~~

使用自定义技能目录时，在命令末尾加 `-SkillsDir "$HOME/.claude/skills"` 等绝对路径。看到 `Ready.` 后，在宿主的新会话中试用。

<details>
<summary><strong>安装器会下载什么、写到哪里？</strong></summary>

| 位置 | 内容 |
| --- | --- |
| `$HOME\.agents\skills\background-qa` | 默认用户级技能，跨项目复用 |
| `$HOME\.background-qa` | npm 依赖、校验过 SHA-256 的工作区程序、专用 Chrome for Testing |
| `$HOME\.background-qa-backups` | 升级已识别的未修改旧版时，完整保留原技能目录 |

安装器先运行离线自检，再注册技能和准备运行环境。依赖使用[随附锁文件](skills/background-qa/scripts/package-lock.json)，禁用 npm 安装脚本。不会启动被测桌面应用、修改宿主配置、调用模型或更改项目文件。

网络中断后可在解压或克隆出来的仓库根目录重试。重复安装会复用可验证的依赖。检测到手动修改或未知版本时会停止，保留已有文件。

```powershell
# 只做离线检查
pwsh -NoProfile -File .\install.ps1 -CheckOnly

# 只注册技能，不下载依赖
pwsh -NoProfile -File .\install.ps1 -SkillOnly

# 继续完整安装
pwsh -NoProfile -File .\install.ps1
```

[查看安装入口](install.ps1) · [查看依赖安装脚本](skills/background-qa/scripts/setup.ps1)

</details>

### 可选的 Kiri 独立桌面

如果需要在 Linux 图形桌面上操作 Chromium，按 [kiri-desktop](https://github.com/Kiasma1/kiri-desktop) 的说明单独安装并配置测试环境。将两个技能放在同一个用户级技能目录下。默认安装不会下载 Kiri 或 AIO，普通网页测试仍优先使用无头浏览器。

> 请用 `background-qa` 和 `kiri-desktop` 在已授权的测试站下载一份样例报表，核对文件内容，确认没有误用上次下载的文件。保持我的前台不变。

## 跨项目缺陷知识库

在一个项目里发现的缺陷，可以变成下个项目的检查项。比如，某个搜索框在中文选词时提前提交了查询。复核后，可把触发步骤和预期行为整理成通用场景。下次测试带搜索框的应用时，助手就能提示检查选词、回车和实际提交的顺序。

| 阶段 | 助手做什么 | 你能看到什么 |
| --- | --- | --- |
| 测试前 | 根据功能清单、改动范围和标签检索场景 | 建议检查项及其适用范围 |
| 测试中 | 独立 QA 先记录黑盒观察，再核对历史建议 | 实际执行、受阻和未测的项目分列 |
| 测试后 | 保存脱敏摘要，核对本轮回执 | 采用记录和待复核候选。复核后才能成为新经验 |

**首次启用**　知识库可选。在 PowerShell 运行下列命令，用实际安装目录（以 `background-qa` 结尾）定位脚本。`init` 仅用于新目录，会在用户目录下的 `.background-qa/knowledge.json` 登记位置。已经配置过的用户只需运行 `check`。

~~~powershell
$skill = Read-Host '请输入 background-qa 技能目录的绝对路径'
$cli = Join-Path $skill 'scripts/knowledge-cli.mjs'
node $cli init "$HOME\qa-knowledge-base"
node $cli check
~~~

空库从 0 条经验开始。原始报告和截图留在项目里。多个项目可以共用这份本地库，可按需开启私有备份。没有配置知识库时，原有测试仍可运行，报告会标出知识库状态。

**日常使用**　在项目目录中调用 `background-qa` 即可。接入回归的项目沿用已有命令。已配置知识库时，其他项目由助手执行 `begin → finish → audit`，无需逐个修改 `AGENTS.md`。单独运行的外部测试需要接入后才能记录。

~~~powershell
node $cli plan . --tags ime,search
node $cli queue
node $cli pending
node $cli backup
~~~

`plan` 只预览建议，`queue` 查看待复核缺陷，`pending` 查看未收尾会话，`backup` 创建本地快照。参见[会话、复核与恢复](skills/background-qa/references/knowledge.md)。

### GitHub 私有备份

**默认关闭。** 安装技能或初始化本地知识库都不会上传知识数据。启用后，同一用户的多个项目共用一个备份目标。首次启用会立即上传当前快照，请先检查库中的描述和复核内容，确保适合保存到你的私库。

1. 按上节初始化本地知识库。安装 [GitHub CLI](https://cli.github.com/)，登录 GitHub.com，准备一个有直接写入权限的专用私有仓库。已有专用私库时跳过创建命令。

~~~powershell
gh auth login --hostname github.com
gh repo create my-qa-backups --private --add-readme
~~~

2. 把 `OWNER/REPO` 换成自己的仓库名，例如 `your-account/my-qa-backups`。沿用上节 PowerShell 里的 `$cli`，运行下列命令。首次返回 `synced` 表示已从远端核对提交，`unchanged` 表示已有相同内容。

~~~powershell
node $cli backup-enable OWNER/REPO
node $cli sync-status
~~~

3. 照常使用 `background-qa`。QA 结果入库或候选复核后，只要知识数据有变化，就会提交变更文件、快照和 `LATEST`。新增一轮测试记录也算变化。重复处理同一回执会跳过提交。

| 需要做什么 | 命令 |
| --- | --- |
| 在本地查看上次确认状态 | `node $cli sync-status` |
| 重新核对远端并补传 | `node $cli sync` |
| 停止上传，保留本地库和远程历史 | `node $cli backup-disable` |

备份包含脱敏场景、来源摘要、候选、使用记录、分类、项目匹配规则和验证样例。原始项目报告、截图、源码、用户配置和登录凭据留在本机。GitHub CLI 管理登录状态。确认私库的协作者和访问范围后再启用。

**临时连接故障会在本轮 QA 内重试。** 已启用的备份遇到超时、连接中断或 GitHub 服务暂时不可用时，依次等待 1、2、4 秒，最多追加 3 次尝试。每次先检查私库和远端快照。如果提交已成功但回执丢失，核对后即可结束，无需重复写入。

本地 QA 结果会保留。重试耗尽后显示 `pending`，可以立即运行 `node $cli sync`，也可以等下次入库补传。认证或权限错误需要先修复。仓库转为公开、目标身份变化或远端记录冲突时会停止写入。详见[绑定、故障处理与恢复](skills/background-qa/references/knowledge.md#github-私有备份)。

## 无打扰式智能体开发

**Non-Intrusive Agentic Development**

> 我在电脑上看视频、打游戏、浏览网页。AI 助手在后台写代码、编译、运行、找 Bug、修复、回归测试，最后把成果交给我。整个过程里，鼠标、键盘和窗口焦点都留给我。

这是我们想要的开发体验。**Background QA 是其中的质量测试模块。** 它负责模拟用户、复现问题和收集证据。图里的编码、构建、修复与交付属于更大的工作流。

![无打扰式 AI 开发工作流及 Agent Background QA 在其中的位置](docs/workflow.zh.svg)

[查看矢量图](docs/workflow.zh.svg) · [Mermaid 源码](docs/workflow.zh.mmd)

比如，你正在编辑一份文稿，助手需要验证「同名导出会不会覆盖旧文件」。它可以用临时样本连续导出两次，比较文件内容和退出码，全程不用碰你的编辑器。若还要验证「覆盖提示框能不能取消」，就需要在独立测试窗口里操作。无法隔离时，报告会把这项列为未验证。

**AI 可以使用我的计算机资源，但不能打断我使用计算机。**

## 第一次测试

完成 Windows 全量安装或按 [Web 指南](skills/background-qa/references/web.md) 准备好浏览器后，从仓库根目录运行以下命令。它会开启一个仅监听本机回环地址的临时页面，用无头浏览器填写笔记、保存并刷新，核对内容后关闭本次会话。无需真实账号或视觉模型。

```powershell
node tests/web-smoke.mjs
```

无须浏览器的项目可以直接让助手验证用户任务。以下示例适用于自然语言调用。

| 目标 | 可以这样说 |
| --- | --- |
| Web 表单 | `用 background-qa 测试本地设置页。修改后取消，刷新确认原值，再保存并检查是否只提交一次。` |
| Windows 编辑器 | `请用 background-qa 新建临时文档，测撤销、重做和重新打开。已有同名程序时只做离屏检查。` |
| 命令行工具 | `用 background-qa 测试中文路径、空输入和重复导出。核对退出码、错误提示和输出文件。` |
| 回归测试 | `用 background-qa 从最近的改动里挑两条高风险流程，用新样本复现失败，列出证据和没测到的部分。` |

### 报告示例

下面用虚构的设置页展示输出格式。

| 结论 | 取消编辑后，刷新仍会显示新昵称 |
| --- | --- |
| 影响 | 用户无法放弃修改 |
| 最短步骤 | 将昵称 A 改成 B → 点击取消 → 刷新 |
| 预期与实际 | 预期保留 A，实际读到 B。测试后端收到一次写入请求 |
| 复现率 | 两份独立测试数据均复现，2/2 |
| 证据 | 操作前后截图、请求记录、数据回读结果 |
| 未覆盖 | 未连接生产账号，未测试真实输入法 |

## 运行边界

| 路径 | 能验证什么 | 使用条件 |
| --- | --- | --- |
| 项目原生测试 | CLI、API、导出、文件回读、离屏渲染 | 默认优先。其他平台复用项目已有的测试入口 |
| [agent-browser 0.45.1](skills/background-qa/references/web.md) | 页面交互、状态持久化、窄屏、页面错误 | 独立无头会话。默认只允许本机开发地址，不复用个人标签页或登录状态 |
| [Kiri + AIO](skills/background-qa/references/web.md#容器网络条件) | Linux 图形交互、独立 Chromium 窗口与下载 | 可选。容器的 `localhost` 指向容器自身。需单独核对网络授权和隔离条件 |
| [agent-workspace-windows 0.3.0](skills/background-qa/references/windows.md) | 可信 Windows 测试构建的窗口输入和截图 | 必须确认可独立运行。绑定 EXE、进程和窗口，禁用前台镜像和软件渲染开关 |
| [TypeX 专用测试](skills/background-qa/references/windows.md#typex-整段输入与重开) | 输入合成文本，核对草稿、保存内容、历史版本和重开结果 | 可选。需自行提供可信测试构建、Node.js 24 和 Python 3.12。真实输入法选词需另验 |
| [Midscene.js 1.21.2](skills/background-qa/references/vision.md) | 隐藏窗口内的视觉定位和画面断言 | 默认关闭。只有明确授权本次截图与任务发送给指定模型后才启用 |

> [!IMPORTANT]
> **隐藏桌面仍使用当前用户的文件和网络权限，系统剪贴板也可能共享。** 只运行可信、支持独立实例的程序。遇到单实例转交、商店应用、真实剪贴板或输入法测试，使用关闭主机共享的一次性虚拟机。详见 [Windows 源码审阅](skills/background-qa/references/windows-review.md)。

截图、报告和上游日志可能含有输入内容。用合成数据测试，分享前先脱敏。`-CheckOnly` 验证脚本和模拟流程，实际浏览器、桌面程序及模型仍需分别验证。

## 常见问题

<details>
<summary><strong>下载 Chrome 失败，前面的步骤需要重做吗？</strong></summary>

保留现有目录，确认能访问 GitHub Releases、npm、`googlechromelabs.github.io` 和 `storage.googleapis.com` 后，重新运行 `pwsh -NoProfile -File .\install.ps1`。离线环境可以按 [Web 指南](skills/background-qa/references/web.md) 指定专用 Chrome 路径。

</details>

<details>
<summary><strong>为什么有时只给证据，没有判定通过？</strong></summary>

脚本能确认操作已执行，业务结果还需要用截图、文件或测试后端核对。没有可验证的预期时，结果会标为待确认。没有模型密钥也可以使用固定步骤。

</details>

<details>
<summary><strong>怎么停用或移除？</strong></summary>

结束本技能启动的测试会话，将实际安装的 `background-qa` 文件夹移到宿主技能目录之外。确认没有其他用途后，可单独移走 `$HOME\.background-qa`。上游的工作区记录可能与其他任务共用，按运行 ID 核对，避免批量清理。

</details>

---

[技能说明](skills/background-qa/SKILL.md) · [离线测试](skills/background-qa/scripts/selftest.mjs) · [安装测试](tests/install.ps1) · [浏览器实测](tests/web-smoke.mjs) · [反馈问题](https://github.com/Kiasma1/agent-background-qa/issues)

基于 [agent-browser](https://github.com/vercel-labs/agent-browser)、[agent-workspace-windows](https://github.com/agent-sh/agent-workspace-windows) 和 [Midscene.js](https://github.com/web-infra-dev/midscene) 构建。
