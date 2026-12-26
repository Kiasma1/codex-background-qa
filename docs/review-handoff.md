# 同一构建的功能回归和界面评审

仅在需要联合验收时使用。主助手记录用户已选方案、实际修改授权、必须保持的行为和验收环境。提案、单图评审、普通回归仍可单独完成。其他技能缺失时列明影响，继续可以独立完成的验证。

1. 主助手把任务目录放在被测项目的 `qa/reports/tasks/<任务编号>/`。自动回归仍由原项目入口创建独立目录。任务目录里的文件只用相对引用，原图、运行报告、原始反馈和用户批注留在各自目录。
2. 对同一产品构建分别进行行为验证和视觉评审。有状态环境分实例或串行操作。正式独立 QA 先在独立上下文封存第一轮黑盒观察，再接触历史建议、开发结论或带批注的画面。没有独立上下文就标为自测。
3. 根据[导出约定](../skills/background-qa/references/regression.md#可选的界面评审交接)把正式回归交给 [app-ui-review](https://github.com/Kiasma1/app-ui-review)。读取评审方 review.json 中的可选 requests，核对项目、构建、用例、画框和缺失的观察。已有证据可以回答就直接引用。否则主助手仅对缺口派一次补测，不允许子技能相互循环调用。无新增信息时保留待核。
4. 把同一问题的行为证据和视觉证据分别列出，关联运行编号、用例、画布、画框、批注 ID 及修订号。采纳建议后核对已有改动授权。没有授权就保留决定并停下。开发者在获准范围内修复，生成新的构建指纹。
5. 在新构建复跑原断言，并用相同设备、状态、输入和显示条件复验画面。断言变化、证据失效或测试条件不明时列为不可比。验收分别记录功能、视觉、独立 QA、未测项与用户决定。知识库状态另列。只有本轮约定的必验项全部通过才确认交付。

## 本地记录示例

主助手写入任务清单 `manifest.json`，为每个构建追加一行。这里用占位值表示指纹和引用。

```json
{
  "schema": 1, "taskId": "TASK-01", "project": "DemoNotes",
  "design": "B", "authorization": "仅限编辑器详情页，保留导航与键盘行为",
  "requiredCases": ["SAVE-001"], "requiredVisual": ["save-after"],
  "builds": [
    {"build":"<构建指纹>","environment":"<测试环境>","run":"../../run-01/run.json","review":"ui-01/review.json"}
  ]
}
```

在 `decisions.json` 中按问题编号追加用户决定、依据及授权范围。不要替用户填写决定。每次验收新建独立目录保存 `summary.json`，例如下方的功能通过、视觉待核。只要原证据仍可引用，就不必复制大文件。

```json
{
  "taskId": "TASK-01", "build": "<构建指纹>", "issueId": "ISS-007",
  "behavior": {"runId":"RUN-002","caseId":"SAVE-001","status":"pass"},
  "visual": {"board":"ui-02","frameId":"save-after","annotationId":"A1","revision":4,"status":"pending"},
  "independent": "self-test", "delivery": "review"
}
```

## 离线联调

从本仓库根目录运行 `node tests/review-bridge.mjs /绝对路径/app-ui-review`。第二个可选参数指定 Python 3 可执行文件，默认 python3。使用可信的新版评审仓库及其合成样例，需按评审仓库说明安装 Pillow。测试以临时文件分别模拟遗漏写盘和写盘成功，检查原始索引字节、跨语言导入、附件变化和错版拒绝。样例未执行真机交互或独立产品验收。
