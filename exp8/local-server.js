'use strict'
const http = require('node:http')
const { generateTrainingPlan } = require('./service')
const PORT = 4188
const MAX_BYTES = 16 * 1024

function send(response, statusCode, body) {
  if (response.destroyed) return
  response.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify(body))
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    request.on('data', chunk => {
      size += chunk.length
      if (size <= MAX_BYTES) chunks.push(chunk)
    })
    request.on('error', reject)
    request.on('end', () => {
      if (size > MAX_BYTES) return reject(new Error('input-too-large'))
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) }
      catch (error) { reject(new Error('input-invalid')) }
    })
  })
}

function createServer({ generate = generateTrainingPlan, onResult = () => {} } = {}) {
  return http.createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/api/training-plan') {
      return send(response, 404, { ok: false, code: 'not-found' })
    }
    if (request.headers['x-yuyou-exp8'] !== '1' || !/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] || '')) {
      return send(response, 415, { ok: false, code: 'input-invalid', message: '需要小程序训练请求和 JSON 格式。' })
    }
    let payload
    try { payload = await readBody(request) }
    catch (error) {
      return send(response, error.message === 'input-too-large' ? 413 : 400, {
        ok: false, code: error.message === 'input-too-large' ? 'input-too-large' : 'input-invalid', message: '训练输入无法读取。'
      })
    }
    if (response.destroyed) return
    let result
    try { result = await generate(payload) }
    catch (error) {
      const taskId = typeof payload?.taskId === 'string' && /^[a-z0-9_-]{1,100}$/i.test(payload.taskId) ? payload.taskId : null
      result = { taskId, ok: false, status: 'error', code: 'service-error', message: '训练服务处理失败。请重试或查看规则建议。' }
    }
    onResult(result)
    send(response, 200, result)
  })
}

if (require.main === module) {
  const server = createServer({
    onResult({ taskId, status, code, model, calls, durationMs, usage }) {
      console.log(JSON.stringify({ taskId, status, code, model, calls, durationMs, usage }))
    }
  })
  server.listen(PORT, '127.0.0.1', () => console.log(`羽友本地训练服务已启动，端口 ${PORT}。`))
}
module.exports = { createServer, PORT }
