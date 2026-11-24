'use strict'

// 实验6模型适配层：复用实验5的HTTPS白名单、模型发现和错误码，不执行模型返回的任意函数。
const config = require('../rag/config')
const {
  requestJson, completionEndpoint, modelsEndpoint, isAutoModel, chooseModel,
  safeAiFailureCode, failureMessage, fromPayload, extractJson
} = require('../rag/llm')

function requestBody(prompt, model, settings) {
  if (settings.mode === 'chat') {
    return {
      model,
      temperature: 0.1,
      max_tokens: 900,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }]
    }
  }
  return {
    model,
    instructions: prompt.system,
    input: prompt.user,
    max_output_tokens: 900,
    text: { format: { type: 'json_object' } }
  }
}

function toolPrompt(definitions) {
  return definitions.map(item => JSON.stringify({
    name: item.name,
    description: item.description,
    inputSchema: item.inputSchema,
    requiresConfirmation: item.requiresConfirmation
  })).join('\n')
}

function buildPrompt({ goal, history, definitions, state }) {
  const system = [
    '你是羽友实验6的单Agent。只能使用下面列出的工具，不能调用shell、文件系统或任意函数。',
    '每次只能输出一个合法JSON对象，不要Markdown代码块，不要额外解释。',
    '工具请求格式必须是 {"type":"tool_call","name":"read_training_records","arguments":{"accountId":"demo-user","limit":4}}。不要省略type，也不要使用action、tool或function_call代替。',
    '需要数据时先调用 read_training_records，再调用 calculate_training_summary；统计完成后，如果用户要求保存，再调用 save_training_summary。',
    'save_training_summary 会触发人工确认；如果工具返回 confirmation-declined，必须说明未保存并给出统计结果。',
    '最终回答必须是 {"type":"final","answer":"...","evidenceIds":["R001"],"summary":{...}}，summary 必须包含 recordCount、averages、change、weakestMetric 和 evidenceIds。',
    '只引用工具返回的证据编号，不得编造记录或个人信息。',
    'final.summary必须原样复制当前程序状态summary的统计字段；不能改写数值、最弱指标或删减evidenceIds。',
    '允许工具：', toolPrompt(definitions)
  ].join('\n')
  const historyText = history.map(item => `${item.role}: ${item.content}`).join('\n')
  const user = [
    `任务目标：${goal}`,
    `当前程序状态：${JSON.stringify(state)}`,
    historyText ? `此前上下文：\n${historyText}` : '此前上下文：无',
    '请决定下一步是调用一个允许工具，还是返回最终JSON。'
  ].join('\n\n')
  return { system, user }
}

function validateMessage(message, definitions) {
  const errors = []
  if (!message || typeof message !== 'object' || Array.isArray(message)) return { ok: false, errors: ['not-an-object'] }
  if (message.type === 'tool_call') {
    if (typeof message.name !== 'string' || !definitions.some(item => item.name === message.name)) errors.push('tool-name-not-allowed')
    if (!message.arguments || typeof message.arguments !== 'object' || Array.isArray(message.arguments)) errors.push('arguments-not-object')
  } else if (message.type === 'final') {
    if (typeof message.answer !== 'string' || !message.answer.trim()) errors.push('answer-missing')
    if (!Array.isArray(message.evidenceIds)) errors.push('evidenceIds-missing')
    else if (message.evidenceIds.some(item => typeof item !== 'string')) errors.push('evidenceIds-invalid')
    if (!message.summary || typeof message.summary !== 'object' || Array.isArray(message.summary)) errors.push('summary-missing')
  } else {
    errors.push('type-must-be-tool-call-or-final')
  }
  return { ok: errors.length === 0, errors }
}

async function callAgentModel({ prompt, settings = config.llm, definitions, transport = requestJson }) {
  const started = Date.now()
  const finish = payload => ({ ...payload, durationMs: Date.now() - started })
  if (!settings.apiKey || !settings.baseUrl) return finish({ ok: false, code: 'ai-not-configured', message: failureMessage('ai-not-configured') })
  try {
    const configuredHost = new URL(settings.baseUrl).hostname
    let model = String(settings.model || 'auto').trim()
    if (isAutoModel(model)) {
      const listed = await transport(modelsEndpoint(settings.baseUrl), undefined, settings.apiKey, { allowedHost: configuredHost, method: 'GET', timeoutMs: 10000 })
      model = chooseModel(listed)
      if (!model) return finish({ ok: false, code: 'ai-model-not-found', message: failureMessage('ai-model-not-found') })
    }
    const body = requestBody(prompt, model, settings)
    const payload = await transport(completionEndpoint(settings.baseUrl, settings.mode), body, settings.apiKey, { allowedHost: configuredHost, timeoutMs: settings.timeoutMs })
    const rawText = fromPayload(payload)
    const message = extractJson(rawText)
    const checked = validateMessage(message, definitions)
    if (!checked.ok) return finish({ ok: false, code: 'ai-invalid-response', message: `Agent返回结构不符合约定（${checked.errors.join(';')}）`, rawText, model })
    return finish({ ok: true, message, rawText, model, request: body, usage: payload && payload.usage || null })
  } catch (cause) {
    const code = safeAiFailureCode(cause)
    return finish({ ok: false, code, message: failureMessage(code) })
  }
}

module.exports = { requestBody, buildPrompt, validateMessage, callAgentModel }
