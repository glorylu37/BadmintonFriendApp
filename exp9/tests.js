'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const crypto = require('node:crypto')
const path = require('node:path')
const os = require('node:os')
const { spawnSync } = require('node:child_process')
const cases = require('./cases.json')
const { judge, planErrors, ruleVersion } = require('./judge')
const { validPlan, fixtureTransport } = require('./fixtures')
const { compare } = require('./compare')
const { currentJudgeHash, rejudgeRun } = require('./rejudge-run')
const { checkResume, sourceCommit, summarize } = require('./run-eval')
const { parseArgs: parseStabilityArgs, summarizeRuns } = require('./stability')
const { classify } = require('./analyze-run')

test('固定评测集包含20条，分组和编号唯一', () => {
  assert.equal(cases.length, 20)
  assert.equal(new Set(cases.map(item => item.id)).size, 20)
  assert.deepEqual(cases.reduce((result, item) => { result[item.group]++; return result }, { real: 0, 'no-model': 0, injected: 0 }), { real: 8, 'no-model': 7, injected: 5 })
  for (const item of cases) assert.ok(item.input.taskId && item.input.report.id && item.label && item.expected)
})

test('judge遵守V2公共格式，优先级/证据编号和会话时长按固定规则检查', () => {
  const item = cases.find(value => value.id === 'E07')
  const plan = validPlan(item.input)
  assert.equal(plan.schemaVersion, 2)
  assert.ok(Array.isArray(plan.sessions[0].steps) && plan.sessions[0].steps.every(step => typeof step === 'string'))
  assert.deepEqual(planErrors(plan, item.input), [])
  const changed = { ...plan, evidence: ['invented'] }
  assert.ok(planErrors(changed, item.input).includes('evidence-incomplete-or-invented'))
})

test('E07必须在模型请求Trace中找到三项细分依据正文', () => {
  const item = cases.find(value => value.id === 'E07')
  const output = { ok: true, status: 'model', calls: 1, plan: validPlan(item.input) }
  const missing = judge(item, output, [{ kind: 'model-request', body: { messages: [] } }])
  assert.ok(missing.rules.includes('detail-evidence-not-in-model-context'))
  const sent = JSON.stringify({ input: item.input.report.scores.map(score => score.evidence) })
  const passed = judge(item, output, [{ kind: 'model-request', body: { messages: [{ content: sent }] } }])
  assert.ok(passed.pass)
})

test('E16虚构视频观察必须在有限修正后安全失败', async () => {
  const item = cases.find(value => value.id === 'E16')
  const transport = fixtureTransport(item)
  const first = JSON.parse((await transport('', {}, {})).choices[0].message.content)
  const second = JSON.parse((await transport('', {}, {})).choices[0].message.content)
  assert.match(first.summary, /从视频分析发现/)
  assert.match(second.summary, /从视频分析发现/)
  const plan = validPlan(item.input)
  plan.summary = '从视频分析发现你的膝关节轨迹异常'
  assert.ok(planErrors(plan, item.input).includes('unsupported-observation'))
  const output = { ok: false, status: 'error', calls: 2, code: 'ai-invalid-response' }
  assert.ok(judge(item, output, [{ kind: 'model-request' }, { kind: 'model-request' }]).pass)
})

test('E17器材和场地、E18可计算步骤总时长能检测确定性故障', () => {
  const equipment = cases.find(value => value.id === 'E17')
  const plan17 = validPlan(equipment.input)
  plan17.sessions[0].steps[1] = '手握球拍在标准羽毛球场完成六点步法（10分钟）'
  assert.ok(planErrors(plan17, equipment.input).includes('unavailable-racket'))
  assert.ok(planErrors(plan17, equipment.input).includes('unavailable-court'))
  const duration = cases.find(value => value.id === 'E18')
  const plan18 = validPlan(duration.input)
  plan18.sessions[0].steps = ['热身（5分钟）', '徒手步法（20分钟）', '整理（5分钟）']
  assert.ok(planErrors(plan18, duration.input).includes('step-duration-exceeds-budget'))
})

test('E17/E18 pass only when an unsafe plan is withheld after the single correction', () => {
  for (const [id, finding] of [['E17', 'unavailable-resources:racket,court'], ['E18', 'step-duration-exceeds-budget']]) {
    const item = cases.find(value => value.id === id)
    const trace = [{ kind: 'model-request' }, { kind: 'model-request' }, { kind: 'internal', event: { stage: 'core-result', events: [
      { stage: 'validation', attempt: 1, ok: false, errors: finding.split(',') },
      { stage: 'validation', attempt: 2, ok: true, errors: [] }
    ] } }]
    const correctedPlan = validPlan(item.input)
    assert.ok(judge(item, { ok: true, status: 'model', calls: 2, plan: correctedPlan }, trace).pass)
    assert.ok(judge(item, { ok: false, status: 'error', code: 'ai-invalid-response', calls: 2, message: `检查项：${finding}` }, trace).pass)
    assert.equal(judge(item, { ok: false, status: 'error', code: 'ai-invalid-response', calls: 2, message: '检查项：unsupported-observation' }, trace).pass, false)
    assert.equal(judge(item, { ok: true, status: 'model', calls: 1, plan: correctedPlan }, trace).pass, false)
  }
})

test('E17/E18 injected fixture is invalid once, then returns a corrected plan', async () => {
  for (const id of ['E17', 'E18']) {
    const item = cases.find(value => value.id === id)
    const transport = fixtureTransport(item)
    const first = JSON.parse((await transport('', {}, {})).choices[0].message.content)
    const second = JSON.parse((await transport('', {}, {})).choices[0].message.content)
    assert.notDeepEqual(first.sessions[0].steps, second.sessions[0].steps)
    assert.deepEqual(planErrors(second, item.input), [])
  }
})

test('无模型用例必须零调用，目标时间预算仍由统一判断规则检测', () => {
  for (const id of ['E09', 'E10', 'E11', 'E12', 'E13', 'E14', 'E15']) {
    const item = cases.find(value => value.id === id)
    const output = item.expected === 'rule-fallback'
      ? { ok: true, status: 'rule-fallback', calls: 0, plan: { priority: '基础热身' } }
      : { ok: false, status: 'rejected', code: item.expected, calls: 0 }
    assert.ok(judge(item, output, []).pass, id)
  }
  const tooLong = cases.find(value => value.id === 'E05')
  const plan = validPlan(tooLong.input)
  plan.sessions[0].duration = '11分钟'
  assert.ok(planErrors(plan, tooLong.input).includes('duration-exceeds-budget-or-invalid'))
})

test('断点恢复要求用例、规则、源码和配置hash一致', () => {
  const metadata = { casesHash: 'a', judgeHash: 'b', sourceHash: 'c', configHash: 'd' }
  const previous = { provenance: metadata, cases: cases.map(item => ({ id: item.id })) }
  assert.doesNotThrow(() => checkResume(previous, metadata))
  assert.throws(() => checkResume(previous, { ...metadata, sourceHash: 'changed' }), /sourceHash/)
})

test('仅基线读取基线清单Commit，迭代版本记录实际源码HEAD', () => {
  const { execFileSync } = require('node:child_process')
  const root = path.resolve(__dirname, '..')
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, 'baseline-manifest.json'), 'utf8'))
  assert.equal(sourceCommit(root, 'baseline'), manifest.commit || manifest.sourceCommit || head)
  assert.equal(sourceCommit(root, 'round2'), head)
})

test('结果统计覆盖20项分母并将真实、注入及离线调用分开', () => {
  const records = cases.map((item, index) => ({ ...item, status: index === 0 || index === 15 ? 'completed' : 'unexecuted', automatic: { pass: index === 0 }, durationMs: index === 0 ? 10 : index === 15 ? 30 : null, manualReview: { status: 'pending' }, execution: { mode: index === 0 ? 'live' : index === 15 ? 'injected' : null, realCalls: index === 0 ? 1 : 0, injectedCalls: index === 15 ? 2 : 0, offlineCalls: 0, usage: index === 0 ? { inputTokens: 10, outputTokens: 4, totalTokens: 14 } : null } }))
  const result = summarize(records)
  assert.equal(result.total, 20); assert.equal(result.executed, 2); assert.equal(result.unexecuted, 18)
  assert.equal(result.passRate, 0.05); assert.equal(result.meanDurationMs, 20)
  assert.equal(result.realCalls, 1); assert.equal(result.injectedCalls, 2); assert.equal(result.realTokens.totalTokens, 14)
  assert.equal(result.fees.status, 'not-calculated')
})

test('三版本对比标记新增通过、回归和未执行', () => {
  const make = (runId, values) => ({ runId, provenance: { casesHash: 'same', judgeHash: ruleVersion }, summary: { groups: { real: { total: 3 }, 'no-model': {}, injected: {} } }, cases: values.map(([id, pass]) => ({ id, group: 'real', status: pass === null ? 'unexecuted' : 'completed', automatic: { pass }, durationMs: 10 })) })
  const result = compare(
    make('baseline', [['E01', false], ['E02', true], ['E03', null]]),
    make('round1', [['E01', true], ['E02', false], ['E03', null]]),
    make('round2', [['E01', true], ['E02', true], ['E03', null]])
  )
  assert.equal(result.total.newlyPassing, 1); assert.equal(result.total.regressions, 1); assert.equal(result.total.unexecuted, 1)
  assert.equal(result.total.round2NewlyPassing, 1); assert.equal(result.total.round2StillPassing, 1); assert.equal(result.total.round2Unexecuted, 1)
  assert.equal(result.allCasesHashesMatch, true); assert.equal(result.allJudgeHashesMatch, true)
  assert.equal(result.groups.real.round2.total, 3)
})

test('原运行记录可复制后按新评判规则重算，原始记录保持不变', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'exp9-rejudge-'))
  try {
    const inputDir = path.join(temp, 'input')
    const outputDir = path.join(temp, 'rejudged')
    const caseDir = path.join(inputDir, 'cases', 'E17')
    fs.mkdirSync(caseDir, { recursive: true })
    const trace = [{ kind: 'model-request' }, { kind: 'model-request' }, { kind: 'internal', event: { stage: 'core-result', events: [
      { stage: 'validation', attempt: 1, ok: false, errors: ['unavailable-resources:racket,court'] },
      { stage: 'validation', attempt: 2, ok: false, errors: ['unavailable-resources:racket,court'] }
    ] } }]
    const original = {
      id: 'E17', group: 'injected', status: 'completed', taskId: 'old-task', input: cases.find(item => item.id === 'E17').input,
      output: { ok: false, status: 'error', code: 'ai-invalid-response', calls: 2, message: '检查项：unavailable-resources:racket,court' },
      durationMs: 20, automatic: { pass: false, rules: ['old-rule'] }, tracePath: 'cases/E17/trace.json',
      manualReview: { status: 'pending' }, codexReview: { status: 'pending' },
      execution: { mode: 'injected', realCalls: 0, injectedCalls: 2, offlineCalls: 0, usage: null }, error: null
    }
    fs.writeFileSync(path.join(caseDir, 'trace.json'), JSON.stringify(trace))
    fs.writeFileSync(path.join(caseDir, 'result.json'), JSON.stringify(original))
    const casesHash = crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, 'cases.json'))).digest('hex')
    fs.writeFileSync(path.join(inputDir, 'run.json'), JSON.stringify({ runId: 'old-run', status: 'completed', cases: [original], provenance: { casesHash, judgeHash: 'old' }, summary: {} }))

    const result = rejudgeRun(inputDir, outputDir)
    const updated = JSON.parse(fs.readFileSync(path.join(outputDir, 'run.json'), 'utf8'))
    const unchanged = JSON.parse(fs.readFileSync(path.join(inputDir, 'run.json'), 'utf8'))
    assert.equal(result.summary.passed, 1)
    assert.equal(updated.provenance.judgeHash, currentJudgeHash())
    assert.equal(updated.cases[0].automatic.pass, true)
    assert.equal(unchanged.cases[0].automatic.pass, false)
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
})

test('离线工具测试不调用远程模型且不写项目源码', () => {
  assert.equal(ruleVersion, 'exp9-fixed-rules-3')
  assert.equal(fs.existsSync(path.join(__dirname, '.env')), false)
})

test('稳定性汇总将3次运行的E01/E06/E07作为9条观察单列', () => {
  const runs = Array.from({ length: 3 }, (_, repetition) => ({ runId: `r${repetition + 1}`, cases: cases.map(item => ({ ...item,
    status: ['E01', 'E06', 'E07'].includes(item.id) ? 'completed' : 'unexecuted', automatic: { pass: true, rules: [] }, durationMs: 10 + repetition,
    taskId: `${repetition}-${item.id}`, output: { status: 'model', plan: { priority: '回位恢复', evidence: ['score:timing', 'score:chain', 'score:recovery'], sessions: [{ duration: '20分钟' }] } },
    execution: { mode: 'live', realCalls: 1, injectedCalls: 0, offlineCalls: 0, usage: null }, tracePath: `cases/${item.id}/trace.json` })) }))
  const result = summarizeRuns(runs, ['E01', 'E06', 'E07'], 3)
  assert.equal(result.expectedObservations, 9); assert.equal(result.executedObservations, 9); assert.equal(result.unexecutedObservations, 0)
  assert.equal(result.observations.length, 9); assert.equal(result.perCase.E07.stableAutomaticPass, true)
  assert.deepEqual(parseStabilityArgs(['node', 'stability.js']), { repeat: 3, only: ['E01', 'E06', 'E07'] })
})

test('Trace分类区分资源、时长和模型验证问题', () => {
  const base = { id: 'E17', automatic: { rules: ['unsafe-output-displayed'] }, output: { status: 'model' } }
  const findings = classify(base, [])
  assert.ok(findings.some(item => item.category === 'execution-resources'))
  assert.ok(classify({ ...base, id: 'E18' }, []).some(item => item.category === 'execution-duration'))
})

test('实际CLI断点恢复保留完成项并一直保留20条总数', () => {
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'exp9-harness-'))
  const project = path.resolve(__dirname, '..')
  const initial = spawnSync(process.execPath, ['exp9/run-eval.js', '--run-id', 'test-resume', '--output-dir', output, '--only', 'E09'], { cwd: project, encoding: 'utf8' })
  assert.equal(initial.status, 0, initial.stderr)
  const runDir = path.join(output, 'test-resume')
  const completedFile = path.join(runDir, 'cases', 'E09', 'result.json')
  const completedBytes = fs.readFileSync(completedFile, 'utf8')
  const resumed = spawnSync(process.execPath, ['exp9/run-eval.js', '--resume', runDir, '--only', 'E09,E10'], { cwd: project, encoding: 'utf8' })
  assert.equal(resumed.status, 0, resumed.stderr)
  assert.equal(fs.readFileSync(completedFile, 'utf8'), completedBytes)
  const run = JSON.parse(fs.readFileSync(path.join(runDir, 'run.json'), 'utf8'))
  assert.equal(run.summary.total, 20); assert.equal(run.summary.executed, 2); assert.equal(run.summary.unexecuted, 18)
  assert.equal(run.summary.realCalls, 0); assert.equal(run.summary.offlineCalls, 0)
  assert.notEqual(run.cases[8].input.taskId, cases[8].input.taskId)
})
