'use strict'
// LLM 客户端：本地 Node 直接通过 HTTPS 调用配置的 OpenAI 兼容 API。
// 该路径不经过微信云函数，因此不受云函数部署问题影响（见实验4的 ret=41002 记录）。
// 包含：模型自动发现、结构化输出校验、调用失败与超时处理、明确的失败错误码。
const https = require('node:https')
const config = require('./config')

// 允许的主机：默认只允许 zrocode.cc，可在 .env 用 AI_ALLOWED_HOSTS 显式增加其他 OpenAI 兼容服务。
function isAllowedHost(hostname, configuredHost = '') {
  const host = String(hostname || '').toLowerCase()
  const allowed = new Set([...(config.llm.allowedHosts || []), String(configuredHost || '').toLowerCase()].filter(Boolean))
  return allowed.size > 0 && allowed.has(host)
}

function completionEndpoint(baseUrl, mode = 'responses') {
  const trimmed = String(baseUrl || '').replace(/\/$/, '')
  if (/\/(?:chat\/completions|responses)$/i.test(trimmed)) return trimmed
  return `${trimmed}/${mode === 'chat' ? 'chat/completions' : 'responses'}`
}

function modelsEndpoint(baseUrl) {
  const trimmed = String(baseUrl || '').replace(/\/$/, '')
  if (/\/models$/i.test(trimmed)) return trimmed
  return `${trimmed}/models`
}

function isAutoModel(model) {
  return /^(auto|automatic|discover)$/i.test(String(model || '').trim())
}

function modelIds(payload) {
  if (!payload || typeof payload !== 'object') return []
  const list = Array.isArray(payload.data) ? payload.data : Array.isArray(payload.models) ? payload.models : []
  return list.map(item => typeof item === 'string' ? item : item && (item.id || item.name || item.model))
    .map(item => String(item || '').trim()).filter(Boolean)
}

function chooseModel(payload) {
  const ids = modelIds(payload)
  const textModels = ids.filter(id => !/(embedding|rerank|moderation|whisper|tts|speech|audio|image|dall[-_. ]?e|realtime)/i.test(id))
  return textModels[0] || ids[0] || ''
}

// 只允许 HTTPS、白名单主机、443 端口；超时可配置，默认 45 秒。
function requestJson(url, body, apiKey, options = {}) {
  let target
  try { target = new URL(url) } catch (error) { return Promise.reject(new Error('invalid-ai-endpoint')) }
  if (target.protocol !== 'https:' || !isAllowedHost(target.hostname, options.allowedHost)
    || (target.port && target.port !== '443') || target.username || target.password) {
    return Promise.reject(new Error('invalid-ai-endpoint'))
  }
  const method = String(options.method || 'POST').toUpperCase()
  const headers = { Authorization: `Bearer ${apiKey}` }
  if (method !== 'GET') headers['Content-Type'] = 'application/json'
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : config.llm.timeoutMs
  return new Promise((resolve, reject) => {
    const request = https.request(target, { method, headers, timeout: timeoutMs }, response => {
      let raw = ''
      response.setEncoding('utf8')
      response.on('error', reject)
      response.on('data', chunk => {
        raw += chunk
        if (raw.length > 512 * 1024) { reject(new Error('ai-response-too-large')); request.destroy() }
      })
      response.on('end', () => {
        if (response.statusCode < 200 || response.statusCode >= 300) return reject(new Error(`ai-http-${response.statusCode}`))
        try { resolve(JSON.parse(raw)) } catch (error) { reject(new Error('ai-invalid-json')) }
      })
    })
    request.on('error', error => reject(error && error.code === 'ETIMEDOUT' ? new Error('ai-timeout') : error))
    request.on('timeout', () => request.destroy(new Error('ai-timeout')))
    if (method === 'GET' || typeof body === 'undefined') request.end()
    else request.end(JSON.stringify(body))
  })
}

function safeAiFailureCode(error) {
  const code = String(error && error.message || '')
  if (/^ai-http-(400|401|402|403|404|408|429|5\d\d)$/.test(code)) return code
  if (['invalid-ai-endpoint', 'ai-timeout', 'ai-invalid-json', 'ai-response-too-large'].includes(code)) return code
  return 'ai-network-error'
}

const FAILURE_MESSAGES = {
  'ai-http-400': 'AI 请求参数不被接受，请检查模型名称、请求格式或输出参数。',
  'ai-not-configured': '未配置 AI_API_KEY，请在项目根目录 .env 中填写（不要提交到 Git）。',
  'ai-http-401': 'AI 鉴权失败，API Key 无效或已撤销。',
  'ai-http-402': 'AI 账户余额或 API 额度不足，请在 DeepSeek 控制台充值或更换可用 Key。',
  'ai-http-403': 'AI 请求被拒绝，账号或模型无权限。',
  'ai-http-404': '接口或模型不存在，请检查 Base URL 与模型 ID。',
  'ai-http-408': 'AI 请求超时，请稍后重试。',
  'ai-http-429': '达到额度或频率限制，请稍后重试。',
  'ai-timeout': 'AI 请求超时：接口服务在限定时间内没有返回。',
  'ai-invalid-json': 'AI 返回的不是合法 JSON。',
  'ai-response-too-large': 'AI 返回内容过大。',
  'ai-model-not-found': '模型列表中没有可用的文本模型。',
  'ai-invalid-response': 'AI 返回结构不符合约定。',
  'invalid-ai-endpoint': 'Base URL 不受支持（仅允许 zrocode.cc 的 HTTPS 地址）。',
  'ai-network-error': '网络请求失败，请检查网络与 Base URL。'
}

function failureMessage(code) {
  return FAILURE_MESSAGES[code] || FAILURE_MESSAGES['ai-network-error']
}

function fromPayload(payload) {
  if (typeof payload.output_text === 'string' && payload.output_text) return payload.output_text
  if (Array.isArray(payload.output)) {
    const text = payload.output
      .flatMap(item => Array.isArray(item && item.content) ? item.content : [])
      .map(item => item && (item.text || item.output_text) || '').filter(Boolean).join('')
    if (text) return text
  }
  const message = payload.choices && payload.choices[0] && payload.choices[0].message
  if (!message) return ''
  if (typeof message.content === 'string') return message.content
  if (Array.isArray(message.content)) return message.content.map(item => item && item.text || '').join('')
  return message.reasoning_content || ''
}

// 只保存诊断所需枚举与用量，不保存响应头、请求号或推理文本。
function responseMetadata(payload) {
  const choice = payload && payload.choices && payload.choices[0]
  const usage = payload && payload.usage
  return {
    finishReason: choice && choice.finish_reason || null,
    status: payload && payload.status || null,
    incompleteReason: payload && payload.incomplete_details && payload.incomplete_details.reason || null,
    usage: usage ? {
      inputTokens: usage.input_tokens ?? usage.prompt_tokens ?? null,
      outputTokens: usage.output_tokens ?? usage.completion_tokens ?? null,
      totalTokens: usage.total_tokens ?? null
    } : null
  }
}

// 容错解析：允许模型偶尔包裹 Markdown 代码块或前后有说明文字。
function extractJson(text) {
  const value = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  try { return JSON.parse(value) } catch (error) {}
  const start = value.indexOf('{')
  const end = value.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try { return JSON.parse(value.slice(start, end + 1)) } catch (error) { return null }
  }
  return null
}

// 结构化输出校验：字段齐全、类型正确、citations 必须落在给定来源编号内。
function validateAnswer(data, { sources = [], requireCitations = false } = {}) {
  const errors = []
  if (!data || typeof data !== 'object') return { ok: false, errors: ['not-an-object'] }
  if (typeof data.answer !== 'string' || !data.answer.trim()) errors.push('answer-missing')
  if (typeof data.sufficient !== 'boolean') errors.push('sufficient-not-boolean')
  if (data.missingInfo !== undefined && typeof data.missingInfo !== 'string') errors.push('missingInfo-not-string')
  if (requireCitations) {
    if (!Array.isArray(data.citations)) errors.push('citations-missing')
    else {
      const allowed = new Set(sources.map(item => item.sourceId))
      const bad = data.citations.filter(item => !allowed.has(String(item)))
      if (bad.length) errors.push(`citations-not-in-context:${bad.join(',')}`)
    }
  }
  return { ok: errors.length === 0, errors }
}

// 离线抽取式降级：没有密钥时仍可演示"检索—上下文—回答—出处"链路。
// 只摘取片段开头作为要点，明确标记为非模型输出，避免冒充真实模型回答。
function offlineAnswer({ question, sources }) {
  if (!sources.length) {
    return { answer: '资料不足：知识库中没有检索到与问题相关的片段，无法回答。', citations: [], sufficient: false, missingInfo: '更具体的问题或补充资料来源' }
  }
  const answer = sources
    .map(item => `${item.sourceId}（${item.source} › ${item.heading}）要点：${String(item.content).replace(/\s+/g, ' ').slice(0, 120)}…`)
    .join('\n')
  return { answer: `【本地抽取式降级，非模型输出】\n${answer}`, citations: sources.map(item => item.sourceId), sufficient: true, missingInfo: '' }
}

// 请求体：Responses API 用 instructions+input；Chat Completions 用 messages。
// 两条路径的模型、输出格式和 token 上限保持一致，只有协议形状不同。
function requestBody(prompt, model, settings) {
  const maxTokens = 1200
  if (settings.mode === 'chat') {
    return {
      model,
      temperature: 0.2,
      max_tokens: maxTokens,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }]
    }
  }
  return {
    model,
    instructions: prompt.system,
    input: prompt.user,
    max_output_tokens: maxTokens,
    text: { format: { type: 'json_object' } }
  }
}

// 调用模型：返回 { ok, data, text, usage, model, durationMs } 或 { ok:false, code, message, durationMs }
async function callModel({ prompt, settings = config.llm, transport = requestJson, requireCitations = false, sources = [] }) {
  const started = Date.now()
  const finish = payload => ({ ...payload, durationMs: Date.now() - started })
  if (!settings.apiKey || !settings.baseUrl) {
    return finish({ ok: false, code: 'ai-not-configured', message: failureMessage('ai-not-configured') })
  }
  try {
    const configuredHost = new URL(settings.baseUrl).hostname
    let model = String(settings.model || 'auto').trim()
    if (isAutoModel(model)) {
      const listed = await transport(modelsEndpoint(settings.baseUrl), undefined, settings.apiKey, { allowedHost: configuredHost, method: 'GET', timeoutMs: 10000 })
      model = chooseModel(listed)
      if (!model) return finish({ ok: false, code: 'ai-model-not-found', message: failureMessage('ai-model-not-found'), model: '' })
    }
    const body = requestBody(prompt, model, settings)
    const payload = await transport(completionEndpoint(settings.baseUrl, settings.mode), body, settings.apiKey, { allowedHost: configuredHost })
    const text = fromPayload(payload)
    const data = extractJson(text)
    const check = validateAnswer(data, { sources, requireCitations })
    if (!check.ok) {
      return finish({ ok: false, code: 'ai-invalid-response', message: `${failureMessage('ai-invalid-response')}（${check.errors.join(';')}）`, rawText: text, model, responseMeta: responseMetadata(payload) })
    }
    const usage = payload && payload.usage ? {
      inputTokens: payload.usage.input_tokens ?? payload.usage.prompt_tokens ?? 0,
      outputTokens: payload.usage.output_tokens ?? payload.usage.completion_tokens ?? 0,
      totalTokens: payload.usage.total_tokens ?? 0
    } : null
    return finish({ ok: true, data, text, usage, model, request: body })
  } catch (error) {
    const code = safeAiFailureCode(error)
    return finish({ ok: false, code, message: failureMessage(code) })
  }
}

module.exports = {
  callModel, requestJson, isAllowedHost, completionEndpoint, modelsEndpoint, isAutoModel,
  modelIds, chooseModel, extractJson, validateAnswer, offlineAnswer, safeAiFailureCode,
  failureMessage, fromPayload, responseMetadata, requestBody, FAILURE_MESSAGES
}
