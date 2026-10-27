'use strict'

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const config = require('../rag/config')
const { TOOL_DEFINITIONS, executeTool } = require('./tools')
const { buildPrompt, callAgentModel } = require('./model')

const DEFAULTS = Object.freeze({ maxSteps: 6, modelTimeoutMs: 45000, toolTimeoutMs: 2000, maxRuntimeMs: 60000, maxRetries: 1 })

function clone(value) { return value == null ? value : JSON.parse(JSON.stringify(value)) }
function now() { return Date.now() }
function taskId() { return `exp6-${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${crypto.randomBytes(3).toString('hex')}` }
function elapsed(start, clock) { return Math.max(0, clock() - start) }

function sanitize(value, depth = 0) {
  if (depth > 3) return '[truncated]'
  if (typeof value === 'string') return /key|token|secret|authorization|password/i.test(value) ? '[redacted]' : value.length > 500 ? `${value.slice(0, 500)}…` : value
  if (Array.isArray(value)) return value.slice(0, 30).map(item => sanitize(item, depth + 1))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).slice(0, 50).map(([key, item]) => [key, /key|token|secret|authorization|password/i.test(key) ? '[redacted]' : sanitize(item, depth + 1)]))
  return value
}

function withTimeout(promise, timeoutMs, code) {
  let timer
  const timeout = new Promise(resolve => { timer = setTimeout(() => resolve({ timeout: true, code }), timeoutMs) })
  return Promise.race([Promise.resolve(promise).then(value => ({ timeout: false, value })), timeout]).finally(() => clearTimeout(timer))
}

function publicState(state) {
  return {
    records: state.records.map(record => ({ id: record.id, date: record.date, source: record.source, confidence: record.confidence, scores: record.scores })),
    summary: state.summary ? { summaryId: state.summary.summaryId, recordCount: state.summary.recordCount, averages: state.summary.averages, change: state.summary.change, weakestMetric: state.summary.weakestMetric, evidenceIds: state.summary.evidenceIds } : null,
    saved: state.saved
  }
}

function validateFinal(message, state) {
  const summary = message && message.summary
  if (!summary || !Number.isInteger(summary.recordCount) || summary.recordCount < 1) return { ok: false, reason: 'recordCount-missing' }
  if (!summary.averages || !Number.isFinite(Number(summary.averages.overall))) return { ok: false, reason: 'average-missing' }
  if (!summary.change || !Number.isFinite(Number(summary.change.overall))) return { ok: false, reason: 'change-missing' }
  if (!summary.weakestMetric || typeof summary.weakestMetric.key !== 'string') return { ok: false, reason: 'weakestMetric-missing' }
  const known = new Set(state.records.map(record => record.id))
  const evidence = Array.isArray(message.evidenceIds) ? message.evidenceIds : []
  if (!evidence.length || evidence.some(id => !known.has(id))) return { ok: false, reason: 'evidence-invalid' }
  if (!state.summary) return { ok: false, reason: 'program-summary-missing' }
  if (summary.summaryId && summary.summaryId !== state.summary.summaryId) return { ok: false, reason: 'summary-id-mismatch' }
  return { ok: true }
}

async function runAgent(options = {}) {
  const limits = { ...DEFAULTS, ...(options.limits || {}) }
  const clock = options.clock || now
  const started = clock()
  const id = options.taskId || taskId()
  const outputDir = options.outputDir || path.join(config.root, '..', '实验6成果', '运行证据')
  const logPath = options.logPath || path.join(outputDir, `${id}.jsonl`)
  const state = { records: [], summary: null, saved: false }
  const history = []
  const events = []
  const definitions = options.definitions || TOOL_DEFINITIONS
  const modelCall = options.modelCall || ((args) => callAgentModel(args))
  const shouldStop = options.shouldStop || (() => false)
  const confirm = options.confirm
  const writeLog = event => {
    const safe = { taskId: id, at: new Date().toISOString(), elapsedMs: elapsed(started, clock), ...sanitize(event) }
    events.push(safe)
    if (options.writeLog !== false) {
      fs.mkdirSync(path.dirname(logPath), { recursive: true })
      fs.appendFileSync(logPath, `${JSON.stringify(safe)}\n`, 'utf8')
    }
  }
  const finish = (status, reason, extra = {}) => {
    const result = { taskId: id, status, reason, steps: events.filter(event => event.kind === 'model-request').length, durationMs: elapsed(started, clock), state: publicState(state), events: options.includeEvents ? events : undefined, ...extra }
    writeLog({ kind: 'run-finished', status, reason, steps: result.steps })
    return result
  }

  const stopReason = () => {
    if (shouldStop()) return 'stop-requested'
    if (elapsed(started, clock) >= limits.maxRuntimeMs) return 'time-limit'
    return ''
  }

  writeLog({ kind: 'run-started', goal: options.goal || '分析最近训练记录并生成带证据的训练建议', limits })
  for (let step = 1; step <= limits.maxSteps; step += 1) {
    const stopped = stopReason()
    if (stopped) return finish('stopped', stopped)
    const prompt = buildPrompt({ goal: options.goal || '分析最近训练记录并生成带证据的训练建议', history, definitions, state: publicState(state) })
    writeLog({ kind: 'model-request', step, prompt: { systemChars: prompt.system.length, userChars: prompt.user.length } })
    let modelResult = await withTimeout(modelCall({ prompt, history, definitions, state: publicState(state), settings: options.settings || config.llm, transport: options.transport }), limits.modelTimeoutMs, 'model-timeout')
    if (modelResult.timeout) {
      writeLog({ kind: 'model-error', step, code: 'ai-timeout', message: '模型等待超过限定时间；已停止等待，底层请求取消能力取决于transport。' })
      return finish('failed', 'model-timeout', { errorCode: 'ai-timeout' })
    }
    let response = modelResult.value
    if (!response.ok && response.code === 'ai-invalid-response' && step <= limits.maxRetries) {
      writeLog({ kind: 'model-retry', step, code: response.code })
      modelResult = await withTimeout(modelCall({ prompt, history, definitions, state: publicState(state), settings: options.settings || config.llm, transport: options.transport }), limits.modelTimeoutMs, 'model-timeout')
      if (modelResult.timeout) return finish('failed', 'model-timeout', { errorCode: 'ai-timeout' })
      response = modelResult.value
    }
    if (!response.ok) {
      writeLog({ kind: 'model-error', step, code: response.code, message: response.message })
      return finish('failed', 'model-error', { errorCode: response.code, errorMessage: response.message })
    }
    writeLog({ kind: 'model-response', step, type: response.message.type, name: response.message.name || '' })
    history.push({ role: 'assistant', content: JSON.stringify(response.message) })
    if (response.message.type === 'final') {
      const checked = validateFinal(response.message, state)
      if (!checked.ok) {
        writeLog({ kind: 'result-invalid', step, reason: checked.reason })
        history.push({ role: 'tool', content: JSON.stringify({ ok: false, code: 'result-invalid', message: checked.reason }) })
        if (step < limits.maxSteps) continue
        return finish('failed', 'result-invalid', { errorCode: 'result-invalid', answer: response.message.answer })
      }
      return finish('completed', 'final-answer', { answer: response.message.answer, evidenceIds: response.message.evidenceIds, summary: clone(state.summary) })
    }

    const definition = definitions.find(item => item.name === response.message.name)
    if (!definition) {
      writeLog({ kind: 'tool-error', step, tool: response.message.name, code: 'tool-not-allowed' })
      history.push({ role: 'tool', content: JSON.stringify({ ok: false, code: 'tool-not-allowed', message: '工具不在允许列表中。' }) })
      continue
    }
    const stoppedBeforeTool = stopReason()
    if (stoppedBeforeTool) return finish('stopped', stoppedBeforeTool)
    writeLog({ kind: 'tool-request', step, tool: definition.name, args: response.message.arguments, requiresConfirmation: definition.requiresConfirmation })
    const toolContext = { records: state.records, summary: state.summary, outputDir, taskId: id, confirm }
    const toolResult = await withTimeout(executeTool(definition.name, response.message.arguments, toolContext), Math.min(limits.toolTimeoutMs, definition.timeoutMs || limits.toolTimeoutMs), 'tool-timeout')
    if (toolResult.timeout) {
      writeLog({ kind: 'tool-error', step, tool: definition.name, code: 'tool-timeout', message: '已停止等待；若底层工具不支持取消，后台操作状态需另行核对。' })
      history.push({ role: 'tool', content: JSON.stringify({ ok: false, code: 'tool-timeout', message: '工具超时，不能直接重试可能修改数据的操作。' }) })
      continue
    }
    const result = toolResult.value
    writeLog({ kind: result.ok ? 'tool-result' : 'tool-error', step, tool: definition.name, result })
    if (result.ok && definition.name === 'read_training_records') state.records = result.records
    if (result.ok && definition.name === 'calculate_training_summary') state.summary = result.summary
    if (result.ok && definition.name === 'save_training_summary') state.saved = true
    history.push({ role: 'tool', content: JSON.stringify(sanitize(result)) })
  }
  return finish('stopped', 'step-limit')
}

module.exports = { DEFAULTS, runAgent, validateFinal, sanitize }
