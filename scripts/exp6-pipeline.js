'use strict'

// 实验6证据流水线：工具探针 → 真实模型Agent → Agent测试 → 原项目回归 → PDF报告。
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const ROOT = path.resolve(__dirname, '..')
const OUT = path.resolve(ROOT, '..', '实验6成果')
const LOG_DIR = path.join(OUT, '日志')
const marker = path.resolve(process.env.USERPROFILE || '', '.codex', 'plugins', 'cache', 'openai-primary-runtime', 'pdf', '26.1015.12040', 'skills', 'pdf', 'container_tools', 'mark_artifact_operation_started.mjs')
fs.mkdirSync(LOG_DIR, { recursive: true })

const steps = [
  { id: '01-工具直接探针', file: '01-direct-tool-probe.log', args: ['agent/probe.js'] },
  { id: '02-真实模型Agent循环', file: '02-live-agent.log', args: ['agent/cli.js', '--confirm=yes', '--task-id=exp6-live-normal'], allowFailure: true },
  { id: '03-Agent与Harness测试', file: '03-agent-tests.log', args: ['--test', 'agent/tests.js'] },
  { id: '04-既有项目回归测试', file: '04-native-tests.log', args: ['--test', 'scripts/native-tests.js'] },
  { id: '05-原生源码检查', file: '05-native-check.log', args: ['scripts/native-check.js'] },
  { id: '06-微信模板检查', file: '06-wechat-check.log', args: ['scripts/wechat-compile-check.js'] }
]

function runNode(args) {
  return spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', windowsHide: true })
}

for (const step of steps) {
  console.log(`[exp6][pipeline] ${step.id} -> ${step.file}`)
  const started = Date.now()
  const result = runNode(step.args)
  const header = `# ${step.id}\n$ node ${step.args.join(' ')}\n开始 ${new Date(started).toISOString()}，用时 ${Date.now() - started} ms，退出码 ${result.status}\n\n`
  fs.writeFileSync(path.join(LOG_DIR, step.file), header + (result.stdout || '') + (result.stderr || ''), 'utf8')
  if (result.status !== 0 && !step.allowFailure) {
    console.error(`[exp6][pipeline] ${step.id} 失败，详见 实验6成果/日志/${step.file}`)
    process.exit(result.status || 1)
  }
}

// PDF技能要求在首次生成PDF前登记一次产物操作；报告脚本本身只负责HTML/PDF生成。
if (fs.existsSync(marker)) {
  const marked = spawnSync(process.execPath, [marker, '--operation-kind', 'create', '--expected-output-count', '1', '--output-format', 'pdf'], { cwd: path.dirname(marker), encoding: 'utf8', windowsHide: true })
  fs.writeFileSync(path.join(LOG_DIR, '07-pdf-operation-marker.log'), `${marked.stdout || ''}${marked.stderr || ''}`, 'utf8')
  if (marked.status !== 0) {
    console.error('[exp6][pipeline] PDF产物登记失败')
    process.exit(marked.status || 1)
  }
} else {
  console.warn('[exp6][pipeline] 未找到PDF产物登记工具，继续生成HTML并由报告脚本报告PDF状态')
}

console.log('[exp6][pipeline] 生成实验6报告与PDF')
const report = runNode(['scripts/exp6-report.js'])
fs.writeFileSync(path.join(LOG_DIR, '08-report-build.log'), `# 08-报告生成\n\n${report.stdout || ''}${report.stderr || ''}`, 'utf8')
console.log(report.stdout || '', report.stderr || '')
if (report.status !== 0) process.exit(report.status || 1)
console.log('[exp6][pipeline] 完成：实验6成果已输出到', OUT)
