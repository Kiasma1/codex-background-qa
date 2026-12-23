# 可选的视觉探索

只对这次已获用户授权的测试使用 `--allow-model`。先说明要发送给哪个服务、会发送哪些内容。Midscene 会把测试窗口截图、任务描述和页面上下文交给指定的视觉模型，可能产生费用。只使用测试账号、合成数据和可丢弃副本。隐藏桌面仍可访问当前用户的文件和网络，单击或 Enter 也可能提交操作。排除真实交易、删除、外发等有副作用的流程。

已有 API 密钥或模型环境变量不代表用户同意本次外发。

## 准备

在独立运行目录 `$HOME\.background-qa` 安装固定版本 `@midscene/core@1.21.2`。自定义目录时以环境变量 `BGQA_RUNTIME` 指向可信的绝对目录，包应位于其 `node_modules` 下。推荐 Node.js 24。适配器只使用 Midscene 的设备接口，所有输入和截图都交给当前隐藏窗口，不启动本机桌面驱动或浏览器。

给本次运行的子进程显式提供四个环境变量，缺少任何一项即停止。不要把密钥写入命令、计划、仓库、截图或报告。使用受信任的密钥管理器注入密钥，不读取项目的 `.env`，不借用 Codex 登录凭据。

| 变量 | 值 |
|---|---|
| `MIDSCENE_MODEL_BASE_URL` | 已批准的 HTTPS 模型 API 基址。HTTP 仅允许回环地址。 |
| `MIDSCENE_MODEL_NAME` | 支持截图和界面元素定位的具体模型名 |
| `MIDSCENE_MODEL_FAMILY` | 与该模型匹配的 [Midscene 模型系列](https://www.midscenejs.com/model-api-setup) |
| `MIDSCENE_MODEL_API_KEY` | 该服务的测试专用 API 密钥 |

## 运行与复核

在 Windows 计划中加入如下字段，目标与验收条件分别描述。每次使用独立的证据目录。

```json
{
  "vision": {
    "goal": "单击测试应用中的帮助标签，展开快捷键说明。",
    "check": "帮助页面显示快捷键列表，列表含有撤销和重做两项。"
  }
}
```

确认测试程序可隔离运行并获得本次模型授权后，执行 `node <skill>/scripts/windows.mjs <plan.json> --isolated-app --allow-model`。视觉阶段只允许窗口内单击及无目标定位的单键操作。可用键为 Enter、Tab、Escape、方向键、Backspace、Space、Home 和 End。最多执行 12 次输入并限制为 6 轮重新规划，同时遵守执行器更低的预算。操作后再检查可见结果。没有操作、窗口失效、越界或超时均不得记为通过，也不得回退到前台。

在证据目录的 `midscene` 子目录检查本地报告及日志。先核对截图和操作记录，再用固定步骤复现异常。模型判断失败可能源自定位错误或服务故障，单次判断不足以确认产品缺陷。报告可能含有画面和输入内容，未经脱敏及授权不要分享。详见 [Midscene 数据处理说明](https://www.midscenejs.com/data-privacy)。
