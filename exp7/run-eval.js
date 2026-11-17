'use strict'
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { execFileSync } = require('node:child_process')
const config = require('./config')
const { judge } = require('./judge')
const cases = JSON.parse(fs.readFileSync(path.join(__dirname, 'eval-cases.json'), 'utf8'))
const { generateV1 } = require('./baseline')
const EVIDENCE = path.join(config.OUTPUT, '运行证据')
function scrub(value) {
  if (Array.isArray(value)) return value.map(scrub)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key,item]) => [key, /^(apiKey|AI_API_KEY|authorization|password|accessToken)$/i.test(key) ? '[REDACTED]' : scrub(item)]))
}
async function runVersion(version, options = {}) {
  const runId = version + '-' + new Date().toISOString().replace(/[-:.TZ]/g, '') + '-' + crypto.randomBytes(3).toString('hex')
  fs.mkdirSync(EVIDENCE, { recursive: true })
  const output = path.join(EVIDENCE, runId + '.jsonl')
  const rows = []
  const selected = options.only ? cases.filter(c => c.id === options.only) : cases
  for (const item of selected) {
    const started = Date.now()
    const fn = version === 'v1' ? generateV1 : require('./core').generateV2
    const result = await fn(item.input, options)
    const row = scrub({ id: item.id, label: item.label, input: item.input, expected: item.expected, result, judgment: judge(item, result), durationMs: Date.now() - started })
    rows.push(row)
    fs.appendFileSync(output, JSON.stringify(row) + '\n', 'utf8')
    console.log(item.id + ' ' + row.label + ' ' + (row.judgment.pass ? 'PASS' : 'FAIL') + ' status=' + (result.status || result.code) + ' calls=' + result.calls + ' ms=' + row.durationMs)
    if (result.calls > 0 && /^ai-(?:http|timeout|network|not-configured)/.test(result.code || '')) throw new Error('真实接口失败，已保留当前记录并停止：' + result.code)
  }
  let commit = ''
  try { commit = execFileSync('git', ['rev-parse','HEAD'], { cwd: path.resolve(__dirname,'..'), encoding:'utf8' }).trim() } catch {}
  const sum = key => rows.reduce((s,r) => s + (r.result.usage?.[key] || 0),0)
  const report = { runId, version, completedAt: new Date().toISOString(), commit, config: config.publicConfig(), casesHash: crypto.createHash('sha256').update(JSON.stringify(cases)).digest('hex'), total: rows.length, passed: rows.filter(r => r.judgment.pass).length, calls: rows.reduce((s,r) => s + (r.result.calls || 0),0), durationMs: rows.reduce((s,r)=>s+r.durationMs,0), usage: { inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens'), totalTokens: sum('totalTokens') }, rows }
  fs.writeFileSync(path.join(EVIDENCE, runId + '.json'), JSON.stringify(report,null,2), 'utf8')
  if (!options.only) fs.writeFileSync(path.join(EVIDENCE,'latest-'+version+'.json'),JSON.stringify({runId,file:runId+'.json'}), 'utf8')
  return report
}
if (require.main === module) {
  const args = process.argv.slice(2)
  const version = args.includes('--v1') ? 'v1' : 'v2'
  const only = args.find(a=>a.startsWith('--only='))?.split('=')[1]
  runVersion(version, {only}).then(r=>console.log(JSON.stringify({runId:r.runId,passed:r.passed,total:r.total,calls:r.calls,usage:r.usage}))).catch(e=>{console.error(e.message);process.exitCode=1})
}
module.exports = { runVersion, cases, scrub }

