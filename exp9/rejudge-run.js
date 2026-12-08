'use strict'

const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const cases = require('./cases.json')
const { judge, ruleVersion } = require('./judge')
const { summarize } = require('./run-eval')

function hashFile(filename) {
  return crypto.createHash('sha256').update(fs.readFileSync(filename)).digest('hex')
}

function hashValue(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function currentJudgeHash() {
  const files = ['judge.js', 'fixtures.js', 'run-eval.js']
  return hashValue(files.map(file => [file, hashFile(path.join(__dirname, file))]))
}

function rejudgeRun(inputDirectory, outputDirectory, { commit = '' } = {}) {
  const input = path.resolve(inputDirectory)
  const output = path.resolve(outputDirectory)
  if (input === output) throw new Error('复核输出必须使用新目录，不能覆盖原始运行记录。')
  if (!fs.existsSync(path.join(input, 'run.json'))) throw new Error(`找不到运行记录：${input}`)
  if (fs.existsSync(output)) throw new Error(`复核目录已存在：${output}`)

  const source = JSON.parse(fs.readFileSync(path.join(input, 'run.json'), 'utf8'))
  const casesHash = hashFile(path.join(__dirname, 'cases.json'))
  if (source.provenance?.casesHash !== casesHash) throw new Error('固定用例Hash变化，不能用当前规则复核该运行。')
  fs.cpSync(input, output, { recursive: true, errorOnExist: true, force: false })

  const runFile = path.join(output, 'run.json')
  const run = JSON.parse(fs.readFileSync(runFile, 'utf8'))
  const lookup = new Map(cases.map(item => [item.id, item]))
  for (const record of run.cases) {
    if (record.status !== 'completed') continue
    const item = lookup.get(record.id)
    if (!item) throw new Error(`运行中包含未知用例：${record.id}`)
    const traceFile = path.resolve(output, record.tracePath)
    const relative = path.relative(output, traceFile)
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error(`Trace路径越界：${record.tracePath}`)
    const trace = JSON.parse(fs.readFileSync(traceFile, 'utf8'))
    record.automatic = judge(item, record.output, trace)
    const resultFile = path.join(output, 'cases', record.id, 'result.json')
    fs.writeFileSync(resultFile, JSON.stringify(record, null, 2) + '\n')
  }

  const at = new Date().toISOString()
  run.rejudged = { at, reason: `原始输入、输出和Trace不变；使用固定规则版本${ruleVersion}重新计算自动判断。` }
  run.evaluationId = path.basename(output)
  if (commit) run.provenance.commit = commit
  run.provenance.judgeHash = currentJudgeHash()
  run.summary = summarize(run.cases)
  run.status = run.summary.unexecuted ? 'partial' : 'completed'
  fs.writeFileSync(runFile, JSON.stringify(run, null, 2) + '\n')
  return { runId: run.runId, evaluationId: run.evaluationId, output: output, status: run.status, summary: run.summary }
}

function main(argv = process.argv) {
  const args = {}
  for (let index = 2; index < argv.length; index++) {
    const value = argv[index]
    if (value === '--input') args.input = argv[++index]
    else if (value === '--output') args.output = argv[++index]
    else if (value === '--commit') args.commit = argv[++index]
  }
  if (!args.input || !args.output) throw new Error('用法：node exp9/rejudge-run.js --input <原始运行目录> --output <新复核目录>')
  console.log(JSON.stringify(rejudgeRun(args.input, args.output, { commit: args.commit || '' }), null, 2))
}

if (require.main === module) {
  try { main() } catch (error) { console.error(error.stack || error.message); process.exitCode = 1 }
}

module.exports = { currentJudgeHash, rejudgeRun }
