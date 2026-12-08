'use strict'

const fs = require('node:fs')
const path = require('node:path')

function readRun(directory) {
  const filename = path.resolve(directory, 'run.json')
  if (!fs.existsSync(filename)) throw new Error(`找不到运行记录：${filename}`)
  return JSON.parse(fs.readFileSync(filename, 'utf8'))
}

function compare(baseline, round1, round2 = null) {
  const left = new Map(baseline.cases.map(item => [item.id, item]))
  const right = new Map(round1.cases.map(item => [item.id, item]))
  const final = new Map((round2?.cases || []).map(item => [item.id, item]))
  const ids = [...new Set([...left.keys(), ...right.keys()])].sort()
  const cases = ids.map(id => {
    const before = left.get(id); const after = right.get(id); const last = final.get(id)
    const oldPass = before?.status === 'completed' ? before.automatic.pass : null
    const newPass = after?.status === 'completed' ? after.automatic.pass : null
    const finalPass = last?.status === 'completed' ? last.automatic.pass : null
    const round2Delta = newPass === null || finalPass === null ? 'unexecuted' : newPass === finalPass ? (finalPass ? 'still-passing' : 'still-failing') : finalPass ? 'newly-passing' : 'regression'
    return { id, group: after?.group || before?.group, baseline: oldPass, round1: newPass, round2: finalPass,
      delta: oldPass === null || newPass === null ? 'unexecuted' : oldPass === newPass ? (oldPass ? 'still-passing' : 'still-failing') : newPass ? 'newly-passing' : 'regression',
      round2Delta,
      baselineDurationMs: before?.durationMs ?? null, round1DurationMs: after?.durationMs ?? null, round2DurationMs: last?.durationMs ?? null,
      baselineRules: before?.automatic?.rules || [], round1Rules: after?.automatic?.rules || [], round2Rules: last?.automatic?.rules || [] }
  })
  const total = { newlyPassing: cases.filter(item => item.delta === 'newly-passing').length,
    stillPassing: cases.filter(item => item.delta === 'still-passing').length,
    stillFailing: cases.filter(item => item.delta === 'still-failing').length,
    regressions: cases.filter(item => item.delta === 'regression').length,
    unexecuted: cases.filter(item => item.delta === 'unexecuted').length,
    round2NewlyPassing: cases.filter(item => item.round2Delta === 'newly-passing').length,
    round2StillPassing: cases.filter(item => item.round2Delta === 'still-passing').length,
    round2StillFailing: cases.filter(item => item.round2Delta === 'still-failing').length,
    round2Regressions: cases.filter(item => item.round2Delta === 'regression').length,
    round2Unexecuted: cases.filter(item => item.round2Delta === 'unexecuted').length }
  return { schemaVersion: 1, baselineRunId: baseline.runId, round1RunId: round1.runId,
    round2RunId: round2?.runId || null,
    casesHashMatches: baseline.provenance.casesHash === round1.provenance.casesHash,
    allCasesHashesMatch: round2 ? baseline.provenance.casesHash === round1.provenance.casesHash && round1.provenance.casesHash === round2.provenance.casesHash : baseline.provenance.casesHash === round1.provenance.casesHash,
    judgeHashMatches: baseline.provenance.judgeHash === round1.provenance.judgeHash,
    allJudgeHashesMatch: round2 ? baseline.provenance.judgeHash === round1.provenance.judgeHash && round1.provenance.judgeHash === round2.provenance.judgeHash : baseline.provenance.judgeHash === round1.provenance.judgeHash,
    total, groups: Object.fromEntries(['real', 'no-model', 'injected'].map(group => [group, {
      baseline: baseline.summary.groups[group], round1: round1.summary.groups[group], round2: round2?.summary.groups[group] || null
    }])), cases }
}

function main(argv = process.argv) {
  const args = Object.fromEntries(argv.slice(2).map((value, index, all) => {
    const [key, ...rest] = value.replace(/^--/, '').split('=')
    if (rest.length) return [key, rest.join('=')]
    return [key, all[index + 1] && !all[index + 1].startsWith('--') ? all[index + 1] : '']
  }).filter(([key]) => ['baseline', 'round1', 'round2', 'output'].includes(key)))
  if (!args.baseline || !args.round1) throw new Error('用法：node exp9/compare.js --baseline <run-dir> --round1 <run-dir> [--output <file>]')
  const result = compare(readRun(args.baseline), readRun(args.round1), args.round2 ? readRun(args.round2) : null)
  if (args.output) fs.writeFileSync(path.resolve(args.output), JSON.stringify(result, null, 2) + '\n')
  console.log(JSON.stringify(result, null, 2))
}

if (require.main === module) {
  try { main() } catch (error) { console.error(error.message); process.exitCode = 1 }
}
module.exports = { compare, readRun }
