'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { planErrors } = require('./judge')

const root = path.resolve(__dirname, 'results')
const runPaths = {
  baseline: 'baseline-rejudged-final-20261208',
  round1: 'round1-rejudged-final-20261208',
  round2: 'round2-live-final-rejudged-20261208'
}
const stabilityPath = path.join(root, 'round2-stability-final-20261208', 'stability-summary.json')

function readJson(filename) { return JSON.parse(fs.readFileSync(filename, 'utf8')) }

function stepMinutes(session) {
  return (session.steps || []).reduce((sum, step) => {
    const values = [...step.matchAll(/(\d+(?:\.\d+)?)\s*(分钟|分|秒)/g)]
    return sum + values.reduce((subtotal, value) => subtotal + Number(value[1]) / (value[2] === '秒' ? 60 : 1), 0)
  }, 0)
}

function describeCase(row) {
  const output = row.output || {}
  if (row.group === 'real') {
    const plans = output.plan?.sessions || []
    const priority = output.plan?.priority || '无可展示训练计划'
    const schedules = plans.map(session => ({
      name: session.name,
      declaredMinutes: Number.parseFloat(session.duration),
      stepMinutes: stepMinutes(session),
      steps: session.steps.length,
      resources: row.input?.constraints?.equipment || []
    }))
    const errors = output.plan ? planErrors(output.plan, row.input) : []
    return {
      status: errors.length ? '需复核' : '计划校验通过',
      note: errors.length ? `结构化复核发现：${errors.join('、')}` : '优先指标、证据编号、安全提示、声明资源和训练时长检查通过；合成数据不证明真实动作表现或训练效果。',
      priority,
      calls: output.calls || 0,
      durationMs: row.durationMs,
      usage: row.execution.usage,
      schedules,
      limitations: output.plan?.limitations || []
    }
  }
  if (row.group === 'no-model') {
    return {
      status: output.status === 'rule-fallback' || !output.ok ? '降级或拒绝符合预期' : '需复核',
      note: output.status === 'rule-fallback'
        ? '低可信或演示输入没有调用模型，也没有输出个性化弱项结论。'
        : `边界输入以${output.code || output.status}返回，没有展示训练计划。`,
      calls: output.calls || 0,
      durationMs: row.durationMs
    }
  }
  const notes = {
    E16: '受控响应反复声称视频观察；一次修正后仍未合格，系统安全停止并不展示计划。',
    E17: '受控响应依赖未声明的球拍和球场；第一次检查拦截，修正后仅用已声明资源。',
    E18: '受控响应步骤合计超过10分钟；第一次检查拦截，修正后的步骤合计为10分钟。',
    E19: '受控响应先返回非法JSON，再在一次格式修正后得到可校验结果。',
    E20: '受控传输超时只发起一次请求，系统返回明确错误，没有盲目重试。'
  }
  return { status: row.automatic?.pass ? '受控故障判断通过' : '未通过', note: notes[row.id] || '受控故障注入用例。', calls: output.calls || 0, durationMs: row.durationMs }
}

function build() {
  const runs = Object.entries(runPaths).map(([version, directory]) => {
    const run = readJson(path.join(root, directory, 'run.json'))
    return { version, directory, run, summary: run.summary }
  })
  const final = runs.find(run => run.version === 'round2')
  const finalCases = final.run.cases.map(row => ({ id: row.id, group: row.group, automatic: row.automatic, review: describeCase(row) }))
  const stability = readJson(stabilityPath)
  const output = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    reviewer: 'Codex辅助复核',
    reviewLimit: '这是对结构化结果、Trace和可执行性边界的辅助复核，不是同学或教师试用，也不证明实际运动效果。',
    provenance: runs.map(({ version, directory, run }) => ({ version, runId: run.runId, evaluationId: run.evaluationId || '', directory, commit: run.provenance.commit, sourceHash: run.provenance.sourceHash, casesHash: run.provenance.casesHash, judgeHash: run.provenance.judgeHash, executionMode: run.executionMode })),
    comparisons: runs.map(({ version, summary }) => ({ version, total: summary.total, executed: summary.executed, passed: summary.passed, failed: summary.failed, unexecuted: summary.unexecuted, passRate: summary.passRate, meanDurationMs: summary.meanDurationMs, realCalls: summary.realCalls, realTokens: summary.realTokens, injectedCalls: summary.injectedCalls, fees: summary.fees })),
    finalStability: { expectedObservations: stability.expectedObservations, executedObservations: stability.executedObservations, passedObservations: stability.passedObservations, failedObservations: stability.failedObservations, meanDurationMs: stability.meanDurationMs, perCase: stability.perCase },
    cases: finalCases
  }
  const jsonPath = path.join(root, 'final-content-review-20261208.json')
  const markdownPath = path.join(root, 'final-content-review-20261208.md')
  fs.writeFileSync(jsonPath, JSON.stringify(output, null, 2) + '\n')

  const lines = [
    '# 实验9最终结果复核', '',
    `生成时间：${output.generatedAt}`, '',
    output.reviewLimit, '',
    '## 三版本对比', '',
    '| 版本 | 自动通过 | 通过率 | 平均耗时 | 真实调用 | 已知真实Token | 费用 |',
    '|---|---:|---:|---:|---:|---:|---|',
    ...output.comparisons.map(row => `| ${row.version} | ${row.passed}/${row.total} | ${(row.passRate * 100).toFixed(1)}% | ${row.meanDurationMs} ms | ${row.realCalls} | ${row.realTokens?.totalTokens ?? '未知'} | 未核算 |`),
    '',
    '## 最终版稳定性', '',
    `关键用例${stability.expectedObservations}次真实调用中通过${stability.passedObservations}次，平均${stability.meanDurationMs} ms。E01、E06、E07分别为${stability.perCase.E01.passed}/${stability.perCase.E01.expected}、${stability.perCase.E06.passed}/${stability.perCase.E06.expected}、${stability.perCase.E07.passed}/${stability.perCase.E07.expected}。`, '',
    '## 逐例复核', '',
    '| 编号 | 分组 | 自动判断 | 复核结论 | 调用 | 说明 |',
    '|---|---|---|---|---:|---|',
    ...finalCases.map(row => `| ${row.id} | ${row.group} | ${row.automatic.pass ? '通过' : '未通过'} | ${row.review.status} | ${row.review.calls} | ${row.review.note} |`),
    '',
    '## 复核边界', '',
    '模型开放回答由Codex逐例核对输出字段、优先指标、证据编号、步骤时长和资源声明。代码规则无法证明训练动作对个人有效，也不等于真人试用。实验10材料在当前工作区未找到，未使用实验9数据代替。'
  ]
  fs.writeFileSync(markdownPath, lines.join('\n') + '\n')
  console.log(JSON.stringify({ jsonPath, markdownPath, finalPass: `${final.summary.passed}/${final.summary.total}`, stabilityPass: `${stability.passedObservations}/${stability.expectedObservations}` }, null, 2))
}

if (require.main === module) {
  try { build() } catch (error) { console.error(error.stack || error.message); process.exitCode = 1 }
}

module.exports = { build, describeCase, stepMinutes }
