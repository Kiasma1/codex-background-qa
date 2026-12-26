# 独立验收

当前主助手负责协调。独立验收需要新的执行上下文，且不能继承开发对话。按宿主能力选用可隔离的子助手或单独会话。先确认上下文隔离和工具权限。无法隔离时继续可执行的检查，标记为 self-test，独立验收仍待完成。提供总目标、功能契约、授权边界、构建指纹、隔离入口和证据目录。只提供本轮需要的项目红线，先隐藏开发结论、最近交接、产品实现、开发测试和故障样本标签。相同上下文内换角色仍属自测。

## 第一轮
协调者给每轮一个独立标识，保留真实的 Agent 标识和构建摘要。QA 先交回预期、需保持不变的数据及计划，记录后再按实际入口操作。用独立测试数据验证正常流程、取消/错误恢复和自主选择的组合，核对业务持久状态。异常换新样本至少复验一次，保留分子与分母。禁止更改产品或测试预期，禁止读取开发结论。不能安全执行的项报受阻。返回初判、版本、证据路径、最短复现及未覆盖范围。
## 第二轮
锁定第一轮结果后才提供代码差异、开发自测与缺陷记录。独立 QA 追加遗漏场景，逐项分辨产品缺陷、驱动异常和待确认需求。协调者登记问题来源和严重程度。只有同时有修复授权时才交开发者改动产品。由 QA 使用新构建和新数据复测原步骤与关联用例，保留新旧观察，不允许开发者自行关闭。三次修复仍失败时汇总根因证据，停止盲目重试。

## 交接模板
- 轮次、目标标识及其 SHA-256、允许操作、隔离环境、验收依据。
- 第一轮预期与不可变数据、首轮结论和证据、独立 QA 标识。
- 第二轮补测及归因、复现率、历史缺陷编号、复测构建及结果。
- 结论分开写独立实测、自动化回归和未验证项。只读验收先交回缺陷草案，建库或改动产品按任务授权进行。

## 交付适配器

协调者从宿主核对独立上下文和实际 Agent 标识，预先确定本次任务、轮次、范围和必验用例。项目适配器把这些值作为 `acceptance` 交给 `finish`。不要从待验回执反推约定。下例中的 `evidenceRoot` 是可信本地证据目录的绝对路径，`reviewer` 和 `independent` 来自宿主核对结果。身份或隔离无法确认时设 `independent: false`，本轮只记自测。

```js
const acceptance = {
  taskId: 'delivery-42', roundId: 'QA-01', reviewer, independent,
  scope: 'view', requiredCases: ['SHOW'], evidenceRoot
};
```

`review` 由独立 QA 返回。独立轮次可以与自动测试的 `run.id` 不同。让协调者在发起任务时提供同一构建与必验用例的断言指纹，或使用适配器从相同用例与契约生成的指纹。开发结论仍在第一轮封存后开放。下例中 `oracle` 对应本轮 `run.rows` 中 SHOW 的值，`sha256` 由附件原始字节计算。

```js
const review = {
  project: 'Synthetic', build: 'A', taskId: 'delivery-42', id: 'QA-01',
  reviewer, scope: 'view', status: 'pass', summary: '重开后原文可见',
  checks: [{caseId: 'SHOW', oracle, status: 'pass',
    evidence: {path: 'proof/show.json', type: 'json', sha256}}],
  findings: []
};
finish({suite, run, out, inputs, after, action: 'release', acceptance, review});
```

每项使用独立的、已脱敏的 JSON 观察，填写真实值。观察文件中的 `roundId` 与回执的 `id` 对应。示例对象如下。

```js
{
  project: 'Synthetic', build: 'A', taskId: 'delivery-42', roundId: 'QA-01',
  reviewer, scope: 'view', caseId: 'SHOW', oracle, status: 'pass',
  actual: '关闭并重新打开文档后，正文仍为测试样例 42'
}
```

- 必验项全部逐项核对。额外检查同样要有独立证据。禁止重复编号或用一条汇总结论关掉多条检查。
- 在 `findings` 保留问题的 `id, title, priority, caseId, status` 和复现步骤。关闭时加上本轮 `oracle`，设 `status: 'verified'`，提交同结构的 `evidence`。复测观察文件还要有对应的 `findingId` 和复测后的 `actual`。复测附件不能替代必验项本身。P0、P1 未关闭或缺有效复测证据会阻断交付。
- 路径相对于可信证据根目录，使用 `/` 分隔，不得越界或经过链接。附件须为非空的 UTF-8 JSON，单个不超过 16 MiB。摘要为小写十六进制 SHA-256。脚本只核验完整性、绑定关系与结构，协调者仍要复核实际观察是否满足业务预期。
- 参阅本地报告的“独立验收”页和 `run.gate.independent.items`。证据编号取摘要前 16 位，便于定位原附件。未提供附件、摘要不符或缺实际观察时，按对应编号重测并提交新一轮验收。旧报告保持原样。
