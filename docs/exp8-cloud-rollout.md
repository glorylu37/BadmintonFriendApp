# 实验 8 微信云端验收

在本地课程验收结束后进行云端验收。微信小程序在 `cloud-v2` 模式调用 `generateTrainingPlanV2`，云函数用当前微信身份校验请求，再执行和本地服务一致的输入校验、模型调用及结果校验。`saveAssessment` 负责保存确认后的报告，继续读取旧版周计划，同时保留新版计划和规则降级状态。

## 准备函数包

在原生项目根目录执行以下命令。`exp8-cloud-package.js` 将共享源码转换为平铺的 CommonJS 文件，并同步 `saveAssessment` 的计划校验器。打包脚本会清理旧版生成的 `lib` 文件。`--check` 同时验证源码一致性与部署目录结构，避免微信 CLI 把子目录当作文件读取而报 `EISDIR`。

```powershell
node scripts/exp8-cloud-package.js
node scripts/exp8-cloud-package.js --check
node --test scripts/exp8-cloud-tests.js
```

## 部署与配置

1. 在微信开发者工具的云开发面板打开项目已配置的环境，确认环境 ID、`saveAssessment` 和 `listHistory`。先部署兼容两种计划的 `saveAssessment`，再创建或更新 `generateTrainingPlanV2`，记录两个函数的部署结果。函数运行时至少为 Node.js 16.13，`generateTrainingPlanV2` 执行时限设为 60 秒。
2. 在 `generateTrainingPlanV2` 的配置面板填写 `EXP8_AI_API_KEY`。模型默认为 `deepseek-flash`，更换模型时通过 `EXP8_AI_MODEL` 指定。函数只从云端环境变量读取密钥，调用 DeepSeek 官方 Chat Completions。每次模型请求限时 25 秒，输出未通过校验时最多修正一次。
3. 下列命令从原生项目根目录运行。也可在开发者工具里右键具体函数，选择“上传并部署：云端安装依赖”。函数为 `Active` 后才开始页面验收。

```powershell
$projectPath = (Get-Location).Path
$wechatCli = 'D:\微信web开发者工具\cli.bat'
$environmentId = node -p "require('./utils/config').cloudEnvId"
& $wechatCli cloud functions list --env $environmentId --project $projectPath
& $wechatCli cloud functions deploy --env $environmentId --project $projectPath --paths (Join-Path $projectPath 'cloudfunctions/saveAssessment') --remote-npm-install
& $wechatCli cloud functions deploy --env $environmentId --project $projectPath --paths (Join-Path $projectPath 'cloudfunctions/generateTrainingPlanV2') --remote-npm-install
& $wechatCli cloud functions list --env $environmentId --project $projectPath
```

## 小程序验收

将 `utils/config.js` 中的 `trainingPlanMode` 切到 `cloud-v2`，重新编译，在微信开发者工具的“自测”页关闭“本地训练服务”。使用微信登录后的普通账号，从底栏“自测”进入。

1. 选合规视频并导入含三项细分依据的合成课程 JSON，设定训练条件并生成。页面应显示实际模型返回的计划、来源和合成样例标记。云函数日志应对应同一任务号，状态为 `model`，有模型调用记录。
2. 为演示指标生成建议。页面应标记规则降级，云函数日志显示 `rule-fallback` 和 `calls=0`。
3. 确认保存模型和降级结果，打开“中心”检查两条历史。双击确认或重发同报告编号后，历史应仍按报告编号去重。重新进入“自测”检查最近已确认报告能恢复，且保留计划来源。
4. 留存版本、操作时间、任务号、页面截图与对应日志状态。日志只保留任务号、状态、错误码、调用次数和用时。模型密钥填在函数配置面板，证据取自功能页和调用日志。

## 恢复操作

如果验收失败，先查 `[羽友][training-v2]` 的错误码。`ai-not-configured` 对应缺少函数环境变量，`ai-http-401` 对应鉴权失败，`ai-http-404` 对应模型或接口问题。处理后重新生成。若云端上传在签名阶段返回 `ret=41002`，记录微信请求 ID，通过开发者工具上传菜单复试并查询函数状态。

需要立即恢复旧版入口时，把 `trainingPlanMode` 改回 `legacy` 并重新编译。已有 `generateTrainingPlan` 仍可供该入口使用。`saveAssessment` 兼容两种计划，可继续读取已确认历史。
