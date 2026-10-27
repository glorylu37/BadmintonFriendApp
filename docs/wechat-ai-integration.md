# 微信开发者工具版 AI 接入

本项目已在原目录更新。当前完整步骤以 [微信配置说明](wechat-setup.md) 为准；原说明中修改 utils/cloud.js 的 YOUR_CLOUD_ENV_ID 已过时，现应修改 **utils/config.js 的 cloudEnvId**。

前端用 wx.cloud.callFunction 调用 generateTrainingPlan，云函数通过 HTTPS 调用 zrocode 中转站，固定使用 Responses API（`/v1/responses`）。旧 `AI_API_MODE=chat` 配置会被忽略，因为 `/v1/chat/completions` 在当前中转站配置下会超时。其他模型供应商和云开发内置 AI 已移除。API Key 只在云函数环境变量中配置，不需要云开发标准版套餐。消费版聊天账号不等于 API 权限，免费配额以 zrocode 控制台为准。

选视频产生的是明确标注的演示报告；真实姿态 JSON 需单独导入。模型只收到结构化指标，不会直接看原视频。未确认、低置信度和演示结果不会自动写入能力标签。
