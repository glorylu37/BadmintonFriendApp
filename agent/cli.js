'use strict'

const fs = require('node:fs')
const path = require('node:path')
const readline = require('node:readline/promises')
const { runAgent } = require('./harness')

function options(argv) {
  const result = { confirm: 'ask', taskId: '', outputDir: '', goal: '读取最近训练评估记录，统计平均分、指标变化和最弱项，生成带证据的训练建议并在确认后保存摘要。' }
  for (const arg of argv) {
    if (arg.startsWith('--confirm=')) result.confirm = arg.slice(10)
    else if (arg.startsWith('--task-id=')) result.taskId = arg.slice(10)
    else if (arg.startsWith('--output-dir=')) result.outputDir = arg.slice(13)
    else if (arg.startsWith('--goal=')) result.goal = arg.slice(7)
  }
  if (!['ask', 'yes', 'no'].includes(result.confirm)) throw new Error('confirm必须是ask、yes或no')
  return result
}

async function main() {
  const parsed = options(process.argv.slice(2))
  const outputDir = parsed.outputDir || path.resolve(__dirname, '..', '..', '实验6成果', '运行证据')
  const confirm = async operation => {
    console.log(`[exp6][confirm] ${operation.impact}`)
    if (parsed.confirm === 'ask') {
      if (!process.stdin.isTTY) return false
      const input = readline.createInterface({ input: process.stdin, output: process.stdout })
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 30000)
      try {
        const answer = await input.question('保存以上统计摘要？输入 yes 同意，其余输入拒绝（30秒）：', { signal: controller.signal })
        return answer.trim().toLowerCase() === 'yes'
      } catch (error) {
        return false
      } finally {
        clearTimeout(timer)
        input.close()
      }
    }
    console.log(`[exp6][confirm] decision=${parsed.confirm}`)
    return parsed.confirm === 'yes'
  }
  const result = await runAgent({ taskId: parsed.taskId || undefined, goal: parsed.goal, outputDir, confirm })
  fs.mkdirSync(outputDir, { recursive: true })
  const resultPath = path.join(outputDir, `${result.taskId}-result.json`)
  fs.writeFileSync(resultPath, `${JSON.stringify({ ...result, events: undefined }, null, 2)}\n`, 'utf8')
  fs.writeFileSync(path.join(outputDir, 'latest-run.json'), `${JSON.stringify({ taskId: result.taskId, status: result.status }, null, 2)}\n`, 'utf8')
  console.log(JSON.stringify({ taskId: result.taskId, status: result.status, reason: result.reason, steps: result.steps, durationMs: result.durationMs, summary: result.summary || null, resultPath }, null, 2))
  if (result.status !== 'completed') process.exitCode = 1
}

main().catch(error => { console.error(`[exp6][cli] ${error.message}`); process.exitCode = 1 })
