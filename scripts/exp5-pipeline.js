'use strict'
// 实验5 一键流水线：知识库构建 → 模型体检 → 链路运行 → 模块自测 → 回归检查 → 生成报告。
// 每条命令的控制台输出都会保存到 实验5成果/日志/，便于在报告中作为"操作记录"引用。
// 用法：node scripts/exp5-pipeline.js
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const ROOT = path.resolve(__dirname, '..')
const OUT = path.resolve(ROOT, '..', '实验5成果', '日志')
fs.mkdirSync(OUT, { recursive: true })

const steps = [
  { id: '01-知识库构建', file: '01-kb-ingest.log', args: ['rag/ingest.js'] },
  { id: '02-模型体检', file: '02-llm-doctor.log', args: ['rag/doctor.js'], allowFailure: true },
  { id: '03-链路运行', file: '03-exp5-run.log', args: ['rag/run-exp5.js'] },
  { id: '04-模块自测', file: '04-exp5-tests.log', args: ['--test', 'rag/tests.js'] },
  { id: '05-项目回归', file: '05-project-checks.log', args: ['--test', 'scripts/native-tests.js'] },
  { id: '06-源码与页面编译', file: '06-source-wechat-check.log', args: ['scripts/native-check.js'] }
]

for (const step of steps) {
  console.log(`[exp5][pipeline] ${step.id} -> ${step.file}`)
  const started = Date.now()
  const result = spawnSync(process.execPath, step.args, { cwd: ROOT, encoding: 'utf8' })
  const header = `# ${step.id}\n$ node ${step.args.join(' ')}\n开始 ${new Date(started).toISOString()}，用时 ${Date.now() - started} ms，退出码 ${result.status}\n\n`
  fs.writeFileSync(path.join(OUT, step.file), header + (result.stdout || '') + (result.stderr || ''), 'utf8')
  if (result.status !== 0 && !step.allowFailure) {
    console.error(`[exp5][pipeline] ${step.id} 失败，退出码 ${result.status}，详见 实验5成果/日志/${step.file}`)
    process.exit(result.status || 1)
  }
}

console.log('[exp5][pipeline] 生成报告与 PDF')
const report = spawnSync(process.execPath, ['scripts/exp5-report.js'], { cwd: ROOT, encoding: 'utf8' })
fs.writeFileSync(path.join(OUT, '07-report-build.log'), `# 07-报告生成\n\n${report.stdout || ''}${report.stderr || ''}`, 'utf8')
console.log(report.stdout || '', report.stderr || '')
if (report.status !== 0) process.exit(report.status || 1)
console.log('[exp5][pipeline] 完成：报告与 PDF 已输出到 实验5成果/')
