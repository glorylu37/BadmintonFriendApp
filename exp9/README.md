# 实验9 Harness可靠性评测

本目录是独立评测Harness，不改变实验8公共接口。固定20个用例与统一判断规则用于基线和第一轮；公共训练计划仍为`schemaVersion: 2`，`sessions[].steps`仍是字符串数组。真实模型和故障注入分别计数，费用不从Token推测，当前费用状态为“未核算”。

## 运行

所有运行器命令都从`BadmintonFriendApp`根目录执行。默认离线模式用本地确定性模型替身，不产生外部API调用。

```powershell
node exp9/run-eval.js --version round1 --run-id round1-offline
node --test exp9/tests.js
```

基线需要事先由`prepare-baseline.js`准备Git提交快照。正式真实运行示例：

```powershell
node exp9/run-eval.js --version baseline --source-root exp9/.runtime/baseline-62ed6de --real --run-id baseline-live
node exp9/run-eval.js --version round1 --real --run-id round1-live
```

真实运行需要项目本地`.env`中已经配置实验5/7所用的模型账号；密钥不会复制到基线快照。基线和第一轮使用原始固定记录。第二轮把器材/场地与步骤时间检查加入运行时计划校验，并通过一次有限修正提示模型重写；持续不合格时不展示计划。公开训练计划仍使用 schemaVersion 2，字段和云函数请求/响应格式不变。

只运行指定无模型或注入用例可使用`--only E09,E10,E11,E12,E13,E14,E15,E16,E17,E18,E19,E20`。`--resume <run目录>`会校验固定用例、评判规则、源代码和配置哈希，并跳过已经完成的用例。不要使用相同运行目录启动新实验；新运行用不同`--run-id`。

每次运行写入`exp9/results/<runId>/run.json`；逐例输入、结果和脱敏Trace位于`cases/<EID>/`。20项总数一直作为通过率分母，未执行、失败、平均耗时、各组调用数和Token分别记录。Token缺失与0区分；费用标注未核算。每例包含待人工审核与Codex复核的状态和证据字段。

第一轮固定评判规则为`exp9-fixed-rules-1`。第二轮把E17/E18中第一次校验失败、第二次修正后通过的结果判为通过；若修正后仍不合格但安全阻止展示，也判为通过。规则升为`exp9-fixed-rules-3`。为保持三版本同一评判规则，先对基线和第一轮的原始输出、Trace做离线复核副本，原始证据目录保持不变：

```powershell
node exp9/rejudge-run.js --input exp9/results/baseline-live-20261201 --output exp9/results/baseline-rejudged-final-20261208
node exp9/rejudge-run.js --input exp9/results/round1-live-20261201 --output exp9/results/round1-rejudged-final-20261208
node exp9/run-eval.js --version round2 --real --run-id round2-live-final-20261208
$finalSourceCommit = git rev-parse HEAD
node exp9/rejudge-run.js --input exp9/results/round2-live-final-20261208 --output exp9/results/round2-live-final-rejudged-20261208 --commit $finalSourceCommit
node exp9/compare.js --baseline exp9/results/baseline-rejudged-final-20261208 --round1 exp9/results/round1-rejudged-final-20261208 --round2 exp9/results/round2-live-final-rejudged-20261208
node exp9/build-final-content-review.js
node exp9/analyze-run.js exp9/results/baseline-live
```

真实模型用例与E19/E20故障注入保持原判断。E17/E18受控响应第一次返回未声明器材或超预算方案；第二轮代码发出一次针对性修正后，夹具返回满足约束的计划。基线/第一轮在第一次返回时展示不合格结果，因此仍判失败。若第二轮修正后仍不合格，安全拒绝且仅调用两次也判通过。

E16、E17、E18、E19、E20均通过本地注入的受控响应验证Harness行为，不应记作实际DeepSeek结果。E07检查真实传输请求里包含细分依据正文，同时检查最终计划仍引用三个V2证据编号；它不要求逐字照抄依据正文。

`case-guide.json`补充各组前置条件和判断规则。`analyze-run.js`从原始Trace重新汇总可取得的Token和缓存命中Token，列出未知用量，并补查taskId和规则降级时长。这些是独立补充核对，不改写冻结评判器的原始通过数。

```powershell
node exp9/stability.js --version round2 --real --run-id round2-stability-final-20261208
```

稳定性默认选E01、E06、E07各运行3次，共9条观察。基线已有2026-12-01的9条真实重复记录；最终版完成第二轮完整20项后，按相同用例各重复三次。移除`--real`可离线自测。每次新run-id下的子运行保留20条固定项但只执行3条，统一在`stability-summary.json`中按9条观察统计；不能把子运行3/20视为三轮完整回归。

基线来自`62ed6de`原始Git快照。第一轮来自运行时已修改的工作区，以`provenance.sourceHash`对应其源码；原始记录中的`provenance.commit=62ed6de`只标识父提交，不能把第一轮修改描述为已经包含在该提交中。最终推送的Commit另行记录。原始`summary.realTokens`与`trace-summary.realTokens`均是响应可获得的已知Token下界；超时等无usage请求可能仍产生供应商消耗，费用保持未核算。Trace中的供应商缓存命中不等于应用启用了历史结果缓存；评测未伪称关闭供应商缓存。

## 两轮边界

第一轮聚焦传入细分依据、避免依据中的指令污染，并拦截明确虚构的视频观察。第二轮处理器材/场地依赖与步骤时长校验。开放回答的语义忠实性仍需人工检查；程序关键词校验不构成视频分析或专业训练效果证明。
