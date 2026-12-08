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

环境 ID 填入 `utils/config.js`。当前小程序默认调用 `generateTrainingPlanV2` 云函数；函数读取已登录微信身份，并只接收结构化指标、来源、证据和训练约束。该函数用 DeepSeek Chat Completions 生成建议，云函数环境变量为 `EXP8_AI_API_KEY` 和可选的 `EXP8_AI_MODEL`。密钥只放云函数环境变量，不能写进前端、Git、报告、运行记录或聊天。不要进入云开发内置 AI 入口。

云函数包括 syncUser、listBanners、listHistory、saveAssessment、adminListUsers、adminGetUser、generateTrainingPlan 和 generateTrainingPlanV2。配置步骤、数据库规则和截图清单见 [微信配置说明](docs/wechat-setup.md)。

云函数部署包由 `scripts/exp8-cloud-package.js` 从 `exp7/`、`exp8/` 与 `rag/` 源码生成；打包前运行 `node scripts/exp8-cloud-package.js`，再在微信开发者工具中上传并部署云函数。生成的扁平源码包被 `.gitignore` 排除，源文件和生成脚本保留在仓库。模型账号、可用额度及费用以当前服务商控制台为准。迁移和测试不会自动购买套餐、创建环境或部署云函数。

## 验证

```powershell
npm run check
npm test
npm run check:wechat
npm run check:baseline
node --test exp7/tests.js
node --test exp9/tests.js
node scripts/exp8-cloud-package.js --check
```

本地测试使用模拟 wx/数据库/模型响应；官方 WXML/WXSS 编译器验证模板与样式，不等于真实模拟器或云端 AI 成功。最新结果见 [复测矩阵](docs/migration-test-matrix.md) 和 [实际输出](docs/validation-evidence-2026-10-11.txt)。

## 实验6 Agent 与 Harness

实验6在 `agent/` 中提供一个受控单Agent任务：读取脱敏训练记录、计算训练摘要，并在确认后保存实验JSON证据。工具名称、参数Schema、可访问账号和输出目录由程序白名单执行，模型不能调用任意函数或命令。运行完整证据流水线：

```powershell
npm run exp6:all
```

正常流程会使用本地 `.env` 的模型配置；测试通过注入模型和transport覆盖参数错误、工具异常、超时、步数上限和确认拒绝。密钥仍只允许出现在 `.env`，不写入日志、报告或仓库。

## 实验9 Harness 可靠性

`exp9/` 固定20条用例，记录真实模型、无模型边界和受控故障注入三组结果。当前二轮记录位于 `exp9/results/round2-live-final-20261208/`：20/20自动检查通过，关键用例E01、E06、E07重复运行9/9通过。记录了14,068个可取得的模型Token；费用未核算。受控夹具不是模型失败证据，自动通过也不能证明人体训练效果。逐例内容复核和三版本对比见 `exp9/results/final-content-review-20261208.md` 和 `exp9/results/final-comparison-20261208.json`。

## 课程和历史

期末打包复核补充了非法训练日结构的类型保护，并通过原生、核心、实验9和云端服务96项离线回归。上述20/20与性能数字保留原始 `794124c` 运行，不代表保护修订重新进行了付费评测。解压版先生成云函数共享代码；依赖Git历史的检查需从仓库完整克隆运行。详见 [期末复核记录](docs/final-handoff-checks-20261208.md)。

- 软件应用开发：只使用本目录的原生微信项目。
- 移动应用开发：`C:\Users\卢贵余\Desktop\移动应用开发\BadmintonFriendApp-UniApp` 保持原状。
- 本次迁移源为同课程 `badmintonfriend-uni` 中已迁移的原生源码（796ff0f），不复制旧 uni-app 归档或构建产物；之后请在当前项目继续修改。
- 覆盖前提交5ae11b1、实验标签 exp4-v0.1-runnable / exp4-v0.2-tested 均保留。旧PDF和旧截图未随本次覆盖更新，不能当成本次原生版实操证据。
- 最终源码仓库：[BadmintonFriendApp on GitHub](https://github.com/glorylu37/BadmintonFriendApp)。阶段性修改不自动推送；期末提交版本会按提交清单同步。项目采用 [MIT License](LICENSE)。
