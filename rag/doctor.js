'use strict'
// 模型调用体检：逐步检查 .env、密钥、模型列表和一次真实最小调用。
// 只输出安全状态与错误码，永远不打印密钥本身。用法：node rag/doctor.js
const fs = require('node:fs')
const path = require('node:path')
const config = require('./config')
const { requestJson, modelsEndpoint, completionEndpoint, modelIds, chooseModel, isAutoModel, isAllowedHost, requestBody } = require('./llm')
const { estimateTokens } = require('./text')

const envFile = path.join(config.root, '.env')
const ok = value => (value ? 'OK  ' : 'FAIL')
let failed = false

console.log('=== 实验5 模型调用体检 ===\n')
console.log(`[1] .env 文件：${ok(fs.existsSync(envFile))} ${fs.existsSync(envFile) ? envFile : '未找到，请复制 .env.example 为 .env'}`)
if (!fs.existsSync(envFile)) failed = true

const keyConfigured = Boolean(config.llm.apiKey)
console.log(`[2] AI_API_KEY：${ok(keyConfigured)} ${keyConfigured ? `已配置（长度 ${config.llm.apiKey.length}，值不显示）` : '为空'}`)
if (!keyConfigured) failed = true

console.log(`[3] Base URL：${config.llm.baseUrl}（允许主机 ${config.llm.host}，校验=${isAllowedHost(new URL(config.llm.baseUrl).hostname)}）`)
console.log(`[4] 接口：模型列表 ${modelsEndpoint(config.llm.baseUrl)}；补全 ${completionEndpoint(config.llm.baseUrl, config.llm.mode)}（${config.llm.mode}）`)
console.log(`[5] 超时：${config.llm.timeoutMs} ms；模型配置：${config.llm.model}`)

async function main() {
  if (failed) {
    console.log('\n结论：配置不完整，先补齐上面标 FAIL 的项，再运行 node rag/doctor.js。')
    process.exitCode = 1
    return
  }
  const configuredHost = new URL(config.llm.baseUrl).hostname

  console.log('\n--- 实测 1/3：GET /v1/models ---')
  let model = ''
  try {
    const listed = await requestJson(modelsEndpoint(config.llm.baseUrl), undefined, config.llm.apiKey, { allowedHost: configuredHost, method: 'GET', timeoutMs: 15000 })
    const ids = modelIds(listed)
    console.log(`结果：成功，返回 ${ids.length} 个模型`)
    console.log(`前 15 个：${ids.slice(0, 15).join(', ')}`)
    model = isAutoModel(config.llm.model) ? chooseModel(listed) : config.llm.model
    console.log(`${isAutoModel(config.llm.model) ? '自动选择' : '配置模型'}：${model || '(无可用文本模型)'}`)
  } catch (error) {
    const code = String(error && error.message)
    console.log(`结果：失败 -> ${code}`)
    console.log('说明：401=密钥无效或已撤销；403=无权限；超时=中转站无响应；其他见实验5错误码表。')
    process.exitCode = 1
    return
  }

  if (!model) { process.exitCode = 1; return }

  console.log(`\n--- 实测 2/3：POST ${completionEndpoint(config.llm.baseUrl, config.llm.mode)}（最小调用）---`)
  const body = requestBody({
    system: '你是一个测试助手。只输出 JSON。',
    user: '请只输出：{"answer":"连接成功","sufficient":true,"missingInfo":""}'
  }, model, config.llm)
  const started = Date.now()
  let payload
  try {
    payload = await requestJson(completionEndpoint(config.llm.baseUrl, config.llm.mode), body, config.llm.apiKey, { allowedHost: configuredHost })
  } catch (error) {
    console.log(`结果：失败 -> ${String(error && error.message)}（${Date.now() - started} ms）`)
    process.exitCode = 1
    return
  }
  const durationMs = Date.now() - started
  const { fromPayload } = require('./llm')
  const text = fromPayload(payload)
  console.log(`结果：成功，耗时 ${durationMs} ms`)
  console.log(`返回原文：${text.slice(0, 400)}`)
  console.log(`用量：${payload.usage ? JSON.stringify(payload.usage) : '(接口未返回 usage)'}`)
  const estimatedInput = config.llm.mode === 'chat'
    ? (Array.isArray(body.messages) ? body.messages.map(item => item && item.content || '').join('\n') : '')
    : `${body.instructions || ''}\n${body.input || ''}`
  console.log(`估算：输入约 ${estimateTokens(estimatedInput)} tokens`)

  console.log('\n--- 实测 3/3：模型名核对 ---')
  console.log(`本次实际使用的模型：${model}（写入报告时以这个值为准）`)
  console.log('\n结论：密钥与模型调用均可用，可以运行 node rag/run-exp5.js 生成真实证据。')
}

main().catch(error => {
  console.error('[exp5][doctor] 异常:', error && error.message)
  process.exitCode = 1
})
