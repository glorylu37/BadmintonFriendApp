'use strict'

const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { OUTPUT, settings } = require('./config')
const { generateRecommendation, normalizeInput, LIMITS } = require('./core')
const { sanitize } = require('./sanitize')

const ROOT = path.resolve(__dirname)
const PUBLIC = path.join(ROOT, 'public')
const PORT = Number(process.env.EXP7_PORT || 4177)

function json(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(payload)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = ''
    req.setEncoding('utf8')
    req.on('data', chunk => {
      raw += chunk
      if (raw.length > 256 * 1024) { raw = ''; reject(new Error('request-too-large')); req.removeAllListeners('data'); req.resume() }
    })
    req.on('end', () => {
      try { resolve(JSON.parse(raw || '{}')) } catch (error) { reject(new Error('invalid-json')) }
    })
    req.on('error', reject)
  })
}

function contentType(file) {
  return file.endsWith('.html') ? 'text/html; charset=utf-8'
    : file.endsWith('.css') ? 'text/css; charset=utf-8'
      : file.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'application/octet-stream'
}

function staticFile(req, res) {
  const requested = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
  const relative = requested === '/' ? 'index.html' : requested.replace(/^\/+/, '')
  const file = path.resolve(PUBLIC, relative)
  if (!file.toLowerCase().startsWith((path.resolve(PUBLIC) + path.sep).toLowerCase())) return json(res, 403, { ok: false, code: 'path-denied' })
  fs.readFile(file, (error, data) => {
    if (error) return json(res, 404, { ok: false, code: 'not-found' })
    res.writeHead(200, { 'Content-Type': contentType(file), 'Cache-Control': 'no-store' })
    res.end(data)
  })
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/api/health') return json(res, 200, { ok: true, service: 'exp7', limits: LIMITS })
    if (req.method === 'POST' && req.url === '/api/recommend') {
      if (!String(req.headers['content-type']).startsWith('application/json')) return json(res, 415, {ok:false,code:'content-type-invalid',message:'请使用application/json。'})
      const body = await readBody(req)
      const result = await generateRecommendation(body, { version: 'v2' })
      const requestId = 'web-' + crypto.randomUUID()
      const dir = path.join(OUTPUT, '运行证据')
      fs.mkdirSync(dir, { recursive: true })
      const evidence = sanitize({requestId,at:new Date().toISOString(),input:body,result}, [settings().apiKey])
      fs.writeFileSync(path.join(dir, requestId + '.json'), JSON.stringify(evidence,null,2))
      const { attempts, events, prompt, rawText, data, ...publicResult } = result
      return json(res, result.ok ? 200 : 422, { ...publicResult, requestId, received: normalizeInput(body).ok })
    }
    if (req.method === 'GET') return staticFile(req, res)
    return json(res, 405, { ok: false, code: 'method-not-allowed' })
  } catch (error) {
    const code = ['invalid-json','request-too-large'].includes(error.message) ? error.message : 'server-error'
    return json(res, code === 'invalid-json' ? 400 : code === 'request-too-large' ? 413 : 500, { ok: false, code, message: code === 'server-error' ? '服务处理失败，请检查本地日志。' : code })
  }
})

if (require.main === module) {
  server.listen(PORT, '127.0.0.1', () => console.log(`[exp7] listening http://127.0.0.1:${PORT}`))
}

module.exports = { server, ROOT, PUBLIC, PORT }
