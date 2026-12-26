# 覆盖与回归

按宿主提供的可信技能根目录解析模块，项目执行器使用已审阅的绝对位置。换宿主后先核对入口引用与构建指纹。把产品数据留在项目里，技能只提供确定性检查与调度。每个项目从已审阅的测试入口导入 scripts/coverage.mjs 和 scripts/regression.mjs。先读项目红线与执行器，校验版本、环境和副作用。禁止根据清单里的字符串加载脚本、执行 shell 或连接服务。

## 项目清单

适配器从可信本地根目录建立工作路径。在 macOS 等平台，系统临时基目录可能是路径别名。创建测试目录前先对这个已确认的基目录调用 `realpathSync`，再在其下新建目录。不要解析或放行项目提供的链接。

在项目 qa/ 下维护 UTF-8 JSON。目录和索引遵守项目现有约定，优先复用原测试。
- features.json 根对象含 schema（数字 1）、project 与 features 数组。每项有 id、title、entries（入口标识数组）、sources（相对文件名数组）、related（关联功能 ID 数组）。从菜单、快捷键、帮助、配置、CLI、数据恢复及需求独立盘点。用项目自己的只读发现器生成当次观察清单，禁止直接拿登记表作观察值。记录静态盘点的盲区。
- cases/*.json 每个文件为数组。每项有 id、feature、title、priority（P0 至 P3）、steps（步骤数组）、expect（可检验结果及不应改变的数据）、driver。driver 为 manual 时保留人工项目。执行器使用命名测试时另有 tests 数组，与实际列表核对，同一用例内的测试名不得重复。多个用例可以共用一个底层测试，分别检查各自的业务断言。缺失和新测试都要审阅。
- bugs/*.json 每个文件为数组。每项有 id、title、priority、origin（product、driver、environment 或 fixture）、source、observed、steps、expect、cases（用例 ID 数组）、proof。编号使用唯一的大写字母、数字和连字符。优先级从数据损失或核心阻断 P0、常用操作失效 P1、一般问题 P2 至轻微体验 P3。历史只有修复记录时标记 historical。能核对旧失败与新通过时写明版本、断言、失败样本、证据来源与范围，产品与工具分开。
- reports/ 只留本轮隔离证据。原始窗口日志和个人路径按敏感内容处理。保留脱敏后的最短样本、摘要和结论，便于再测。

## 执行

1. loadSuite(qaDir) 读取并校验引用。inspect(suite, observedEntries, observedTests) 给出入口增减、漏登测试与未配用例的功能。名称覆盖只反映盘点，不证明操作通过。每次变更都复查新增入口、已移除入口的去向及无法被静态扫描发现的动态状态。
2. select(suite, mode, changed) 接受功能 ID、入口标识或项目相对文件。quick 包含 P0 和直接变更，standard 增加一层双向关联及历史用例，没有变更范围时也纳入 P1。full 覆盖全部。未知变更升级全量。正式验收选择 full。手动项与未选项都计入总数。
3. 在明确可信的项目入口调用 await runSuite(suite, {build, entries, tests, drivers, mode, changed, repeat, contract})。build 绑定构建摘要。drivers 是显式注册的函数对象。每个函数接收用例数组和 {id,index,build}，返回 Map，以用例 ID 为键，值为 {status, reason, evidence}。只有已验证业务结果的驱动才返回 pass 或 fail，并指定可复查证据。未确认隔离、测试缺失、工具故障返回 blocked，缺少明确预期返回 pending。清理归属不明时停止这个驱动，继续其他独立检查。可用 contract(case) 绑定夹具和实际断言指纹。
4. saveRun(newPath,run) 独占写入。检查 audit、rows、findings、bugs 和 summary。repeat 仅用于可丢弃样本，每次创建新环境。相同构建一过一败标为 flaky。聚合分开统计全体通过比例、已执行比例、已执行通过率。automatedOK 仅描述选中自动项和登记检查。complete 需全部通过。不要将历史结果自动套到新构建。

## 自动选例与手动指定范围

将 `trigger` 的完整结果传给 `runSuite`。预览时用 `select(suite, request.mode, request.changed, request)` 保持相同的选例规则。

```js
const request = trigger(action, prior, inputs, options);
const run = await runSuite(suite, {build, entries, tests, drivers, ...request});
```

先前全量自动检查通过且输入相同时，auto 的请求带有 `autoFallback: true`。若 quick 未选中任何自动项，尝试 standard，再为空才改用 full。查看 `run.plan.mode`、`effective`、`fallback`、`ids` 与 `run.trigger.why` 核对请求、实际范围、已跳过的空范围、入选编号与原因。显式指定 quick 不会触发这条回退。驱动报错保留 blocked。全人工项目即使实测全部通过仍需明确报告缺少自动项。

## 人工验收记录

仅在项目约定需要时，为本轮入选且 `driver: 'manual'` 的用例提交实测。适配器确认实测者和设备后，向其提供本轮项目、构建、运行编号和断言指纹。每次观察独立保存为已脱敏的 UTF-8 JSON。示例为附件对象，时间使用 `new Date().toISOString()` 格式的实测时间。

```js
const observation = {
  project: run.project, build: run.build, runId: run.id,
  caseId: row.id, oracle: row.oracle, device: 'test phone',
  tester: 'QA-01', time, status: 'pass', actual: '重开后正文仍是样例 42'
};
```

在封存前将已复核的附件内容及引用一起传给 `finish`。证据根目录由适配器指定，路径和原始文件摘要遵守[独立验收的附件规则](independent-qa.md#交付适配器)。执行完人工作业后重新核对构建与输入指纹。

```js
const evidence = {path: 'proof/device.json', type: 'json', sha256};
const manual = {evidenceRoot, records: [{...observation, evidence}]};
finish({suite, run, out, prior, inputs, after, action, acceptance, review, manual});
```

- 状态允许 pass、fail、blocked、pending。未提交的用例留在总数内。错构建、错轮次、断言变化或无效证据保留 pending。禁止用人工记录覆盖自动用例或未选中的项。
- `run.rows[i].manual` 与该行 attempts 按下标对应。核验失败的位置为 null，原因在 attempts。重复附件只记一次。通过和失败并存时保留两条观察并标为 flaky。报告的自动通过情况只看自动项。
- 人工记录和独立验收分别核对。封存后如需补交，发起新一轮完整验收并重新实测，使用新目录和新运行编号。不可覆盖旧报告。

## 缺陷沉淀

findings 自动保留失败步骤、实际结果、证据与关联编号。按根因去重后由 QA 复验，确认后更新原编号或将最小样本和用例补进项目库。驱动和环境错误单列，不能直接判成产品失败。未经授权不更改产品或已有用例。用同一业务断言证明旧版本失败、修复版本通过，再在模拟复发时确认报警。旧版缺失时区分受控样本和真实旧版。compare(previous, current) 输出 redGreen、regressed、unstable、changed、missing 和 incomplete。它只提供复核线索，不自动关闭缺陷。断言改变或缺少旧证据时先重新验证。不同版本都通过只能证明本轮未触发。

## 验证入口

执行 `node --test scripts/workflow.test.mjs scripts/evidence.test.mjs scripts/manual.test.mjs` 检查触发、判定、证据、报告和停止条件。

在技能目录运行 `node --test scripts/regression.test.mjs`。仓库的 tests/independent-fixture.mjs 只在回环地址提供合成页面，协调者把端点和规则给独立 Agent，封存首轮观察后再用 --fixed 新建会话复测。完成后停止自己启动的服务。

## 触发与交付条件

由主助手先审阅项目执行器和指定构建，确认授权及副作用。已接入项目采用以下动作。未接入的项目按原有测试流程验收。

| 时机 | 项目执行器动作 | 行为 |
|---|---|---|
| 完成功能、修复、构建后 | auto | 首轮、清单及测试变化、上轮异常或范围不足时跑全量。普通变更按文件及关联功能选择，未知文件升至全量。输入相同且上轮全量自动通过时复查核心项。 |
| 连续编辑 | watch | 自愿开启当前会话监听。稳定后串行触发 auto，入口、技能或信任指纹变更即停止复核。Ctrl+C 结束，无开机任务。仅在用户控制的可信目录使用。 |
| 交付前 | release | 全量执行。主助手另派独立 QA，封存首轮后复核，附对应构建的收据。命令本身不启动 Agent 或发布。 |
| 排查 | check、plan、run | 核对登记、预览范围、指定选例。 |

项目固定输入路径并从 `scripts/workflow.mjs` 导入 scan、lastRun、trigger、watch、finish。按项目、构建对象区分前次报告。在 `finish` 前写入 `run.artifacts = {subject, ok, after}`。subject 区分目标，ok 为实测构建指纹是否匹配，after 列出运行结束时发现的构建差异。缺少核对记录时交付待验。交付时给 `finish` 传入协调者核定的 `acceptance` 与独立 QA 的 `review`，按[交付适配器](independent-qa.md#交付适配器)逐项核对。旧版只有摘要或路径的回执不能放行。未完成部分用 pending。快照与工作树分开。输入变更后重新审阅，禁止自动认可新指纹。

运行结果目录包含 run.json 和本地 index.html。打开概览后可按结果查用例，按功能查入口、操作、预期、实际和相对证据路径，按缺陷查历史与本轮，另查版本对照和独立观察。报告保留本地，使用合成数据并先脱敏。

自动化失败退出 1，环境或交付阻断退出 2。高风险失败、核心受阻、回归、清单或构建失配、未处理的高风险发现会阻断。其他未测、证据不足、不稳定或未完成独立验收时保留待验收。普通回归允许自动项通过但仍有待验收项。release 仅在全量通过且独立验收满足约定时退出 0。视觉验收由主助手另核。

## 可选的界面评审交接

只接正式项目回归。在同一个可信运行目录内，为每次自动 pass 或 fail 保存独立的 UTF-8 JSON，令驱动返回的 `evidence` 指向它的相对路径。先由项目断言判定业务结果。建议在封存前启用 `finish({...options, proofs:{contract}})`，无额外断言时传 `proofs:{}`。附件与用例不符会记录在 `run.proofs.gaps` 并使交付待核。未启用时沿用原有回归流程。

下例中 `suite` 是实际执行对象，`c` 是驱动收到的用例，`id,index,build` 来自驱动的第二个参数。`digest` 来自 knowledge.mjs。每次重试使用不同文件名。内容仅保留脱敏观察和必要的断言信息。

```js
const path = c.id + '-' + index + '.json'
const observation = {
  project: suite.project, build, runId: id, suiteHash: digest(JSON.stringify(suite)),
  caseId: c.id, attemptIndex: index, oracle: digest(JSON.stringify([c, contract?.(c)])),
  expected: c.expect, actual, status
}
saveRun(join(out, path), observation)
// 把 {status, reason, evidence:path} 放到本次驱动返回的 Map 中。
```

若没有额外断言，示例的 `contract` 设为 undefined。人工项使用前文的逐条记录及原附件，验收、导出使用同一证据目录。截图和原始日志不放入交换文件。交接前由主助手确认评审方有权读取本次本地证据。

封存后可单独执行下列命令。第二个参数是含 features、cases、bugs 的完整清单，属性顺序与运行时一致。自定义 contract 必须由受信适配器直接调用 `exportReview(out, suite, {project, build, contract})`，out 为绝对路径。

```sh
node scripts/export.mjs <运行目录> <完整清单.json> --project <项目> --build <构建>
```

只新增 `suite.snapshot.json` 和 `proof-index.json`，用原字节绑定 `run.json`、清单及附件。阶段内退出 0 表示交换文件齐全，2 表示有逐项缺口，1 表示整包拒绝。导出失败保留封存结果，禁止覆盖冲突文件。旧轮次没有预先绑定的附件摘要时，只能验证交接时的内容。导出不调用验收、不入库、不上传。

在 app-ui-review 的 review.json 中添加 `qa`，使用 `source: "background-qa/regression-v1"`、本轮 `runId` 和逐个指定的 `bindings: [{caseId, frameId}]`。由主助手把可信的项目、构建及运行目录单独提供给评审端。失败、未测与待核状态都要保留。通过行为断言不表示已通过视觉或独立验收。
