'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { readRecords, calculateSummary, executeTool } = require('./tools')

async function main() {
  const outputDir = path.resolve(__dirname, '..', '..', '实验6成果', '运行证据')
  fs.mkdirSync(outputDir, { recursive: true })
  const good = readRecords({ accountId: 'demo-user', limit: 4 })
  const summary = calculateSummary({ recordIds: good.evidenceIds }, { records: good.records })
  const cases = [
    { id: 'P01', input: { accountId: 'demo-user', limit: 4 }, result: good },
    { id: 'P02', input: { accountId: 'other-user', limit: 4 }, result: readRecords({ accountId: 'other-user', limit: 4 }) },
    { id: 'P03', input: { recordIds: good.evidenceIds }, result: summary },
    { id: 'P04', input: { tool: 'run_shell' }, result: await executeTool('run_shell', {}) }
  ]
  const target = path.join(outputDir, 'direct-tool-probe.json')
  fs.writeFileSync(target, `${JSON.stringify({ generatedAt: new Date().toISOString(), cases }, null, 2)}\n`, 'utf8')
  for (const item of cases) console.log(`[exp6][probe] ${item.id} ${item.result.ok ? 'ok' : item.result.code}`)
  console.log(`[exp6][probe] evidence=${target}`)
}

main().catch(error => { console.error(`[exp6][probe] ${error.message}`); process.exitCode = 1 })
