'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { sourceDigest } = require('./run-eval')

const root = path.resolve(__dirname, '..')
const defaultIds = ['E01', 'E06', 'E07']

function parseArgs(argv) {
  const args = { repeat: 3, only: defaultIds }
  for (let index = 2; index < argv.length; index++) {
    let value = argv[index]
    if (value.startsWith('--') && value.includes('=')) { const split = value.indexOf('='); argv.splice(index, 1, value.slice(0, split), value.slice(split + 1)); value = argv[index] }
    if (value === '--real') args.real = true
    else if (value === '--version') args.version = argv[++index]
    else if (value === '--source-root') args.sourceRoot = argv[++index]
    else if (value === '--output-dir') args.outputDir = argv[++index]
    else if (value === '--run-id') args.runId = argv[++index]
    else if (value === '--repeat') args.repeat = Number(argv[++index])
    else if (value === '--only') args.only = argv[++index].split(',').map(item => item.trim()).filter(Boolean)
    else throw new Error(`未知参数：${value}`)
  }
  if (!Number.isInteger(args.repeat) || args.repeat < 3 || args.repeat > 10) throw new Error('稳定性复测次数必须为3到10之间的整数。')
  if (!args.only.length || args.only.some(id => !defaultIds.includes(id)) || new Set(args.only).size !== args.only.length) throw new Error('稳定性用例只允许从E01,E06,E07中选取且不得重复。')
  return args
}

function summarizeRuns(runs, ids, repeat) {
  const observations = runs.flatMap((run, index) => ids.map(id => {
    const record = run.cases.find(item => item.id === id)
    return { repetition: index + 1, runId: run.runId, id, status: record?.status || 'unexecuted', pass: record?.status === 'completed' ? record.automatic.pass : null,
      rules: record?.automatic.rules || [], durationMs: record?.durationMs ?? null, taskId: record?.taskId || null,
      outputStatus: record?.output?.status || null, outputCode: record?.output?.code || null,
      keyResult: record?.output?.plan ? { priority: record.output.plan.priority, evidence: record.output.plan.evidence, sessionDurations: record.output.plan.sessions.map(session => session.duration) } : null,
      execution: record?.execution || null, tracePath: record ? `${run.runId}/${record.tracePath}` : null }
  }))
  const executed = observations.filter(item => item.status === 'completed')
  const passed = executed.filter(item => item.pass)
  const expected = ids.length * repeat
  return { expectedObservations: expected, executedObservations: executed.length, passedObservations: passed.length, failedObservations: executed.length - passed.length,
    unexecutedObservations: expected - executed.length, passRate: expected ? passed.length / expected : 0,
    meanDurationMs: executed.length ? Math.round(executed.reduce((sum, item) => sum + item.durationMs, 0) / executed.length) : null,
    perCase: Object.fromEntries(ids.map(id => {
      const selected = executed.filter(item => item.id === id)
      return [id, { expected: repeat, executed: selected.length, passed: selected.filter(item => item.pass).length, failed: selected.filter(item => !item.pass).length,
        durationsMs: selected.map(item => item.durationMs), statuses: selected.map(item => item.outputStatus),
        stableAutomaticPass: selected.length === repeat && selected.every(item => item.pass) }]
    })), observations }
}

async function runChild(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: root, stdio: 'inherit', windowsHide: true })
    child.on('error', reject)
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(`评测子进程退出码：${code}`)))
  })
}

async function main(argv = process.argv) {
  const args = parseArgs(argv)
  const version = args.version || 'baseline'
  const sourceRoot = path.resolve(args.sourceRoot || root)
  const sourceHash = sourceDigest(sourceRoot).sourceHash
  const runId = args.runId || `${version}-stability-${Date.now()}`
  if (!/^[A-Za-z0-9_-]{1,65}$/.test(runId)) throw new Error('稳定性run-id必须是1到65个字母、数字、下划线或连字符。')
  const directory = path.resolve(args.outputDir || path.join(__dirname, 'results'), runId)
  const filename = path.join(directory, 'stability-summary.json')
  if (fs.existsSync(directory)) throw new Error('稳定性运行目录已存在；请选择新run-id，不能覆盖。')
  fs.mkdirSync(directory, { recursive: true })
  const runs = []
  const base = { schemaVersion: 1, runId, version, executionMode: args.real ? 'live' : 'offline', startedAt: new Date().toISOString(), sourceHash,
    cases: args.only, repeat: args.repeat, description: '关键用例独立重复观察；各子run是3/20部分运行，不作为额外完整测试集，也不改变主评测通过数。' }
  const save = error => fs.writeFileSync(filename, JSON.stringify({ ...base, completedAt: new Date().toISOString(), status: error ? 'interrupted' : runs.length === args.repeat ? 'completed' : 'running', error: error || null, ...summarizeRuns(runs, args.only, args.repeat) }, null, 2) + '\n')
  save(null)
  try {
    for (let index = 0; index < args.repeat; index++) {
      if (sourceDigest(sourceRoot).sourceHash !== sourceHash) throw new Error('稳定性运行期间源码hash发生变化；已停止后续付费调用。')
      const childId = `${runId}-r${index + 1}`
      const childArgs = ['exp9/run-eval.js', '--version', version, '--source-root', sourceRoot, '--output-dir', directory, '--run-id', childId, '--only', args.only.join(',')]
      if (args.real) childArgs.push('--real')
      await runChild(childArgs)
      const run = JSON.parse(fs.readFileSync(path.join(directory, childId, 'run.json'), 'utf8'))
      if (run.provenance.sourceHash !== sourceHash) throw new Error('子run源码hash与稳定性初始hash不一致。')
      if (runs.length && ['casesHash', 'judgeHash', 'configHash'].some(key => runs[0].provenance[key] !== run.provenance[key])) throw new Error('稳定性运行期间用例、评判器或配置发生变化。')
      runs.push(run); save(null)
    }
  } catch (error) { save(error.message); throw error }
  console.log(JSON.stringify({ runId, directory, ...summarizeRuns(runs, args.only, args.repeat) }))
}

if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1 })
module.exports = { parseArgs, summarizeRuns, main }
