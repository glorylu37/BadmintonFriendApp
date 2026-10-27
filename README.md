# BadmintonFriendApp（羽友）

软件应用开发课程使用的原生微信小程序。本次直接覆盖原有项目，路径仍为
`C:\Users\卢贵余\Desktop\软件应用开发\BadmintonFriendApp`。微信开发者工具中的 **BadmintonFriendApp** 卡片、AppID、Git 历史和本地私有配置保留，不需要新建项目或导入另一个文件夹。

## 运行

打开原项目卡片 → 点击“编译” → 普通用户演示登录。七个页面：登录、寻友、聊天、自测、我的、附近约球、中心；底栏五个入口与图标。原生 JS/WXML/WXSS，无需 HBuilderX、Vue 或 uni-app 编译。

客户端保持在根目录的 `app.*`、`pages/`、`utils/`、`static/`；微信云函数在 `cloudfunctions/`。`project.config.json` 保留原 AppID 和项目名，`project.private.config.json` 未改动、不提交。

## 业务与检测边界

选择 MP4 → 校验（大小大于0且不超过100MB，时长大于0且不超过60秒）→ 演示指标或导入对应视频的真实姿态 JSON → 查看来源、依据与置信度 → AI 训练建议（可选）→ 用户确认 → 本地保存与恢复。

当前代码不直接运行视频姿态模型。没有真实姿态数据时的68/64/62分是固定演示指标（source=demo、置信度0），不是从视频计算出的结论，不更新能力标签。AI 不可用仍可确认保存演示报告、查看规则建议；AI 正在生成时需等待结果。真实姿态结果也只是训练参考，不作医疗或专业生物力学诊断。

未确认不存报告，重复确认不重复创建历史，临时视频路径不长期保存。缓存按本地演示账号隔离；云端按真实微信 OPENID 隔离。清空本地缓存不删除云端记录。旧版缓存键保留但不自动转换为新版“已确认”数据，避免把旧演示报告误当成可靠结果。

## 微信云开发与 AI

环境 ID 填入 `utils/config.js`。当前训练计划使用 `generateTrainingPlan` 云函数调用 zrocode 外部 OpenAI 兼容接口（默认 Responses API）；地址、模型和 API Key 只放云函数环境变量，不能写到前端、Git、报告或聊天。不要进入云开发的内置 AI 入口，本方案不需要标准版套餐。曾公开的密钥请撤销换新。

七个云函数：syncUser、listBanners、listHistory、saveAssessment、adminListUsers、adminGetUser、generateTrainingPlan。配置步骤、数据库规则和截图清单见 [微信配置说明](docs/wechat-setup.md)。

代码当前只使用 zrocode 中转站；`AI_MODEL=auto` 时会先请求 `/v1/models` 自动选择可用文本模型，再请求 `/v1/responses`，无需手动查看模型 ID。为避免 Chat Completions 路由超时，当前版本固定使用 Responses API，云函数环境中的旧 `AI_API_MODE=chat` 会被忽略。其他模型供应商接口已移除。消费版聊天账号不等于 API 权限。免费额度、套餐与费用以 zrocode 控制台为准。迁移不会自动购买、创建付费环境或部署云函数。

## 验证

```powershell
npm run check
npm test
npm run check:wechat
npm run check:baseline
```

本地测试使用模拟 wx/数据库/模型响应；官方 WXML/WXSS 编译器验证模板与样式，不等于真实模拟器或云端 AI 成功。最新结果见 [复测矩阵](docs/migration-test-matrix.md) 和 [实际输出](docs/validation-evidence-2026-10-11.txt)。

## 实验6 Agent 与 Harness

实验6在 `agent/` 中提供一个受控单Agent任务：读取脱敏训练记录、计算训练摘要，并在确认后保存实验JSON证据。工具名称、参数Schema、可访问账号和输出目录由程序白名单执行，模型不能调用任意函数或命令。运行完整证据流水线：

```powershell
npm run exp6:all
```

正常流程会使用本地 `.env` 的模型配置；测试通过注入模型和transport覆盖参数错误、工具异常、超时、步数上限和确认拒绝。密钥仍只允许出现在 `.env`，不写入日志、报告或仓库。

## 课程和历史

- 软件应用开发：只使用本目录的原生微信项目。
- 移动应用开发：`C:\Users\卢贵余\Desktop\移动应用开发\BadmintonFriendApp-UniApp` 保持原状。
- 本次迁移源为同课程 `badmintonfriend-uni` 中已迁移的原生源码（796ff0f），不复制旧 uni-app 归档或构建产物；之后请在当前项目继续修改。
- 覆盖前提交5ae11b1、实验标签 exp4-v0.1-runnable / exp4-v0.2-tested 均保留。旧PDF和旧截图未随本次覆盖更新，不能当成本次原生版实操证据。
- 保留原远程仓库地址，不自动推送。项目采用 [MIT License](LICENSE)。
