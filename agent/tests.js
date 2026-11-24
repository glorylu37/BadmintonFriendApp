'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { TOOL_DEFINITIONS, readRecords, calculateSummary, executeTool } = require('./tools')
const { runAgent, validateFinal, sanitize } = require('./harness')
const { validateMessage } = require('./model')

function tempDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'exp6-agent-')) }
function sequenceModel(messages) {
  let index = 0
  return async () => ({ ok: true, message: messages[Math.min(index++, messages.length - 1)] })
}
function tool(name, argumentsValue) { return { type: 'tool_call', name, arguments: argumentsValue } }
function final(summary) { return { type: 'final', answer: '统计已完成，优先练习回位恢复。', evidenceIds: summary.evidenceIds, summary } }

test('T01 工具定义至少包含两个只读工具和一个需确认写工具', () => {
  assert.ok(TOOL_DEFINITIONS.length >= 2)
  assert.equal(TOOL_DEFINITIONS.filter(item => item.readOnly).length, 2)
  assert.equal(TOOL_DEFINITIONS.find(item => item.name === 'save_training_summary').requiresConfirmation, true)
})

test('T02 读取工具正确参数成功，越权账号和非法范围被拒绝', () => {
  const good = readRecords({ accountId: 'demo-user', limit: 4 })
  assert.equal(good.ok, true)
  assert.equal(good.count, 4)
  assert.equal(readRecords({ accountId: 'other-user' }).code, 'tool-access-denied')
  assert.equal(readRecords({ accountId: 'demo-user', limit: 31 }).code, 'tool-invalid-arguments')
  assert.equal(readRecords({ accountId: 'demo-user', from: '2026-10-25', to: '2026-10-01' }).code, 'tool-invalid-arguments')
})

test('T03 统计工具计算平均分、变化、最弱指标和证据编号', () => {
  const read = readRecords({ accountId: 'demo-user', limit: 4 })
  const result = calculateSummary({ recordIds: read.evidenceIds }, { records: read.records })
  assert.equal(result.ok, true)
  assert.equal(result.summary.recordCount, 4)
  assert.equal(result.summary.weakestMetric.key, 'recovery')
  assert.equal(result.summary.change.recovery, 11)
  assert.deepEqual(result.summary.evidenceIds, ['R001', 'R002', 'R003', 'R004'])
})

test('T04 未知工具、重复ID和未读取记录均不能执行', async () => {
  assert.equal((await executeTool('run_shell', {})).code, 'tool-not-allowed')
  const read = readRecords({ accountId: 'demo-user', limit: 2 })
  assert.equal((await executeTool('calculate_training_summary', { recordIds: ['R001', 'R001'] }, { records: read.records })).code, 'tool-invalid-arguments')
  assert.equal((await executeTool('calculate_training_summary', { recordIds: ['R999'] }, { records: read.records })).code, 'tool-invalid-arguments')
})

test('T05 正常Harness循环：读取→统计→确认保存→最终结果', async () => {
  const outputDir = tempDir()
  const read = readRecords({ accountId: 'demo-user', limit: 4 })
  const summary = calculateSummary({ recordIds: read.evidenceIds }, { records: read.records }).summary
  const result = await runAgent({
    taskId: 'normal-flow', outputDir, confirm: async () => true,
    modelCall: sequenceModel([
      tool('read_training_records', { accountId: 'demo-user', limit: 4 }),
      tool('calculate_training_summary', { recordIds: read.evidenceIds }),
      tool('save_training_summary', { summaryId: summary.summaryId, format: 'json' }),
      final(summary)
    ])
  })
  assert.equal(result.status, 'completed')
  assert.equal(result.state.saved, true)
  assert.equal(fs.existsSync(path.join(outputDir, `normal-flow-${summary.summaryId}.json`)), true)
})

test('T06 人工拒绝确认时不写入文件，Agent仍能给出未保存结果', async () => {
  const outputDir = tempDir()
  const read = readRecords({ accountId: 'demo-user', limit: 4 })
  const summary = calculateSummary({ recordIds: read.evidenceIds }, { records: read.records }).summary
  const result = await runAgent({
    taskId: 'reject-flow', outputDir, confirm: async () => false,
    modelCall: sequenceModel([
      tool('read_training_records', { accountId: 'demo-user', limit: 4 }),
      tool('calculate_training_summary', { recordIds: read.evidenceIds }),
      tool('save_training_summary', { summaryId: summary.summaryId, format: 'json' }),
      final(summary)
    ])
  })
  assert.equal(result.status, 'completed')
  assert.equal(result.state.saved, false)
  assert.equal(fs.readdirSync(outputDir).length, 1) // JSONL运行日志
  assert.ok(result.events === undefined)
})

test('T07 工具异常会记录错误并反馈给模型，随后可恢复完成', async () => {
  const outputDir = tempDir()
  const read = readRecords({ accountId: 'demo-user', limit: 4 })
  const summary = calculateSummary({ recordIds: read.evidenceIds }, { records: read.records }).summary
  let calls = 0
  let failedOnce = false
  const result = await runAgent({
    taskId: 'exception-flow', outputDir, confirm: async () => false,
    executeTool: async (name, args, context) => {
      if (!failedOnce) {
        failedOnce = true
        return executeTool(name, args, { ...context, failTool: name })
      }
      return executeTool(name, args, context)
    },
    modelCall: async ({ history }) => {
      calls += 1
      if (calls === 1) return { ok: true, message: tool('read_training_records', { accountId: 'demo-user', limit: 4 }) }
      if (calls === 2) {
        assert.equal(JSON.parse(history.at(-1).content).code, 'tool-exception')
        return { ok: true, message: tool('read_training_records', { accountId: 'demo-user', limit: 4 }) }
      }
      if (calls === 3) return { ok: true, message: tool('calculate_training_summary', { recordIds: read.evidenceIds }) }
      return { ok: true, message: final(summary) }
    }
  })
  assert.equal(result.status, 'completed')
  assert.ok(fs.readFileSync(path.join(outputDir, 'exception-flow.jsonl'), 'utf8').includes('tool-exception'))
})

test('T08 达到步数上限和总运行时限会由Harness停止', async () => {
  const stepResult = await runAgent({
    taskId: 'step-limit', outputDir: tempDir(), limits: { maxSteps: 2 },
    modelCall: sequenceModel([tool('read_training_records', { accountId: 'demo-user', limit: 1 })])
  })
  assert.equal(stepResult.status, 'stopped')
  assert.equal(stepResult.reason, 'step-limit')
  const timeoutResult = await runAgent({
    taskId: 'time-limit', outputDir: tempDir(), limits: { maxRuntimeMs: 5, modelTimeoutMs: 100 },
    modelCall: async () => new Promise(resolve => setTimeout(() => resolve({ ok: true, message: tool('read_training_records', { accountId: 'demo-user', limit: 1 }) }), 25))
  })
  assert.equal(timeoutResult.status, 'stopped')
  assert.equal(timeoutResult.reason, 'time-limit')
})

test('T09 最终结果缺少统计字段会被拒绝', async () => {
  const result = await runAgent({
    taskId: 'invalid-final', outputDir: tempDir(), limits: { maxSteps: 1 },
    modelCall: sequenceModel([{ type: 'final', answer: '完成', evidenceIds: [], summary: {} }])
  })
  assert.equal(result.status, 'failed')
  assert.equal(result.reason, 'result-invalid')
})

test('T10 模型消息协议拒绝任意函数名和非对象参数', () => {
  assert.equal(validateMessage({ type: 'tool_call', name: 'run_shell', arguments: {} }, TOOL_DEFINITIONS).ok, false)
  assert.equal(validateMessage({ type: 'tool_call', name: 'read_training_records', arguments: [] }, TOOL_DEFINITIONS).ok, false)
  assert.equal(validateMessage({ type: 'final', answer: 'x', evidenceIds: [], summary: {} }, TOOL_DEFINITIONS).ok, true)
})

function sample() {
  const read = readRecords({ accountId: 'demo-user', limit: 4 })
  return { read, summary: calculateSummary({ recordIds: read.evidenceIds }, { records: read.records }).summary }
}
function pause(ms) { return new Promise(resolve => setTimeout(resolve, ms)) }

test('T11 最终统计值和完整证据必须与程序计算一致', () => {
  const { read, summary } = sample()
  const state = { records: read.records, summary }
  assert.equal(validateFinal(final(summary), state).ok, true)
  for (const change of [
    value => { value.summary.recordCount = 99 },
    value => { value.summary.averages.overall = 999 },
    value => { value.summary.averages.timing = null },
    value => { value.summary.change.chain = '14' },
    value => { value.summary.weakestMetric.key = 'timing' },
    value => { value.evidenceIds = ['R001'] },
    value => { value.summary.evidenceIds = ['R001', 'R001'] }
  ]) {
    const message = JSON.parse(JSON.stringify(final(summary)))
    change(message)
    assert.equal(validateFinal(message, state).ok, false, JSON.stringify(message))
  }
})

test('T12 三个工具均拒绝额外字段和不存在的日期', async () => {
  const { read, summary } = sample()
  assert.equal(readRecords({ accountId: 'demo-user', from: '2026-02-30' }).code, 'tool-invalid-arguments')
  assert.equal((await executeTool('calculate_training_summary', { recordIds: read.evidenceIds, command: 'ignored' }, { records: read.records })).code, 'tool-invalid-arguments')
  assert.equal((await executeTool('save_training_summary', { summaryId: summary.summaryId, format: 'json', path: '../x' }, { summary, confirm: async () => true, outputDir: tempDir() })).code, 'tool-invalid-arguments')
})

test('T13 确认等待超时后迟到的同意不得写文件', async () => {
  const { read, summary } = sample()
  const outputDir = tempDir()
  const result = await runAgent({
    taskId: 'late-confirm', outputDir, writeLog: false, includeEvents: true,
    limits: { confirmationTimeoutMs: 5, toolTimeoutMs: 10 }, confirm: async () => { await pause(60); return true },
    modelCall: sequenceModel([
      tool('read_training_records', { accountId: 'demo-user' }),
      tool('calculate_training_summary', { recordIds: read.evidenceIds }),
      tool('save_training_summary', { summaryId: summary.summaryId, format: 'json' }), final(summary)
    ])
  })
  await pause(80)
  assert.equal(result.state.saved, false)
  assert.equal(fs.readdirSync(outputDir).length, 0)
  assert.ok(JSON.stringify(result.events).includes('confirmation-timeout'))
})

test('T14 总运行期限覆盖尚未返回的模型请求', async () => {
  const started = Date.now()
  const result = await runAgent({
    outputDir: tempDir(), writeLog: false, limits: { maxRuntimeMs: 20, modelTimeoutMs: 200 },
    modelCall: async () => new Promise(() => {})
  })
  assert.equal(result.reason, 'time-limit')
  assert.ok(Date.now() - started < 150)
})

test('T15 后续轮次的协议错误可修正且不超过全局重试上限', async () => {
  const { read, summary } = sample()
  let calls = 0
  const result = await runAgent({
    outputDir: tempDir(), writeLog: false, includeEvents: true,
    modelCall: async ({ prompt }) => {
      calls += 1
      if (calls === 1) return { ok: true, message: tool('read_training_records', { accountId: 'demo-user' }) }
      if (calls === 2) return { ok: false, code: 'ai-invalid-response', message: '格式错误' }
      if (calls === 3) {
        assert.ok(prompt.user.includes('ai-invalid-response'))
        return { ok: true, message: tool('calculate_training_summary', { recordIds: read.evidenceIds }) }
      }
      return { ok: true, message: final(summary) }
    }
  })
  assert.equal(result.status, 'completed')
  assert.equal(result.steps, 3)
  assert.equal(result.events.filter(event => event.kind === 'model-retry').length, 1)
  let failures = 0
  const failed = await runAgent({ outputDir: tempDir(), writeLog: false, modelCall: async () => { failures++; return { ok: false, code: 'ai-invalid-response' } } })
  assert.equal(failures, 2)
  assert.equal(failed.status, 'failed')
})

test('T16 日志保留统计和指标key但遮挡凭据及绝对路径', () => {
  const { summary } = sample()
  const safe = sanitize({ result: { summary }, apiKey: 'private-value', path: 'C:\\private\\data.json', authorization: 'Bearer private-value' })
  assert.equal(safe.result.summary.averages.overall, 71.08)
  assert.equal(safe.result.summary.weakestMetric.key, 'recovery')
  assert.equal(safe.apiKey, '[redacted]')
  assert.equal(safe.authorization, '[redacted]')
  assert.equal(safe.path, '[local-path]')
})

test('T17 重新读取记录后旧统计失效且最终答案不可直接通过', async () => {
  const { read, summary } = sample()
  const result = await runAgent({
    outputDir: tempDir(), writeLog: false, limits: { maxSteps: 4 },
    modelCall: sequenceModel([
      tool('read_training_records', { accountId: 'demo-user' }),
      tool('calculate_training_summary', { recordIds: read.evidenceIds }),
      tool('read_training_records', { accountId: 'demo-user', limit: 1 }), final(summary)
    ])
  })
  assert.equal(result.status, 'failed')
  assert.equal(result.reason, 'result-invalid')
})

test('T18 写工具超时后停止任务且不向模型开放重试', async () => {
  let calls = 0
  const result = await runAgent({
    outputDir: tempDir(), writeLog: false, limits: { toolTimeoutMs: 5, confirmationTimeoutMs: 5 },
    modelCall: sequenceModel([tool('save_training_summary', { summaryId: 'aaaaaaaaaaaa', format: 'json' })]),
    executeTool: async () => { calls++; return new Promise(() => {}) }
  })
  assert.equal(result.reason, 'tool-timeout')
  assert.equal(result.status, 'failed')
  assert.equal(calls, 1)
})

test('T19 模型抛出异常也返回明确失败状态', async () => {
  const result = await runAgent({ outputDir: tempDir(), writeLog: false, modelCall: async () => { throw new Error('simulated') } })
  assert.equal(result.status, 'failed')
  assert.equal(result.errorCode, 'model-exception')
})
