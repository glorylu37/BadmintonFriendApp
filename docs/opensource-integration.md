# ShuttlePoseReview 接入说明

## 来源与边界

- 来源仓库：`waylean/ShuttlePoseReview`
- 本地核验目录：`C:\Users\卢贵余\Desktop\软件应用开发\羽毛球开源\shuttleposereview-main`
- 接入参考：`stroke_metrics`、`timing`、`chain`、`recovery` 和 `score_breakdown` 字段。
- 当前小程序不依赖 Python、MediaPipe、OpenCV 或 FFmpeg 才能启动。

## 适配策略

`utils/analysis-adapter.js` 将外部 JSON 归一化为页面统一结果结构：

- 分数统一为 0—100；
- 置信度统一为 0—1；
- `timing`、`chain`、`recovery` 映射为三项动作指标；
- `score_breakdown` 映射为页面依据；
- 当前无有效姿态结果时使用明确标注的 `demo`（固定示例分数，置信度0）；不会假装从视频得到规则分析结论；
- 降级结果明确标记来源，不冒充真实模型结果。

## 许可证与复用说明

本次未直接复制 ShuttlePoseReview 的实现代码，仅参考其公开的 JSON 结构、指标命名和边界说明。正式发布前应再次核验上游仓库的许可证文件；如需复制代码或随应用分发，必须保留原许可证和版权声明。

## 结果边界

ShuttlePoseReview 的三项指标是普通手机单机位 2D 姿态复盘代理指标，适合相同用户和相近机位下的训练趋势对比，不代表真实球速、真实力量、3D 生物力学或医疗诊断。

## 本次原位覆盖说明（2026-10-11）

当前仅通过“导入对应视频的姿态 JSON”读取外部真实结果。格式演示样例含_notice且置信度0。当前未自动执行上游模型，也未在本次重新确认其许可证版本；原许可证提示保留，不能声称已取得直接复制或分发代码的授权。
