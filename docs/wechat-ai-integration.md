# 微信开发者工具版 AI 接入

本课程使用 `BadmintonFriendApp` 原生微信小程序，不依赖 uni-app、HBuilderX 或 uniCloud。前端通过 `wx.cloud.callFunction` 调用微信云开发云函数 `generateTrainingPlan`，云函数再调用兼容 OpenAI Chat Completions 的模型服务。

## 微信开发者工具配置

1. 用微信开发者工具导入本目录，并在 `project.config.json` 中使用自己的小程序 AppID 或测试号。
2. 在微信开发者工具的“云开发”面板创建或选择云环境，记下环境 ID。
3. 修改 `utils/cloud.js` 中的 `YOUR_CLOUD_ENV_ID` 为真实环境 ID。
4. 右键 `cloudfunctions/generateTrainingPlan`，选择“创建并部署：云端安装依赖”。
5. 在云开发控制台进入该云函数的环境变量，填写：

```text
AI_PROVIDER=qwen
AI_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1
AI_API_KEY=新生成的百炼密钥
AI_MODEL=控制台中显示的模型 ID，例如 qwen-turbo
```

密钥只允许存在云函数环境变量中，不能写入 `app.js`、`pages/`、`utils/` 或 Git。之前在聊天中发送过的密钥应撤销并重新生成。

## 页面闭环

`pages/assessment/assessment.js` 完成以下流程：选择 MP4 → 本地校验 → 规则/姿态结构化测评 → 调用 `generateTrainingPlan` → 展示训练计划 → 用户确认 → 本地缓存报告。

如果云环境未绑定、密钥未配置、网络失败或 AI 返回非法 JSON，页面会显示“未配置”，但继续显示本地规则建议，不会伪装成真实模型结果。

## 运行验证

在微信开发者工具中执行：登录（如当前版本无登录页则直接进入首页）→ 自测 → 选择 MP4 → 等待“AI 个性化训练安排” → 点击“确认并保存” → 重新进入自测查看缓存恢复。

本项目的 AI 输入是结构化指标，不上传原视频给大模型。当前默认规则测评是可复现降级路径；接入 ShuttlePoseReview JSON 时，可通过 `utils/analysis-adapter.js` 的 `normalizeShuttlePoseReview` 统一成相同报告结构。
