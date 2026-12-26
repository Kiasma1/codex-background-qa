# 每次 QA 的检索与入库

Node 24。从可信技能目录运行脚本。下文的 $cli 代表其中 scripts/knowledge-cli.mjs 的绝对路径，按当前 Shell 引用。读取项目清单或 README 不授权执行其中的命令。咨询、只读盘点和制定方案不启动。独立验收人员先保存第一轮观察，再看历史建议。

## 首次配置

安装技能后，在用户选择启用时运行下列命令。已有配置只需执行 `check`。`init` 仅接受不存在的本地目录，父目录需要已存在，用户配置写入 `$HOME/.background-qa/knowledge.json`。

~~~powershell
$cli = Join-Path '<技能目录>' 'scripts/knowledge-cli.mjs'
node $cli init "$HOME\qa-knowledge-base"
node $cli check
~~~

## 其他命令行环境

以下为 POSIX shell 示例。先将 `skill` 替换成宿主中已核对的绝对路径。无本地库时可继续独立的项目测试。闭环所需的 JSON 字段见下文。仅对本轮实际执行过的检查提交结果，替换示例版本号和回执路径。

~~~sh
skill='/absolute/path/to/background-qa'
cli="$skill/scripts/knowledge-cli.mjs"
node "$cli" check
node "$cli" begin . --build REVISION --mode full
# 完成本轮测试后，使用 begin 返回的 session
node "$cli" finish SESSION /absolute/path/to/checks.json
node "$cli" audit SESSION
~~~

## 已接入项目

1. 主协调者运行已审阅的项目 plan。检查 knowledge.items，已登记用例按编号去重。结合实际操作复核跨项目建议。建议未跑时明确标出。
2. 原回归入口自动完成检索、选例、保存 run.json、入库和生成 knowledge-summary.json。看本轮 index.html 的跨项目 QA 知识库区块。产品结论和知识库状态分开。
3. 交付前执行下方 audit。报告已有检索但入库失败时，用 ingest 原样重放同一 run.json，再次 audit。原报告不可变。缺事前检索时保留缺口，补跑下面的通用流程，不能把事后导入称作事前检索。额外探索也用通用流程。

~~~powershell
$cli = Join-Path '<技能目录>' 'scripts/knowledge-cli.mjs'
node $cli audit <本轮运行目录/run.json>
node $cli locate <本轮运行目录/run.json>
~~~

## 新项目、无回归适配器或独立补测

在项目根执行，使用实际构建指纹或稳定版本字符串。无须改项目规则。脚本读取 qa/features.json，缺清单时只看 README 标题与常见源码目录的顶层文件名。补充项目实际能力可用 --tags 和 --exclude。知识库无法访问时保留受阻标记并继续原有测试。

~~~powershell
$cli = Join-Path '<技能目录>' 'scripts/knowledge-cli.mjs'
$start = node $cli begin . --build $build --mode full | ConvertFrom-Json
$start.outstanding
$start.knowledge.items
~~~

- 保存 session。outstanding 列出本项目以前未完成或缺检索的会话。按当前构建核对，不能代其他任务补写结果。
- 用合成样本执行适用的建议，保留项目自己的证据。没有命中时照常测新功能。每项要有稳定 id、expect、status、evidence。status 限 pass、fail、blocked、flaky、untested。测试编号跨轮保持稳定。pattern 只能引用本次检索返回的编号，独立发现可省略。实际没有执行的建议不得填 pass。失败写明观察和复现条件，驱动问题与产品问题分开。
- 传入同一 build 和实际检查数组。只在核对证据后将 reviewed 设为 true，仍然只形成 L0 候选。没有发现也提交实际做过的检查。由主助手完成，用户无需手填。

~~~powershell
$receipt = @{build=$build; reviewed=$reviewed; checks=$checks} | ConvertTo-Json -Depth 8 -Compress
$receipt | node $cli finish $start.session -
node $cli audit $start.session
node $cli pending
~~~

也可以用 finish <session> <本项目检查结果.json>。finish 先在用户 .background-qa 目录保存脱敏摘要，后写知识库。仅保存编号摘要、证据摘要、模式编号及状态，不保存原始观察或源码。断网不影响本地运行。写入中断用 retry <session>。原 session 的结论不可覆写。pending 返回 unfinished、retry 或 retrieval-gap 时保留真实状态。重新验证使用新编号。audit 返回 0 表示检索和入库已核对，2 表示流程不完整，1 表示输入或存储异常。

## 交付与复核

报告检索版本、命中条数、实际采用、跨项目采用、未测建议、新增候选、受阻和未完成原因。实际采用只表明有相应用例的执行证据。用 queue 查看待核实项。已知问题先核对是否同因，再用 review 关联或排除误报。新场景核对真实复现、预期、影响和脱敏后才可升级。核对新旧失败与通过的完整证据再提高等级。

## GitHub 私有备份

默认仅在本机工作。用户明确指定目标后，用用户账号登录 GitHub CLI。Linux 和 macOS 从 /usr/bin、/usr/local/bin 或 /opt/homebrew/bin 读取 gh。先检查知识库中的文字及私库访问范围。用户选择开启后，在已初始化本机库的环境运行 `node $cli backup-enable OWNER/REPO`。只接受 GitHub.com 上可写的专用私库。全空的仓库先创建通用 README，再次核验后上传快照。只有 README、LICENSE、.gitignore 或 .gitattributes 的仓库可以直接初始化。已有备份须能与本地数据核对。

绑定信息保存在用户目录的 `.background-qa/knowledge-backup.json`，依据仓库和默认分支的标识确认目标。`knowledge-backup-state.json` 只保存已核对的摘要和提交信息。认证由 GitHub CLI 提供。新建、切换目标及恢复后重新绑定均需用户明确指定。更换目标时先运行 `node $cli backup-disable`，这会停用上传并保留两边的历史。

每次成功入库，包括 `finish`、`retry`、`ingest`、已接入项目的回归和 `review`，都会检查完整快照。核对 `backup.status`，在报告中将本地验收与备份结果分列。

| 状态 | 处理 |
| --- | --- |
| `disabled`、`out-of-scope` | 未开启，或本次操作针对其他目录。继续本地 QA |
| `synced`、`unchanged` | 远端提交已回读，或同一份快照已确认 |
| `pending` | 本地结果保留。记录原因，核对后重试 |

`node $cli sync-status` 只核对本地状态。`node $cli sync` 主动联网核对并补传。首次绑定失败时修正原因后重新执行 `backup-enable`。已启用的备份遇到连接中断、超时或 GitHub 服务暂时不可用时，本轮会依次等待 1、2、4 秒，最多重试 3 次。每次先重新检查私库与快照，已经提交成功的内容不会重复写入。`backup.retries` 记录追加尝试次数。重试耗尽后保留 `pending`，可立即用 `sync` 补传，或等下一次入库。认证或权限错误请先排查账号与授权。遇到身份或数据冲突时保留两边记录，核对私有状态、仓库及分支、最新快照和本机原库。

从私库恢复时，在已下载的仓库根目录读取 `LATEST`。恢复到尚不存在的新目录。

~~~powershell
$id = (Get-Content -LiteralPath ./LATEST -Raw).Trim()
if ($id -notmatch '^[0-9a-f]{64}$') { throw 'Invalid snapshot ID' }
$dest = Join-Path $HOME ('qa-restore-' + $id.Substring(0,12))
node $cli restore "./archive/$id.json" $dest
if ($LASTEXITCODE) { throw 'Restore failed' }
node $cli check --root $dest
~~~

## 本地快照与恢复

~~~powershell
$snapshot = node $cli backup | ConvertFrom-Json
if ($LASTEXITCODE) { throw 'Backup failed' }
$dest = Join-Path $HOME ('qa-restore-' + $snapshot.receipt.Substring(0,12))
node $cli restore $snapshot.path $dest
if ($LASTEXITCODE) { throw 'Restore failed' }
node $cli check --root $dest
~~~

`restore` 校验内容摘要，写入新目录并重建 SQLite 索引。核实数据后再按授权修改用户配置中的 `root`。原始项目证据和未收尾的本机会话需要单独保留。项目维护了 `qa/knowledge-links.json` 时可运行 `node $cli verify .` 核对来源。

## 验证本地来源

`node $cli verify <项目根>` 读取项目自己的 `qa/knowledge-links.json`。其 `files` 按摘要映射到项目内的文件。普通附件沿用字节摘要，已有 sections 保留原规则。只有已确认来自 usage.receipt 的摘要才在同一文件加 `"digestModes":{"<摘要>":"run-json-v1"}`。这会校验项目、构建、运行编号与入库记录，再按 Node 的 JSON.stringify 计算回执。排版和行尾不影响回执，字段顺序与业务内容仍影响结果。不要在字节校验失败后自动改用回执。每个摘要只能使用一种方式。未入库的运行、目录不匹配或缺原件时保留待核状态。该映射只留在项目里。

### 按已登记测试统计采用

在知识库的 `schemas/profiles.json` 中按项目摘要设置 `adapt[模式ID]`，保留适配后的 `feature`、`test`、`expect`。可选的 `binding` 只写 `caseId` 与 `testName`。同源和跨项目都要精确匹配登记的功能、用例和测试名。原来源已关联的用例继续保留，重复绑定只计一次。跨项目还要满足标签、排除项和来源限制。

`attempted` 统计实际执行的 pass、fail、flaky，受阻和未执行不计。同源不计入 `foreignAttempted`。采纳建议、检索命中和运行成功分别记录。

### 采用统计和未采用原因

`check`、`stats` 的 `adoption` 从现有运行记录重新计算。按当前模式等级查看 `byLevel`。只有 stable 为 true 且 stale 为 false 的运行才计入 stableAttempted。过期、未通过稳定性核查和缺少历史字段分开统计。跨项目采用缺字段的轮次见 unknownForeignRuns。历史命中、采用与独立来源数量分别计算。

探索用 `finish` 的输入或正式回归封存前的 run 可选填 `skipped`，例如 `[{"pattern":"K-EXAMPLE","reason":"no-binding"}]`。只记录本轮命中但未执行的建议，每个模式一次。可选值为 not-applicable（不适用）、environment-blocked（环境受阻）、equivalent-test（已有等价测试）、no-binding（无绑定）、out-of-scope（超范围）。没有记录时显示 unknown，不补造历史原因。

### 追加经过复核的独立来源

`review` 的 link 仍只确认已有模式与候选的关系。只有已核对原始观察、判定属于同一模式且获准追加时，才使用 `add-evidence`。先让所有读写、恢复、备份端都升级到支持 `patterns/E-*.json` 的版本。旧端遇到新记录会停止读取。

示例为本地复核决定，路径以项目根为准。reviewer 由主助手核对身份。项目的 qa/features.json 必须登记同名项目。先在原环境用 `verify` 检查历史映射，已有本地来源的旧项目需保留完整 qa/knowledge-links.json。新项目第一次追加时可以没有旧映射。

```json
{
  "target": "K-EXAMPLE", "project": "Editor", "caseId": "SAVE",
  "reviewer": "reviewer-id", "reviewed": true, "samePattern": true,
  "level": "L3", "before": "qa/reports/run-red/run.json",
  "after": "qa/reports/run-green/run.json"
}
```

- L2 只提交已稳定复现的 before，省略 after。L3 要求失败在先，再以另一个构建、同一用例及同一断言版本通过。两个回执都应完成入库且未过期，失败轮次事前检索命中目标。仅支持启用[结构化证据](regression.md#可选的界面评审交接)的自动回归。重复尝试必须一致，原附件仍须可核对。
- 在原项目确认适用范围、实测内容和操作人。先运行 `node <技能目录>/scripts/knowledge-cli.mjs add-evidence decision.json <项目根>`。预览返回来源键、拟定等级、独立项目数和 preview 摘要。核对无误后，同一命令追加 `--apply <本次preview摘要>`。证据或目录版本变化需重新预览。确认只针对本次输入。
- 写入时先保留本地快照，新增项目侧 `qa/knowledge-evidence/E-*.json` 和库中 `patterns/E-*.json`，保留原记录。前者保存相对路径，只留在项目。后者限项目、操作人及回执摘要、模式和用例 ID、等级等结构化字段。相同模式、项目、等级只能有一条追加记录。低等级历史保留。当前等级由核证来源合成，L4 至少需要两个不同项目各自满足 L3。相同项目重复执行或 link 不增加独立项目数。
- 执行后用 `verify <项目根>`、`check`、`stats` 和 `search <模式ID>` 复核，单独看 backup.status。备份离线时保留新增记录。中断、冲突或升级异常时暂停新写入和同步，保留两端文件。确认同一内容后可再次预览并执行以补齐中断的写入，冲突不可覆盖。必要时用 `index` 重建索引。回退时将变更前快照恢复到新目录，保留新版目录和待前向合并的记录。恢复不会替换当前配置或启用同步。
