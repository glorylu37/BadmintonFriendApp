'use strict'

// 实验6工具层：只允许访问脱敏样例记录和Harness指定的证据目录。
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const ROOT = path.resolve(__dirname, '..')
const DATA_FILE = path.join(__dirname, 'data', 'training-records.json')
const METRICS = [
  { key: 'timing', label: '击球时机' },
  { key: 'chain', label: '发力链' },
  { key: 'recovery', label: '回位恢复' }
]

const TOOL_DEFINITIONS = [
  {
    name: 'read_training_records',
    description: '读取允许账号的脱敏训练评估记录，不修改数据。',
    inputSchema: {
      type: 'object',
      required: ['accountId'],
      properties: {
        accountId: { type: 'string', enum: ['demo-user'] },
        limit: { type: 'integer', minimum: 1, maximum: 30 },
        from: { type: 'string', format: 'date' },
        to: { type: 'string', format: 'date' }
      },
      additionalProperties: false
    },
    readOnly: true,
    requiresConfirmation: false,
    timeoutMs: 2000
  },
  {
    name: 'calculate_training_summary',
    description: '根据已读取记录计算平均分、首末变化、最弱指标和证据编号。',
    inputSchema: {
      type: 'object',
      required: ['recordIds'],
      properties: {
        recordIds: { type: 'array', minItems: 1, maxItems: 30, items: { type: 'string' } }
      },
      additionalProperties: false
    },
    readOnly: true,
    requiresConfirmation: false,
    timeoutMs: 2000
  },
  {
    name: 'save_training_summary',
    description: '将当前已校验的统计摘要保存为实验JSON证据，需要人工确认。',
    inputSchema: {
      type: 'object',
      required: ['summaryId', 'format'],
      properties: {
        summaryId: { type: 'string', pattern: '^[a-f0-9]{12}$' },
        format: { type: 'string', enum: ['json'] }
      },
      additionalProperties: false
    },
    readOnly: false,
    requiresConfirmation: true,
    timeoutMs: 2000
  }
]

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value))
}

function error(code, message, extra = {}) {
  return { ok: false, code, message, ...extra }
}

function isObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
}

function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function validateReadArgs(args) {
  if (!isObject(args)) return error('tool-invalid-arguments', '参数必须是对象。')
  const allowed = new Set(['accountId', 'limit', 'from', 'to'])
  const unknown = Object.keys(args).filter(key => !allowed.has(key))
  if (unknown.length) return error('tool-invalid-arguments', `不允许的字段：${unknown.join(',')}`)
  if (args.accountId !== 'demo-user') return error('tool-access-denied', '只允许读取脱敏演示账号 demo-user。')
  if (args.limit !== undefined && (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > 30)) return error('tool-invalid-arguments', 'limit 必须是1到30之间的整数。')
  if (args.from !== undefined && !isDate(args.from)) return error('tool-invalid-arguments', 'from 必须是 YYYY-MM-DD 日期。')
  if (args.to !== undefined && !isDate(args.to)) return error('tool-invalid-arguments', 'to 必须是 YYYY-MM-DD 日期。')
  if (args.from && args.to && args.from > args.to) return error('tool-invalid-arguments', 'from 不能晚于 to。')
  return { ok: true, value: { accountId: 'demo-user', limit: args.limit || 30, from: args.from || '', to: args.to || '' } }
}

function validateCalculateArgs(args, records) {
  if (!isObject(args) || !Array.isArray(args.recordIds)) return error('tool-invalid-arguments', 'recordIds 必须是数组。')
  if (Object.keys(args).some(key => key !== 'recordIds')) return error('tool-invalid-arguments', '统计工具不接受额外字段。')
  if (args.recordIds.length < 1 || args.recordIds.length > 30 || args.recordIds.some(id => typeof id !== 'string' || !id)) return error('tool-invalid-arguments', 'recordIds 必须包含1到30个非空字符串。')
  if (new Set(args.recordIds).size !== args.recordIds.length) return error('tool-invalid-arguments', 'recordIds 不能重复。')
  const known = new Set((records || []).map(record => record.id))
  const missing = args.recordIds.filter(id => !known.has(id))
  if (missing.length) return error('tool-invalid-arguments', `recordIds 未包含在最近一次读取结果中：${missing.join(',')}`)
  return { ok: true, value: { recordIds: args.recordIds.slice() } }
}

function validateSaveArgs(args) {
  if (!isObject(args) || typeof args.summaryId !== 'string' || typeof args.format !== 'string') return error('tool-invalid-arguments', 'summaryId 和 format 为必填字段。')
  if (Object.keys(args).some(key => !['summaryId', 'format'].includes(key))) return error('tool-invalid-arguments', '保存工具不接受额外字段。')
  if (!/^[a-f0-9]{12}$/.test(args.summaryId) || args.format !== 'json') return error('tool-invalid-arguments', 'summaryId 或 format 不符合允许范围。')
  return { ok: true, value: { summaryId: args.summaryId, format: 'json' } }
}

function readRecords(args, context = {}) {
  if (context.failTool === 'read_training_records') throw new Error('simulated-tool-exception')
  const checked = validateReadArgs(args)
  if (!checked.ok) return checked
  const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'))
  const filtered = raw
    .filter(record => record.accountId === checked.value.accountId)
    .filter(record => !checked.value.from || record.date >= checked.value.from)
    .filter(record => !checked.value.to || record.date <= checked.value.to)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-checked.value.limit)
    .map(record => ({
      id: record.id,
      date: record.date,
      source: record.source,
      confidence: record.confidence,
      scores: clone(record.scores)
    }))
  if (!filtered.length) return error('tool-no-data', '没有符合条件的脱敏训练记录。')
  return { ok: true, count: filtered.length, records: filtered, evidenceIds: filtered.map(record => record.id) }
}

function calculateSummary(args, context = {}) {
  if (context.failTool === 'calculate_training_summary') throw new Error('simulated-tool-exception')
  const checked = validateCalculateArgs(args, context.records)
  if (!checked.ok) return checked
  const records = checked.value.recordIds.map(id => context.records.find(record => record.id === id)).filter(Boolean).sort((a, b) => a.date.localeCompare(b.date))
  const averages = {}
  const change = {}
  for (const metric of METRICS) {
    const values = records.map(record => Number(record.scores[metric.key]))
    averages[metric.key] = Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2))
    change[metric.key] = values.at(-1) - values[0]
  }
  const overallValues = records.map(record => METRICS.reduce((sum, metric) => sum + record.scores[metric.key], 0) / METRICS.length)
  averages.overall = Number((overallValues.reduce((sum, value) => sum + value, 0) / overallValues.length).toFixed(2))
  change.overall = Number((overallValues.at(-1) - overallValues[0]).toFixed(2))
  const weakest = METRICS.reduce((best, metric) => averages[metric.key] < averages[best.key] ? metric : best, METRICS[0])
  const digest = JSON.stringify({ ids: records.map(record => record.id), averages, change })
  const summaryId = crypto.createHash('sha256').update(digest).digest('hex').slice(0, 12)
  const confidence = records.map(record => record.confidence)
  const summary = {
    summaryId,
    recordCount: records.length,
    dateRange: { from: records[0].date, to: records.at(-1).date },
    averages,
    change,
    weakestMetric: { key: weakest.key, label: weakest.label, average: averages[weakest.key] },
    confidenceRange: { min: Math.min(...confidence), max: Math.max(...confidence) },
    evidenceIds: records.map(record => record.id),
    recommendation: `优先练习${weakest.label}，用低强度回中和分解动作训练，下一次复测继续比较该指标。`
  }
  return { ok: true, summary }
}

function safeOutputPath(outputDir, taskId, summaryId) {
  const base = path.resolve(outputDir)
  const target = path.resolve(base, `${taskId}-${summaryId}.json`)
  const relative = path.relative(base, target)
  if (relative.startsWith('..') || path.isAbsolute(relative)) return null
  return target
}

async function saveSummary(args, context = {}) {
  if (context.failTool === 'save_training_summary') throw new Error('simulated-tool-exception')
  const checked = validateSaveArgs(args)
  if (!checked.ok) return checked
  const summary = context.summary
  if (!summary || summary.summaryId !== checked.value.summaryId) return error('tool-state-not-ready', '当前任务没有对应的已校验统计摘要。')
  if (typeof context.confirm !== 'function') return error('confirmation-required', '该操作需要人工确认后才能保存。')
  if (context.signal && context.signal.aborted) return error('tool-cancelled', '任务已停止，未保存。')
  const operation = {
    name: 'save_training_summary',
    summaryId: summary.summaryId,
    impact: '将在实验6成果/运行证据目录新增一份统计摘要JSON，不修改羽友业务数据。'
  }
  if (context.onConfirmation) context.onConfirmation({ kind: 'confirmation-request', ...operation })
  let timer
  let cancel
  let decision
  try {
    decision = await Promise.race([
      Promise.resolve().then(() => context.confirm(operation)).then(value => value === true ? 'approved' : 'declined'),
      new Promise(resolve => { timer = setTimeout(() => resolve('timeout'), context.confirmationTimeoutMs || 30000) }),
      new Promise(resolve => {
        cancel = () => resolve('cancelled')
        if (context.signal) context.signal.addEventListener('abort', cancel, { once: true })
      })
    ])
  } finally {
    clearTimeout(timer)
    if (context.signal) context.signal.removeEventListener('abort', cancel)
  }
  if (context.signal && context.signal.aborted) decision = 'cancelled'
  if (context.onConfirmation) context.onConfirmation({ kind: 'confirmation-decision', name: operation.name, decision })
  if (decision === 'timeout') return error('confirmation-timeout', '确认等待超时，未执行写入；迟到的同意无效。')
  if (decision === 'cancelled') return error('tool-cancelled', '任务已停止，未执行写入。')
  if (decision !== 'approved') return error('confirmation-declined', '用户未同意保存统计摘要，未执行写入。')
  const outputDir = context.outputDir || path.join(ROOT, '..', '实验6成果', '运行证据')
  const taskId = String(context.taskId || 'exp6-task').replace(/[^A-Za-z0-9_-]/g, '_')
  fs.mkdirSync(outputDir, { recursive: true })
  const target = safeOutputPath(outputDir, taskId, summary.summaryId)
  if (!target) return error('tool-access-denied', '输出路径不在允许目录内。')
  const payload = { taskId, savedAt: new Date().toISOString(), summary: clone(summary) }
  if (fs.existsSync(target)) {
    const existing = JSON.parse(fs.readFileSync(target, 'utf8'))
    if (existing && existing.summary && existing.summary.summaryId === summary.summaryId) return error('duplicate-save', '相同任务和摘要已经保存，未重复写入。', { path: target })
  }
  fs.writeFileSync(target, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  return { ok: true, summaryId: summary.summaryId, path: target, bytes: fs.statSync(target).size }
}

const HANDLERS = {
  read_training_records: readRecords,
  calculate_training_summary: calculateSummary,
  save_training_summary: saveSummary
}

async function executeTool(name, args, context = {}) {
  const definition = TOOL_DEFINITIONS.find(item => item.name === name)
  if (!definition || !HANDLERS[name]) return error('tool-not-allowed', `工具不在允许列表中：${String(name || '')}`)
  try {
    return await HANDLERS[name](args, context)
  } catch (cause) {
    return error('tool-exception', '工具执行异常，已停止本次工具调用。', { detail: String(cause && cause.message || 'unknown') })
  }
}

module.exports = {
  TOOL_DEFINITIONS,
  METRICS,
  DATA_FILE,
  validateReadArgs,
  validateCalculateArgs,
  validateSaveArgs,
  readRecords,
  calculateSummary,
  saveSummary,
  executeTool,
  safeOutputPath
}
