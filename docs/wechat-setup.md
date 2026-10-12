# 软件应用开发：原项目原位更新

日期：2026-10-11。本次使用 `C:\Users\卢贵余\Desktop\软件应用开发\BadmintonFriendApp`，不是另一个项目文件夹。微信开发者工具里打开原来的 **BadmintonFriendApp** 卡片即可。

## 一：先运行本地非 AI 闭环

1. 打开原项目 → 点击“编译”。保留原 AppID；真实云开发需要当前微信账号有该 AppID/环境权限，测试号不等于云开发权限。
2. 普通用户演示登录；底栏为寻友、聊天、自测、我的、中心。
3. 自测：选择有效 MP4（大小大于0且不超过100MB，时长大于0且不超过60秒）→ 查看演示报告和检测依据 → 未配置 AI 时查看规则建议 → 确认并保存 → 中心查看历史。
4. 重新进入自测验证最近报告恢复；重复确认不能生成重复记录。
5. 清空本地业务缓存只清当前演示账号的资料、报告和历史，不删除云端记录。
6. 如开发者工具沿用本地启动条件而直接进入自测，未登录时会跳回登录页。

源码在项目根目录（miniprogramRoot=./），云函数在 cloudfunctions/；无需 HBuilderX 或“构建 npm”。图标、测试和文档已在原项目内更新，没有新建顶层项目文件夹。

## 二：微信云开发

代码覆盖不会创建云环境、购买套餐或自动部署。免费试用、配额、套餐和费用以你的控制台当前显示为准。

1. 点击微信开发者工具“云开发”，选择已有环境；如果尚未开通，先查看费用和试用条件。
2. 将环境 ID 填入 `utils/config.js` 的 cloudEnvId。环境 ID 不是 API Key。
3. 数据库创建 users、banners、assessments 三个集合。每个集合填写 `docs/database-rules.json` 的自定义安全规则：禁止客户端直接读写，只通过验证身份的云函数访问。
4. 可导入 `docs/banner-seed.json` 到 banners；users 和 assessments 分别由同步资料、确认保存报告初始化。
5. 右键 cloudfunctions/ 内七个函数，逐个“上传并部署：云端安装依赖”：syncUser、listBanners、listHistory、saveAssessment、adminListUsers、adminGetUser、generateTrainingPlan。
6. 确认 AI 函数执行超时为60秒；当前代码给外部 HTTPS 请求45秒超时（可在云函数环境变量中用 `AI_TIMEOUT_MS` 调整，范围5000—50000毫秒）。当前方案通过云函数访问 OpenAI 兼容接口，不依赖云开发 AI 套餐。

后端只信任 cloud.getWXContext().OPENID，不信任前端传入的身份/角色。admin/admin123 仅是本地演示入口；真实云端管理员需要环境拥有者在 users 集合中给真实微信用户设置 role=admin，syncUser 不接受前端提升角色。

不同演示账号本地缓存隔离；同一个真实微信账号切换演示角色不会变成另一个真实云端用户。

## 三：中转站/外部 OpenAI 兼容接口（中午版本架构）

不需要进入云开发 **AI → 第三方模型**，也不需要开通标准版套餐。进入云开发控制台 → 云函数 → `generateTrainingPlan` → 配置 → 环境变量，新增以下四项：

```text
AI_BASE_URL=https://zrocode.cc/v1
AI_API_KEY=<zrocode 控制台生成的密钥>
AI_MODEL=auto
AI_API_MODE=chat
```

当前版本恢复中午的外部 OpenAI 兼容架构。`AI_MODEL=auto` 时，云函数先用密钥请求 `https://zrocode.cc/v1/models`，自动选择第一个非 embedding、非语音/图片模型，再请求 `https://zrocode.cc/v1/chat/completions`，不需要手动查看模型 ID。如果 zrocode 控制台给出的模型只支持 Responses API，把 `AI_API_MODE` 改为 `responses`，程序会请求 `/v1/responses`。`AI_PROVIDER` 不需要配置，程序固定显示 zrocode。不要把 API Key 填到小程序前端、`project.config.json` 或聊天中。保存后右键 `generateTrainingPlan`，选择“上传并部署：云端安装依赖”。

当前已确认 `https://zrocode.cc/v1/chat/completions` 和 `/v1/responses` 在未带密钥时均返回鉴权提示，说明两个路由可达；没有 Key 时不能验证模型权限。模型 ID 必须使用 zrocode 控制台的准确值，不要自行猜测。曾在聊天里发送过的密钥应撤销换新，不再发送密钥截图。

实际验证：自测 → 生成中 → 已生成 → 展示训练项目、步骤、休息、周计划和建议依据 → 确认保存 → 中心历史显示训练摘要。缺环境、缺密钥、权限错误、超时、额度耗尽、非法 JSON 均显示明确降级信息，不冒充 AI 成功。

## 五：视频事实与范围

选视频只校验输入，不会直接提取姿态。演示分数为固定68/64/62、置信度0；不能写成从视频检测出了具体缺陷。

“导入对应视频的姿态 JSON”支持 stroke_metrics[0].timing/chain/recovery 及 score_breakdown，只展示外部提供的结果。请保证真实 JSON 对应所选视频。`docs/shuttlepose-format-demo.json` 只是格式样例；保留 _notice 后，即使误填高置信度也按演示处理。

AI 只接收结构化指标、依据、来源、置信度和限制，不接收原视频或临时路径。只有可靠非演示结果且置信度至少0.65，用户确认后才更新能力标签。仅作训练参考，不代表真实球速、力量、3D生物力学或医疗诊断。

## 六：截图与日志

待实拍：
S01 原项目路径与编译后的登录/首页；S02 无效输入反馈；
S03 报告来源、依据和置信度；S04 AI真实成功（或未配置提示，注明区别）；
S05 确认保存；S06 重新进入后缓存恢复；S07 中心历史；S08 清空回初始。

截图不能包含 API Key、AppSecret、token 或个人敏感信息。客户端日志在“调试器 → Console”，前缀 [羽友][assessment] / [羽友][storage] / [羽友][cloud]；云函数日志在云开发对应函数“日志”，仅输出安全错误码。

本地验证命令：npm run check、npm test、npm run check:wechat、npm run check:baseline。
官方编译器默认安装目录 D:\微信web开发者工具，可给 scripts/wechat-compile-check.js 传入其他目录。
自动化模拟测试和编译通过，不等于微信模拟器实操、真机或真实 AI 连通。实验 PDF 未随本次覆盖更新，后续应使用本次真实截图补充。

