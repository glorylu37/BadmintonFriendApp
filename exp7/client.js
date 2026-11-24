'use strict'
const https = require('node:https')
const { extractJson, fromPayload, completionEndpoint, safeAiFailureCode, failureMessage } = require('../rag/llm')
const config = require('./config')
function transport(url, body, settings) {
  const target = new URL(url)
  if (target.protocol !== 'https:' || !settings.allowedHosts.includes(target.hostname.toLowerCase()) ||
      (target.port && target.port !== '443') || target.username || target.password) return Promise.reject(new Error('invalid-ai-endpoint'))
  return new Promise((resolve, reject) => {
    let timer
    const req = https.request(target, { method: 'POST', headers: { Authorization: 'Bearer ' + settings.apiKey, 'Content-Type': 'application/json' } }, res => {
      let raw = ''
      res.setEncoding('utf8')
      res.on('data', chunk => { raw += chunk; if (Buffer.byteLength(raw) > 524288) req.destroy(new Error('ai-response-too-large')) })
      res.on('error', reject)
      res.on('end', () => {
        clearTimeout(timer)
        if (res.statusCode < 200 || res.statusCode >= 300) return reject(new Error('ai-http-' + res.statusCode))
        try { resolve(JSON.parse(raw)) } catch { reject(new Error('ai-invalid-json')) }
      })
    })
    req.on('error', error => { clearTimeout(timer); reject(error) })
    timer = setTimeout(() => req.destroy(new Error('ai-timeout')), settings.timeoutMs)
    req.end(JSON.stringify(body))
  })
}
async function call(input, version, options = {}) {
  const s = options.settings || config.settings()
  if (!s.apiKey) return { ok: false, code: 'ai-not-configured', message: failureMessage('ai-not-configured'), calls: 0, usage: null }
  const prompt = { system: options.systemPrompt ?? config.prompts[version], user: JSON.stringify(input) }
  if (options.correction) prompt.user += '\n上次输出未通过校验，请修正：' + options.correction
  const body = s.mode === 'chat'
    ? { model: s.model, temperature: s.temperature, max_tokens: s.maxTokens, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }] }
    : { model: s.model, instructions: prompt.system, input: prompt.user, max_output_tokens: s.maxTokens, text: { format: { type: 'json_object' } } }
  const start = Date.now()
  try {
    let target
    try { target = new URL(s.baseUrl) } catch { throw new Error('invalid-ai-endpoint') }
    if (target.hostname === 'api.deepseek.com') body.thinking = { type: s.thinking || 'disabled' }
    const response = await (options.transport || transport)(completionEndpoint(s.baseUrl, s.mode), body, s)
    const rawText = fromPayload(response)
    const data = extractJson(rawText)
    const u = response.usage
    const usage = u ? { inputTokens: u.prompt_tokens ?? u.input_tokens ?? null, outputTokens: u.completion_tokens ?? u.output_tokens ?? null, totalTokens: u.total_tokens ?? null, cachedInputTokens: u.prompt_cache_hit_tokens ?? null } : null
    return { ok: Boolean(data), code: data ? null : 'ai-invalid-response', data, rawText, finishReason: response.choices?.[0]?.finish_reason || null, model: response.model || s.model, requestedModel: s.model, usage, calls: 1, durationMs: Date.now() - start, prompt }
  } catch (error) {
    const code = safeAiFailureCode(error)
    return { ok: false, code, message: failureMessage(code), calls: 1, usage: null, durationMs: Date.now() - start, prompt, model: s.model }
  }
}
module.exports = { call, transport }

