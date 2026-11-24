'use strict'

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const config = require('../rag/config')
const { TOOL_DEFINITIONS, executeTool } = require('./tools')
const { buildPrompt, callAgentModel } = require('./model')

const DEFAULTS = Object.freeze({ maxSteps: 6, modelTimeoutMs: 45000, toolTimeoutMs: 2000, confirmationTimeoutMs: 30000, maxRuntimeMs: 60000, maxRetries: 1 })

function clone(value) { return value == null ? value : JSON.parse(JSON.stringify(value)) }
function now() { return Date.now() }
function taskId() { return `exp6-${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${crypto.randomBytes(3).toString('hex')}` }
function elapsed(start, clock) { return Math.max(0, clock() - start) }

function sanitize(value, depth = 0) {
  if (depth > 8) return '[truncated]'
  if (typeof value === 'string') {
    if (/\bsk-[A-Za-z0-9_-]{12,}|\bBearer\s+\S+/i.test(value)) return '[redacted]'
    if (path.isAbsolute(value) || /^[A-Za-z]:[\\/]/.test(value)) return '[local-path]'
    return value.length > 500 ? `${value.slice(0, 500)}…` : value
  }
  if (Array.isArray(value)) return value.slice(0, 30).map(item => sanitize(item, depth + 1))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).slice(0, 50).map(([key, item]) => [key, /key|token|secret|authorization|password/i.test(key) && !(key === 'key' && ['timing', 'chain', 'recovery'].includes(item)) ? '[redacted]' : sanitize(item, depth + 1)]))
  return value
}

function withTimeout(promise, timeoutMs, code, onTimeout = () => {}) {
  let timer
  const timeout = new Promise(resolve => { timer = setTimeout(() => { onTimeout(); resolve({ timeout: true, code }) }, Math.max(1, timeoutMs)) })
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
  if (!summary.averages || !Number.isFinite(summary.averages.overall)) return { ok: false, reason: 'average-missing' }
  if (!summary.change || !Number.isFinite(summary.change.overall)) return { ok: false, reason: 'change-missing' }
  if (!summary.weakestMetric || typeof summary.weakestMetric.key !== 'string') return { ok: false, reason: 'weakestMetric-missing' }
  const known = new Set(state.records.map(record => record.id))
  const evidence = Array.isArray(message.evidenceIds) ? message.evidenceIds : []
  if (!evidence.length || evidence.some(id => !known.has(id))) return { ok: false, reason: 'evidence-invalid' }
  if (!state.summary) return { ok: false, reason: 'program-summary-missing' }
  if (summary.summaryId && summary.summaryId !== state.summary.summaryId) return { ok: false, reason: 'summary-id-mismatch' }
  const expected = state.summary
  if (summary.recordCount !== expected.recordCount) return { ok: false, reason: 'recordCount-mismatch' }
  for (const group of ['averages', 'change']) {
    if (['timing', 'chain', 'recovery', 'overall'].some(key => !Number.isFinite(summary[group][key]) || summary[group][key] !== expected[group][key])) return { ok: false, reason: `${group}-mismatch` }
  }
  if (summary.weakestMetric.key !== expected.weakestMetric.key || summary.weakestMetric.average !== expected.weakestMetric.average || summary.weakestMetric.label !== expected.weakestMetric.label) return { ok: false, reason: 'weakestMetric-mismatch' }
  const sameEvidence = ids => Array.isArray(ids) && ids.length === expected.evidenceIds.length && new Set(ids).size === ids.length && ids.every(id => expected.evidenceIds.includes(id))
  if (!sameEvidence(evidence) || !sameEvidence(summary.evidenceIds)) return { ok: false, reason: 'evidence-mismatch' }
  if (typeof message.answer !== 'string' || !message.answer.trim()) return { ok: false, reason: 'answer-missing' }
  return { ok: true }
}

async function runAgent(options = {}) {
  const limits = { ...DEFAULTS, ...(options.limits || {}) }
  const clock = options.clock || now
  const started = clock()
  const id = options.taskId || taskId()
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw new Error('invalid-task-id')
  const outputDir = options.outputDir || path.join(config.root, '..', '实验6成果', '运行证据')
  const logPath = options.logPath || path.join(outputDir, `${id}.jsonl`)
  const state = { records: [], summary: null, saved: false }
  const history = []
  const events = []
  const definitions = options.definitions || TOOL_DEFINITIONS
  const modelCall = options.modelCall || ((args) => callAgentModel(args))
  const toolExecute = options.executeTool || executeTool
  let retries = 0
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
  const remainingMs = () => Math.max(0, limits.maxRuntimeMs - elapsed(started, clock))

  writeLog({ kind: 'run-started', goal: options.goal || '分析最近训练记录并生成带证据的训练建议', limits })
  for (let step = 1; step <= limits.maxSteps; step += 1) {
    const stopped = stopReason()
    if (stopped) return finish('stopped', stopped)
    const prompt = buildPrompt({ goal: options.goal || '分析最近训练记录并生成带证据的训练建议', history, definitions, state: publicState(state) })
    writeLog({ kind: 'model-request', step, prompt: { systemChars: prompt.system.length, userChars: prompt.user.length } })
    let response
    while (true) {
      const stoppedBeforeModel = stopReason()
      if (stoppedBeforeModel) return finish('stopped', stoppedBeforeModel)
      const prompt = buildPrompt({ goal: options.goal || '分析最近训练记录并生成带证据的训练建议', history, definitions, state: publicState(state) })
      const deadlineLimited = remainingMs() <= limits.modelTimeoutMs
      const modelResult = await withTimeout(Promise.resolve().then(() => modelCall({ prompt, history: clone(history), definitions, state: clone(publicState(state)), settings: options.settings || config.llm, transport: options.transport })).catch(() => ({ ok: false, code: 'model-exception', message: '模型适配器异常，已停止当前任务。' })), Math.min(limits.modelTimeoutMs, remainingMs()), 'model-timeout')
      if (modelResult.timeout) {
        writeLog({ kind: 'model-error', step, code: 'ai-timeout', message: '已停止等待；底层HTTPS请求可能仍在运行，无法撤销服务端推理。' })
        return deadlineLimited ? finish('stopped', 'time-limit') : finish('failed', 'model-timeout', { errorCode: 'ai-timeout' })
      }
      const stoppedAfterModel = stopReason()
      if (stoppedAfterModel) return finish('stopped', stoppedAfterModel)
      response = modelResult.value || { ok: false, code: 'ai-invalid-response' }
      if (!response.ok && response.code === 'ai-invalid-response' && retries < limits.maxRetries) {
        retries += 1
        writeLog({ kind: 'model-retry', step, code: response.code, retries })
        history.push({ role: 'tool', content: JSON.stringify({ ok: false, code: response.code, message: '上次输出结构不符合约定。请按system中的tool_call或final格式重新输出一个JSON对象。' }) })
        continue
      }
      break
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
    const controller = new AbortController()
    const toolContext = { records: state.records, summary: state.summary, outputDir, taskId: id, confirm, signal: controller.signal, confirmationTimeoutMs: limits.confirmationTimeoutMs, onConfirmation: event => writeLog({ ...event, step }) }
    const toolBudget = Math.min(limits.toolTimeoutMs, definition.timeoutMs || limits.toolTimeoutMs) + (definition.requiresConfirmation ? limits.confirmationTimeoutMs : 0)
    const deadlineLimited = remainingMs() <= toolBudget
    const toolResult = await withTimeout(Promise.resolve().then(() => toolExecute(definition.name, response.message.arguments, toolContext)).catch(() => ({ ok: false, code: 'tool-exception', message: '工具执行异常。' })), Math.min(toolBudget, remainingMs()), 'tool-timeout', () => controller.abort())
    if (toolResult.timeout) {
      writeLog({ kind: 'tool-error', step, tool: definition.name, code: 'tool-timeout', message: '已停止等待；若底层工具不支持取消，后台操作状态需另行核对。' })
      history.push({ role: 'tool', content: JSON.stringify({ ok: false, code: 'tool-timeout', message: '工具超时，不能直接重试可能修改数据的操作。' }) })
      if (deadlineLimited) return finish('stopped', 'time-limit')
      if (!definition.readOnly) return finish('failed', 'tool-timeout', { errorCode: 'tool-timeout' })
      continue
    }
    const result = toolResult.value
    writeLog({ kind: result.ok ? 'tool-result' : 'tool-error', step, tool: definition.name, result })
    if (result.ok && definition.name === 'read_training_records') { state.records = result.records; state.summary = null; state.saved = false }
    if (result.ok && definition.name === 'calculate_training_summary') { state.summary = result.summary; state.saved = false }
    if (result.ok && definition.name === 'save_training_summary') state.saved = true
    history.push({ role: 'tool', content: JSON.stringify(sanitize(result)) })
    const stoppedAfterTool = stopReason()
    if (stoppedAfterTool) return finish('stopped', stoppedAfterTool)
  }
  return finish('stopped', 'step-limit')
}

module.exports = { DEFAULTS, runAgent, validateFinal, sanitize }
