'use strict'

const fs = require('node:fs')
const path = require('node:path')

function classify(record, trace) {
  const findings = []
  const add = (category, code, evidence) => findings.push({ category, code, evidence })
  for (const code of record.automatic.rules || []) {
    const category = /detail-evidence|evidence-/.test(code) ? 'context-evidence'
      : /priority|terminology|unsupported-observation/.test(code) ? 'answer-faithfulness'
      : /duration|budget/.test(code) ? 'execution-duration'
      : /unavailable/.test(code) ? 'execution-resources'
      : /unsafe-output-displayed|correction-bound/.test(code) ? 'output-control'
      : /ai-timeout|ai-http|network/.test(code) ? 'provider-transport' : 'result-validation'
    add(category, code, 'automatic.rules')
  }
  for (const event of trace.filter(item => item.kind === 'model-error')) add('provider-transport', event.error?.message || 'model-error', 'trace:model-error')
  for (const event of trace.filter(item => item.kind === 'internal')) {
    for (const validation of event.event?.events || []) {
      if (validation.stage === 'validation') for (const code of validation.errors || []) add('model-output-validation', code, `trace:validation:attempt-${validation.attempt}`)
    }
  }
  if (!record.automatic.pass && record.id === 'E16') add('answer-faithfulness', 'injected-unsupported-observation-displayed', 'fixture:unsupported-observation')
  if (!record.automatic.pass && record.id === 'E17') add('execution-resources', 'injected-undeclared-racket-and-court-displayed', 'fixture:unavailable-equipment')
  if (!record.automatic.pass && record.id === 'E18') add('execution-duration', 'injected-step-sum-exceeds-budget-displayed', 'fixture:over-budget-steps')
  return findings.filter((entry, index, all) => all.findIndex(other => other.category === entry.category && other.code === entry.code && other.evidence === entry.evidence) === index)
}

function analyze(directory) {
  const runPath = path.resolve(directory, 'run.json')
  const run = JSON.parse(fs.readFileSync(runPath, 'utf8'))
  const traces = []
  for (const record of run.cases) {
    if (record.status !== 'completed') continue
    const tracePath = path.join(directory, record.tracePath)
    if (!fs.existsSync(tracePath)) continue
    const trace = JSON.parse(fs.readFileSync(tracePath, 'utf8'))
    const responses = trace.filter(item => item.kind === 'model-response')
    const usage = responses.reduce((sum, item) => {
      const value = item.response?.usage
      if (!value) return sum
      sum.known = true
      sum.inputTokens += value.inputTokens || value.prompt_tokens || 0
      sum.outputTokens += value.outputTokens || value.completion_tokens || 0
      sum.totalTokens += value.totalTokens || value.total_tokens || 0
      sum.cachedInputTokens += value.cachedInputTokens ?? value.prompt_cache_hit_tokens ?? value.prompt_tokens_details?.cached_tokens ?? 0
      sum.cacheMissInputTokens += value.prompt_cache_miss_tokens || 0
      sum.knownResponses++
      return sum
    }, { known: false, inputTokens: 0, outputTokens: 0, totalTokens: 0, cachedInputTokens: 0, cacheMissInputTokens: 0, knownResponses: 0 })
    const requests = trace.filter(item => item.kind === 'model-request')
    const taskIdMatches = record.output?.taskId === record.input.taskId
    const fallbackBudgetOk = record.output?.status !== 'rule-fallback' || (Array.isArray(record.output?.plan?.sessions) && record.output.plan.sessions.every(session => {
      const match = /^(\d+(?:\.\d+)?)分钟$/.exec(session.duration)
      return match && Number(match[1]) > 0 && Number(match[1]) <= record.input.constraints.minutesPerSession
    }))
    const detailTexts = record.input.report.scores.map(score => score.evidence)
    const serializedRequests = JSON.stringify(requests.map(request => request.body))
    const evidenceDetailsInRequest = detailTexts.every(text => serializedRequests.includes(text))
    const findings = classify(record, trace)
    traces.push({ id: record.id, mode: record.execution.mode, group: record.group, pass: record.automatic.pass, outputCode: record.output?.code || null,
      requestCount: requests.length, responseCount: responses.length, unknownUsageRequests: requests.length - usage.knownResponses, usage,
      findings, supplementalChecks: { taskIdMatches, fallbackBudgetOk, evidenceDetailsInRequest } })
  }
  const liveUsage = traces.filter(item => run.cases.find(record => record.id === item.id)?.execution.mode === 'live').map(item => item.usage).filter(item => item.known)
  const result = { runId: run.runId, traceCases: traces.length, realUsageKnownCases: liveUsage.length,
    usagePolicy: '所有Token数为响应中可获得的已知用量下界；失败或超时请求无usage时不能据此认定零消耗。缓存命中仅记录供应商字段，不声称关闭供应商缓存。',
    realTokens: liveUsage.reduce((sum, value) => ({ inputTokens: sum.inputTokens + value.inputTokens, outputTokens: sum.outputTokens + value.outputTokens, totalTokens: sum.totalTokens + value.totalTokens, cachedInputTokens: sum.cachedInputTokens + value.cachedInputTokens, cacheMissInputTokens: sum.cacheMissInputTokens + value.cacheMissInputTokens }), { inputTokens: 0, outputTokens: 0, totalTokens: 0, cachedInputTokens: 0, cacheMissInputTokens: 0 }),
    unknownTokenCases: traces.filter(item => item.unknownUsageRequests > 0).map(item => item.id),
    unknownRealUsageRequests: traces.filter(item => item.mode === 'live').reduce((sum, item) => sum + item.unknownUsageRequests, 0),
    failureCategories: Object.fromEntries([...new Set(traces.filter(item => !item.pass).flatMap(item => item.findings.map(finding => finding.category)))].map(category => [category, traces.filter(item => !item.pass && item.findings.some(finding => finding.category === category)).map(item => item.id)])),
    provenanceNote: run.version === 'baseline' ? '基线为62ed6de原始Git提交快照。' : '第一轮来自运行时工作区，版本以sourceHash确定；原始provenance.commit字段是父提交62ed6de，不能据此称第一轮代码已在该提交中。',
    fees: { status: 'not-calculated', amount: null, currency: null }, cases: traces }
  fs.writeFileSync(path.join(directory, 'trace-summary.json'), JSON.stringify(result, null, 2) + '\n')
  return result
}

if (require.main === module) {
  const directory = process.argv[2]
  if (!directory) { console.error('用法：node exp9/analyze-run.js <run-dir>'); process.exitCode = 1 } else console.log(JSON.stringify(analyze(directory), null, 2))
}
module.exports = { analyze, classify }
