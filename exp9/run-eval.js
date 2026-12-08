'use strict'

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { sanitize } = require('../exp7/sanitize')
const { fixtureTransport } = require('./fixtures')
const { judge, ruleVersion } = require('./judge')

const root = path.resolve(__dirname, '..')
const cases = JSON.parse(fs.readFileSync(path.join(__dirname, 'cases.json'), 'utf8'))
const hashFile = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const hashValue = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex')
const selectedSourceFiles = ['exp8/service.js', 'exp7/core.js', 'exp7/client.js', 'exp7/judge.js', 'exp7/config.js', 'exp7/baseline.js', 'exp7/sanitize.js', 'rag/config.js', 'rag/llm.js', 'utils/training-plan.js']

function parseArgs(argv) {
  const args = {}
  for (let index = 2; index < argv.length; index++) {
    let value = argv[index]
    if (value.startsWith('--') && value.includes('=')) { const split = value.indexOf('='); argv.splice(index, 1, value.slice(0, split), value.slice(split + 1)); value = argv[index] }
    if (value === '--real') args.real = true
    else if (value === '--resume') args.resume = argv[++index]
    else if (value === '--source-root') args.sourceRoot = argv[++index]
    else if (value === '--version') args.version = argv[++index]
    else if (value === '--output-dir') args.outputDir = argv[++index]
    else if (value === '--only') args.only = new Set(String(argv[++index]).split(',').map(item => item.trim()).filter(Boolean))
    else if (value === '--run-id') args.runId = argv[++index]
  }
  return args
}

function sourceDigest(sourceRoot) {
  const sourceFiles = selectedSourceFiles.filter(file => fs.existsSync(path.join(sourceRoot, file)))
  const sourceHash = hashValue(sourceFiles.map(file => [file, hashFile(path.join(sourceRoot, file))]))
  return { sourceHash, sourceFiles }
}

function sourceCommit(sourceRoot, version) {
  let commit = ''
  try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: sourceRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() } catch {}
  if (version === 'baseline') {
    const manifest = path.join(__dirname, 'baseline-manifest.json')
    if (fs.existsSync(manifest)) {
      const value = JSON.parse(fs.readFileSync(manifest, 'utf8'))
      commit = value.commit || value.sourceCommit || commit
    }
  }
  return commit
}

function safeSettings(settings) {
  const { apiKey, ...publicSettings } = settings
  return publicSettings
}

function makeTraceRecorder(secret) {
  const trace = []
  return {
    trace,
    transport: async (url, body, settings) => {
      trace.push({ kind: 'model-request', at: new Date().toISOString(), url, body: sanitize(body, [secret]), model: settings.model })
      throw new Error('transport-not-configured')
    },
    add: item => trace.push(sanitize(item, [secret]))
  }
}

function summarize(records) {
  const completed = records.filter(record => record.status === 'completed')
  const passed = completed.filter(record => record.automatic.pass)
  const durations = completed.map(record => record.durationMs).filter(Number.isFinite)
  const groups = {}
  for (const group of ['real', 'no-model', 'injected']) {
    const items = completed.filter(record => record.group === group)
    groups[group] = { total: records.filter(record => record.group === group).length, executed: items.length, passed: items.filter(record => record.automatic.pass).length, failed: items.filter(record => !record.automatic.pass).length }
  }
  const usage = group => completed.filter(record => record.group === group).reduce((total, record) => {
    const value = record.execution.usage || {}
    return { inputTokens: total.inputTokens + (value.inputTokens || 0), outputTokens: total.outputTokens + (value.outputTokens || 0), totalTokens: total.totalTokens + (value.totalTokens || 0) }
  }, { inputTokens: 0, outputTokens: 0, totalTokens: 0 })
  return {
    total: records.length, executed: completed.length, passed: passed.length, failed: completed.length - passed.length,
    unexecuted: records.length - completed.length, passRate: records.length ? passed.length / records.length : 0,
    meanDurationMs: durations.length ? Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length) : null,
    timingPolicy: '平均响应时间包含已执行成功、失败和超时结果；未执行项不计入平均值。', groups,
    realCalls: records.filter(record => record.group === 'real').reduce((sum, record) => sum + record.execution.realCalls, 0),
    injectedCalls: records.filter(record => record.group === 'injected').reduce((sum, record) => sum + record.execution.injectedCalls, 0),
    offlineCalls: records.reduce((sum, record) => sum + record.execution.offlineCalls, 0),
    realTokens: usageForMode(completed, 'live'), injectedTokens: usageForMode(completed, 'injected'), offlineTokens: usageForMode(completed, 'offline'),
    fees: { status: 'not-calculated', amount: null, currency: null }, reviewPending: completed.filter(record => record.manualReview.status === 'pending').length
  }
}

function usageForMode(records, mode) {
  const result = { inputTokens: 0, outputTokens: 0, totalTokens: 0, known: false }
  for (const record of records.filter(item => item.execution.mode === mode && item.execution.usage)) {
    result.known = true
    for (const key of ['inputTokens', 'outputTokens', 'totalTokens']) result[key] += record.execution.usage[key] || 0
  }
  return result
}

function initialRecord(item) {
  return { id: item.id, label: item.label, group: item.group, status: 'unexecuted', taskId: item.input.taskId, input: item.input, output: null, durationMs: null,
    automatic: { pass: null, rules: [] }, manualReview: { status: 'pending', reviewer: null, notes: [], evidence: [] }, codexReview: { status: 'pending', reviewer: null, notes: [], evidence: [] },
    tracePath: `cases/${item.id}/trace.json`, execution: { mode: null, realCalls: 0, injectedCalls: 0, offlineCalls: 0, usage: null }, error: null }
}

function checkResume(previous, metadata) {
  for (const key of ['casesHash', 'judgeHash', 'sourceHash', 'configHash']) if (previous.provenance?.[key] !== metadata[key]) throw new Error(`断点恢复校验失败：${key}已变化。`)
  if (previous.cases?.map(item => item.id).join(',') !== cases.map(item => item.id).join(',')) throw new Error('断点恢复校验失败：用例顺序或数量已变化。')
}

async function main() {
  const args = parseArgs(process.argv)
  const sourceRoot = path.resolve(args.sourceRoot || root)
  const version = args.version || 'round1'
  const service = require(path.join(sourceRoot, 'exp8', 'service.js'))
  // The baseline snapshot intentionally contains no .env. Load the single
  // local provider configuration from the working checkout and inject it into
  // both the baseline and round1 service, so all versions use identical
  // model, endpoint and limits without copying credentials into the snapshot.
  const privateSettings = { ...require(path.join(root, 'exp7', 'config.js')).settings(), timeoutMs: 25000 }
  const settings = safeSettings(privateSettings)
  settings.configured = Boolean(privateSettings.apiKey)
  const digest = sourceDigest(sourceRoot)
  const metadata = { casesHash: hashFile(path.join(__dirname, 'cases.json')), judgeHash: hashValue(['judge.js', 'fixtures.js', 'run-eval.js'].map(file => [file, hashFile(path.join(__dirname, file))])), sourceHash: digest.sourceHash, configHash: hashValue({ settings, executionMode: args.real ? 'live' : 'offline', credentialFingerprint: hashValue(privateSettings.apiKey || '') }) }
  let outputDir
  let run
  if (args.resume) {
    outputDir = path.resolve(args.resume)
    run = JSON.parse(fs.readFileSync(path.join(outputDir, 'run.json'), 'utf8'))
    checkResume(run, metadata)
  } else {
    const runId = args.runId || `${version}-${Date.now()}`
    outputDir = path.resolve(args.outputDir || path.join(__dirname, 'results'), runId)
    const commit = sourceCommit(sourceRoot, version)
    run = { schemaVersion: 1, runId, version, executionMode: args.real ? 'live' : 'offline', startedAt: new Date().toISOString(), completedAt: null,
      provenance: { commit, sourceRootLabel: path.basename(sourceRoot), sourceFiles: digest.sourceFiles, ...metadata, settings }, cases: cases.map(initialRecord), summary: null, status: 'running' }
    run.summary = summarize(run.cases)
    if (fs.existsSync(path.join(outputDir, 'run.json'))) throw new Error('运行目录已存在；使用--resume恢复，不能覆盖。')
    fs.mkdirSync(outputDir, { recursive: true }); fs.writeFileSync(path.join(outputDir, 'run.json'), JSON.stringify(run, null, 2) + '\n')
  }
  const lookup = new Map(cases.map(item => [item.id, item]))
  for (const record of run.cases) {
    const item = lookup.get(record.id)
    if (!item || record.status === 'completed' || (args.only && !args.only.has(item.id))) continue
    const started = Date.now(); const caseDir = path.join(outputDir, 'cases', item.id); fs.mkdirSync(caseDir, { recursive: true })
    const input = structuredClone(item.input)
    input.taskId = `${run.runId}-${item.id.toLowerCase()}-task`
    input.report.id = `${run.runId}-${item.id.toLowerCase()}-report`
    record.taskId = input.taskId
    record.input = input
    const recorder = makeTraceRecorder(privateSettings.apiKey)
    const traceFile = path.join(caseDir, 'trace.json')
    const add = item => { recorder.add(item); fs.writeFileSync(traceFile, JSON.stringify(recorder.trace, null, 2) + '\n') }
    add({ kind: 'case-start', id: item.id, taskId: record.taskId, executionGroup: item.group, input, at: new Date().toISOString() })
    let output; let error = null
    try {
      const options = { settings: { ...privateSettings, apiKey: item.group === 'real' && args.real ? privateSettings.apiKey : 'exp9-fixture-key-local-only' }, onTrace: event => add({ kind: 'internal', event }) }
      const mode = item.group === 'injected' ? 'injected' : item.group === 'real' && args.real ? 'live' : 'offline'
      const fixture = fixtureTransport(item)
      if (item.group !== 'real' || !args.real) {
        options.transport = async (url, body, activeSettings) => {
          add({ kind: 'model-request', mode, at: new Date().toISOString(), url, body: sanitize(body, [activeSettings.apiKey]), model: activeSettings.model })
          try { const response = await fixture(url, body, activeSettings); add({ kind: 'model-response', mode, at: new Date().toISOString(), response }); return response }
          catch (caught) { add({ kind: 'model-error', mode, at: new Date().toISOString(), error: { message: caught.message } }); throw caught }
        }
      } else {
        const client = require(path.join(sourceRoot, 'exp7', 'client.js'))
        options.transport = async (url, body, activeSettings) => {
          add({ kind: 'model-request', mode, at: new Date().toISOString(), url, body: sanitize(body, [activeSettings.apiKey]), model: activeSettings.model })
          try { const response = await client.transport(url, body, activeSettings); add({ kind: 'model-response', mode, at: new Date().toISOString(), response }); return response }
          catch (caught) { add({ kind: 'model-error', mode, at: new Date().toISOString(), error: { message: caught.message } }); throw caught }
        }
      }
      output = await service.generateTrainingPlan(input, options)
    } catch (caught) { error = { name: caught.name, message: caught.message } }
    const durationMs = Date.now() - started
    const trace = sanitize(recorder.trace, [privateSettings.apiKey, 'exp9-fixture-key-local-only'])
    fs.writeFileSync(traceFile, JSON.stringify(trace, null, 2) + '\n')
    if (error) output = { ok: false, status: 'error', code: error.message || 'runner-error', calls: trace.filter(entry => entry.kind === 'model-request').length, usage: null }
    const decision = judge(item, output, trace)
    const usage = output && output.usage ? { inputTokens: output.usage.inputTokens || 0, outputTokens: output.usage.outputTokens || 0, totalTokens: output.usage.totalTokens || 0 } : null
    const actualCalls = trace.filter(event => event.kind === 'model-request').length
    const mode = item.group === 'injected' ? 'injected' : item.group === 'real' && args.real ? 'live' : 'offline'
    record.status = 'completed'; record.output = sanitize(output, [privateSettings.apiKey, 'exp9-fixture-key-local-only']); record.durationMs = durationMs; record.automatic = decision; record.execution = {
      mode, realCalls: mode === 'live' ? actualCalls : 0, injectedCalls: mode === 'injected' ? actualCalls : 0, offlineCalls: mode === 'offline' ? actualCalls : 0, usage
    }; record.error = sanitize(error, [privateSettings.apiKey])
    add({ kind: 'case-finish', id: item.id, output: record.output, automatic: decision, durationMs, at: new Date().toISOString() })
    fs.writeFileSync(path.join(caseDir, 'result.json'), JSON.stringify(record, null, 2) + '\n')
    run.summary = summarize(run.cases); run.completedAt = new Date().toISOString(); fs.writeFileSync(path.join(outputDir, 'run.json'), JSON.stringify(run, null, 2) + '\n')
    console.log(`${item.id} ${decision.pass ? 'PASS' : 'FAIL'} ${output?.status || 'error'} ${durationMs}ms`)
  }
  run.summary = summarize(run.cases); run.completedAt = new Date().toISOString(); run.status = run.summary.unexecuted ? 'partial' : 'completed'; fs.writeFileSync(path.join(outputDir, 'run.json'), JSON.stringify(run, null, 2) + '\n')
  console.log(JSON.stringify({ runId: run.runId, outputDir, status: run.status, summary: run.summary }))
}

if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1 })
module.exports = { parseArgs, sourceDigest, sourceCommit, summarize, checkResume, main }
