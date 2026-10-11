> 历史记录：以下对应原实验标签exp4-v0.1-runnable/exp4-v0.2-tested，保留原文。本次覆盖未重做历史页面实操；当前版本的实际基线/复测与验证边界请看 [原项目覆盖与复测记录](migration-test-matrix.md)。其中旧rule-fallback语义已在新版改为明确demo，不能混用。

# 实验4测试与复测记录

项目：羽友微信小程序  
版本：`exp4-v0.1-runnable` → `exp4-v0.2-tested`

| 编号 | 输入与操作 | 预期结果 | 初版结果/问题 | 修订内容 | 修订版复测 |
|---|---|---|---|---|---|
| T01 | 选择小于100MB、60秒内的 MP4 | 进入处理中并显示三项结果 | 通过，但只显示两项分数 | 统一为击球时机、发力链、回位恢复 | 通过，显示来源、依据和置信度 |
| T02 | 选择非 MP4 文件 | 明确提示格式错误，不进入分析 | 通过 | 保留并集中到 validation.js | 通过 |
| T03 | 选择超过100MB视频 | 明确提示大小错误，不保存文件 | 通过 | 保留并记录校验日志 | 通过 |
| T04 | 选择超过60秒视频 | 明确提示时长错误 | 初版未校验时长 | 新增时长校验 | 通过 |
| T05 | 用户取消选择 | 页面保持可操作，不产生错误结果 | 页面回到空状态但无日志 | 增加取消日志与稳定状态 | 通过 |
| T06 | 分析服务失败或返回空结构 | 显示失败或规则降级，不保存不确定标签 | 初版只有固定模拟结果 | 增加适配层和可解释降级 | 通过，source=rule-fallback |
| T07 | 确认保存后重新进入自测页 | 恢复最近一次报告和资料标签 | 仅保存在 globalData，重启丢失 | 增加 wx.setStorageSync 缓存 | 通过 |
| T08 | 重复点击确认、清除缓存、重新测评 | 不重复写入，清除后恢复 idle | 初版按钮状态和缓存缺失 | 增加 confirmed 守卫、历史去重和清除入口 | 通过 |

## 复现方式

1. 使用微信开发者工具导入 `BadmintonFriendApp`。
2. 进入“自测”，选择视频或使用开发者工具的模拟文件。
3. 按 T01—T08 记录页面反馈和开发者工具 Console 日志。
4. 截图按 `T01-...`、`T02-...` 编号保存到实验4成果/截图。

## 日志关键字

- `[羽友][assessment] analysis started`
- `[羽友][assessment] analysis completed`
- `[羽友][assessment] validation rejected`
- `[羽友][assessment] report confirmed`
- `[羽友][assessment] restored report`
- `[羽友][storage] read failed` / `[羽友][storage] write failed`
