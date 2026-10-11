# BadmintonFriendApp

一个用于羽毛球自我测评、能力标签和球友发现的微信小程序课程项目，产品名为“羽友”。

本仓库用于《AI软件开发环境安装与配置》实验，记录个人软件项目的初始化过程、运行入口、版本管理和后续开发方向。
## 项目目标

球友完成动作自我测评后，系统生成基础能力标签；发布或报名球局时，参与者可参考彼此的标签寻找实力相近的球友，并获得后续训练建议。

当前原型验证四栏信息架构和一条核心流程：

1. 寻友：浏览昵称、水平、地区、时段和能力标签。
2. 聊天：查看本地演示会话并发送消息。
3. 自测：选择 MP4 短视频，完成校验、处理中、结果和确认保存。
4. 我的：编辑昵称、地区、常用时段，管理展示视频公开开关。

本学期 MVP 是“上传短视频 -> 姿态测评 -> 能力标签 -> AI训练建议 -> 用户确认保存”。测评页调用微信云开发云函数生成个性化训练计划；寻友、聊天和资料页使用演示数据，不代表已接入真实多用户后端。

姿态测评能力计划参考开源项目 ShuttlePoseReview、badminton_training 等，后续接入视频上传和姿态分析服务。测评结果仅用于训练与匹配参考，不作为医疗或专业运动诊断。

## 技术栈

- 微信小程序原生框架
- 微信开发者工具 `2.01.2510290`
- JavaScript、WXML、WXSS
- 微信云开发云函数：`cloudfunctions/generateTrainingPlan`
- 可选开源分析适配：ShuttlePoseReview 结构化 JSON

## 本地运行

1. 打开微信开发者工具。
2. 选择“导入项目”。
3. 选择本仓库根目录。
4. 使用测试号或自己的小程序 AppID 编译运行。
5. 如需启用 AI，在微信开发者工具“云开发”中部署 `cloudfunctions/generateTrainingPlan`，并按 `docs/wechat-ai-integration.md` 配置云函数环境变量。

可用 `node scripts/exp4_static_checks.js` 检查视频校验和测评结构，使用 `node scripts/ai_integration_check.js` 检查微信云开发 AI 接入是否完整。

项目内 `project.config.json` 使用 `touristappid`，仅用于本地学习和演示；发布前必须替换为自己的 AppID。

## 目录结构

```text
BadmintonFriendApp/
├── app.js                 # 小程序入口
├── app.json               # 页面和窗口配置
├── app.wxss               # 全局样式
├── pages/
│   ├── index/             # 寻友
│   ├── chat/              # 本地演示聊天
│   ├── assessment/        # 视频自测闭环
│   ├── profile/           # 我的资料
│   └── matches/           # 后续约球活动
├── cloudfunctions/
│   └── generateTrainingPlan/ # 微信云开发 AI 训练计划函数
├── project.config.json    # 微信开发者工具项目配置
└── project.private.config.json # 本地私有配置，不提交
```

## Git 规范

默认分支为 `main`。提交信息采用 `类型: 简短说明` 格式，例如：

```text
feat: 添加自我测评页面
docs: 完善项目说明
fix: 修复标签显示问题
```

## 许可证

本项目采用 [MIT License](LICENSE)。
