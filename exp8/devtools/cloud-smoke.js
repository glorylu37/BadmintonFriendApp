'use strict'

const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs/promises')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const automator = require('miniprogram-automator')
const { trainingPlanMode } = require('../../utils/config')
const fixture = require('../course-fixture.json')

const root = path.resolve(__dirname, '../..')
const evidenceRoot = path.resolve(root, '../实验8成果/运行证据')
const assessment = 'pages/assessment/assessment'
const center = 'pages/role-center/role-center'
const modeKey = 'bf_exp8_local_mode'
const sessionKey = 'bf_wechat_session'

async function bounded(promise, description, timeout = 6000) {
  const guard = new AbortController()
  try {
    return await Promise.race([promise, delay(timeout, null, { signal: guard.signal }).then(() => { throw new Error(`等待${description}超时`) })])
  } finally { guard.abort() }
}

async function run() {
  assert.equal(trainingPlanMode, 'cloud-v2', '先将 trainingPlanMode 设为 cloud-v2 并重新编译')
  const args = process.argv.slice(2)
  assert.ok(args.length === 0 || (args.length === 1 && args[0] === '--rules-only'), '只支持可选参数 --rules-only')
  const rulesOnly = args.length === 1
  const startedAt = new Date().toISOString()
  const runId = `exp8-cloud-smoke-${Date.now()}`
  const output = path.join(evidenceRoot, runId)
  const version = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  const evidence = { runId, version, startedAt, mode: rulesOnly ? 'rules-only' : 'model-and-rules', passed: false, realModelVerified: false, checks: [], figures: [] }
  await fs.mkdir(output, { recursive: true })

  let mini, setupStarted = false, step = '连接微信开发者工具', failure
  const evaluate = (fn, ...args) => bounded(mini.evaluate(fn, ...args), '小程序自动化响应')
  const read = () => evaluate(() => {
    const page = getCurrentPages().slice(-1)[0]
    const data = page?.data || {}
    const report = data.result
    const plan = data.trainingPlan
    return {
      route: page?.route, mode: data.trainingMode, status: data.status, source: report?.source,
      aiStatus: data.aiStatus, aiMessage: data.aiMessage, cloudMessage: data.cloudMessage,
      reportId: report?.id, taskId: report?.aiTaskId, model: report?.aiModel, provider: report?.aiProvider,
      confirmed: report?.confirmed, restored: data.restored,
      priority: plan?.priority, sessions: plan?.sessions?.length, schemaVersion: plan?.schemaVersion,
      hasSafety: Boolean(plan?.safety), hasEvidence: Boolean(plan?.evidence?.length)
    }
  })
  const act = (method, ...args) => evaluate((method, args) => {
    getCurrentPages().slice(-1)[0][method](...args)
    return true
  }, method, args)
  async function until(observe, accepts, description, timeout = 12000) {
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      const state = await observe()
      if (accepts(state)) return state
      await delay(160)
    }
    throw new Error(`等待${description}超时`)
  }
  async function show(route, restart = false) {
    await evaluate((target, restart) => new Promise((resolve, reject) => {
      // The old page may have the same route. Wait for navigation before
      // checking it, otherwise a late reLaunch discards the new test task.
      wx[restart ? 'reLaunch' : 'switchTab']({
        url: `/${target}`,
        success: () => resolve(true),
        fail: () => reject(new Error('navigation-failed'))
      })
    }), route, restart)
    return until(read, state => state.route === route, '页面打开')
  }
  async function picture(name, scrollTop) {
    try {
      await evaluate(top => {
        wx.pageScrollTo({ scrollTop: top, duration: 0 })
        return true
      }, scrollTop)
      await delay(400)
      await bounded(mini.screenshot({ path: path.join(output, name) }), '模拟器截图')
      evidence.figures.push(name)
    } catch (error) { evidence.checks.push({ step: '截图', status: 'error', detail: name }) }
  }
  async function generateAndConfirm(kind) {
    const modelCase = kind === 'model'
    await act('retry')
    await act('chooseVideo')
    await until(read, state => state.status === 'success' && state.source === 'demo', '合成视频元数据校验')
    if (modelCase) {
      await act('importPoseJson')
      await until(read, state => state.source === 'course-fixture', '合成结构化测评导入')
    }
    await act('retryAi')
    const result = await until(read, state => ['success', 'rule-fallback', 'unavailable'].includes(state.aiStatus), '云端训练结果', 57000)
    if (result.aiStatus === 'unavailable') {
      const code = String(result.aiMessage || '').match(/(?:ai|model|cloud|wechat)-[a-z0-9-]+/i)?.[0]
      throw new Error(code || (result.aiMessage?.includes('部署 AI 云函数') ? 'ai-not-configured' : 'cloud-plan-unavailable'))
    }
    assert.equal(result.schemaVersion, 2)
    assert.equal(result.aiStatus, modelCase ? 'success' : 'rule-fallback')
    assert.ok(result.reportId && result.taskId && result.hasEvidence && result.hasSafety)
    if (modelCase) {
      assert.equal(result.provider, 'deepseek')
      assert.ok(result.model)
      assert.equal(result.priority, '回位恢复')
      assert.ok(result.sessions >= 2)
    } else assert.ok(!result.model)
    evidence.checks.push({ step: kind, status: 'generated', reportId: result.reportId, taskId: result.taskId,
      model: result.model || null, provider: result.provider || null, priority: result.priority, sessions: result.sessions,
      aiStatus: result.aiStatus, schemaVersion: result.schemaVersion, hasSafety: result.hasSafety, hasEvidence: result.hasEvidence })
    await picture(modelCase ? '云端实际训练计划.png' : '云端规则降级.png', 640)
    await act('confirmResult')
    await act('confirmResult')
    const saved = await until(read, state => state.cloudMessage === '本地与微信云端均已保存。' || state.cloudMessage?.startsWith('仅保存本地'), '云端保存')
    assert.equal(saved.cloudMessage, '本地与微信云端均已保存。')
    assert.equal(saved.reportId, result.reportId)
    assert.ok(saved.confirmed)
    evidence.checks.push({ step: kind, status: 'saved', reportId: result.reportId, taskId: result.taskId })
    return result
  }

  try {
    mini = await bounded(automator.connect({ wsEndpoint: process.env.EXP8_AUTOMATOR_URL || 'ws://127.0.0.1:9420' }), '连接微信开发者工具')
    step = '准备隔离的模拟器验收账号'
    setupStarted = true
    await evaluate((modeKey, sessionKey, id, input) => {
      const app = getApp()
      const previousMode = wx.getStorageSync(modeKey)
      const previousSession = wx.getStorageSync(sessionKey)
      const original = {}
      app.exp8CloudSmoke = { id, original, previousMode, previousSession }
      wx.setStorageSync(modeKey, false)
      wx.setStorageSync(sessionKey, { id, role: 'user', nickname: '云端课程验收', demo: true })
      const filename = `${wx.env.USER_DATA_PATH}/${id}.json`
      wx.getFileSystemManager().writeFileSync(filename, JSON.stringify(input), 'utf8')
      const install = (name, value) => {
        original[name] = Object.getOwnPropertyDescriptor(wx, name)
        Object.defineProperty(wx, name, { configurable: true, writable: true, value(options) { options.success(value) } })
      }
      install('chooseVideo', { tempFilePath: `wxfile://${id}.mp4`, size: 621794, duration: 15 })
      install('chooseMessageFile', { tempFiles: [{ path: filename, size: 480 }] })
      return true
    }, modeKey, sessionKey, runId, fixture)
    await show(assessment, true)
    await act('onShow')
    assert.equal((await read()).mode, 'cloud-v2', '小程序版本未编译为 cloud-v2')

    const generated = []
    if (!rulesOnly) {
      step = '云端真实模型生成与确认保存'
      generated.push(await generateAndConfirm('model'))
    }
    step = '云端规则降级与确认保存'
    const fallback = await generateAndConfirm('rule-fallback')
    generated.push(fallback)
    const expectedIds = generated.map(result => result.reportId)
    step = '云端历史与小程序历史核对'
    await show(center)
    const merged = await until(() => evaluate(ids => {
      const page = getCurrentPages().slice(-1)[0]
      return { source: page.data.source, reportIds: (page.data.history || []).filter(item => ids.includes(item.id)).map(item => item.id) }
    }, expectedIds), state => state.source.includes('微信云端') && state.reportIds.length === expectedIds.length, '云端历史合并')
    assert.deepEqual(merged.reportIds.slice().sort(), expectedIds.slice().sort())

    const cloudRecords = await evaluate(async ids => {
      const response = await wx.cloud.callFunction({ name: 'listHistory', data: {} })
      return response.result.history.filter(item => ids.includes(item.id)).map(item => ({
        reportId: item.id, taskId: item.aiTaskId, aiStatus: item.aiStatus, schemaVersion: item.trainingPlan?.schemaVersion,
        model: item.aiModel || null, provider: item.aiProvider || null, confirmed: item.confirmed,
        priority: item.trainingPlan?.priority, sessions: item.trainingPlan?.sessions?.length,
        hasSafety: Boolean(item.trainingPlan?.safety), hasEvidence: Boolean(item.trainingPlan?.evidence?.length)
      }))
    }, expectedIds)
    assert.equal(cloudRecords.length, expectedIds.length)
    for (const result of generated) {
      const matches = cloudRecords.filter(item => item.reportId === result.reportId)
      assert.equal(matches.length, 1)
      const [stored] = matches
      assert.equal(stored.aiStatus, result.aiStatus)
      assert.equal(stored.taskId, result.taskId)
      assert.equal(stored.schemaVersion, 2)
      assert.equal(stored.model, result.model || null)
      assert.equal(stored.provider, result.provider || null)
      assert.equal(stored.priority, result.priority)
      assert.equal(stored.sessions, result.sessions)
      assert.ok(stored.hasSafety && stored.hasEvidence)
      assert.ok(stored.confirmed)
    }
    evidence.checks.push({ step, status: 'passed', cloudRecords })

    step = '重新进入自测并恢复最后确认的计划'
    await show(assessment, true)
    const restored = await until(read, state => state.restored && state.reportId === fallback.reportId, '最近报告恢复')
    assert.equal(restored.aiStatus, 'rule-fallback')
    assert.equal(restored.taskId, fallback.taskId)
    evidence.checks.push({ step, status: 'passed', reportId: restored.reportId, taskId: restored.taskId })
    evidence.passed = true
    evidence.realModelVerified = !rulesOnly
  } catch (error) {
    failure = error
    const waitTimeout = /^等待[^\r\n]{1,40}超时$/.test(error.message)
    const code = /^[a-z0-9-]+$/.test(error.message) ? error.message : error.code === 'ERR_ASSERTION' ? 'assertion-failed' : waitTimeout ? 'automation-wait-timeout' : 'automation-failed'
    const check = { step, status: 'failed', code }
    if (waitTimeout) check.reason = error.message
    // Capture only public page fields before restoring the isolated account.
    if (mini && setupStarted) {
      try { check.page = await read() } catch (_) {}
    }
    evidence.checks.push(check)
  } finally {
    if (mini && setupStarted) {
      try {
        await evaluate((modeKey, sessionKey, id) => {
          const app = getApp()
          const smoke = app.exp8CloudSmoke
          if (smoke?.id !== id) return true
          for (const [name, descriptor] of Object.entries(smoke.original)) {
            if (descriptor) Object.defineProperty(wx, name, descriptor)
            else delete wx[name]
          }
          for (const key of wx.getStorageInfoSync().keys) if (key.startsWith(`bf_wechat_${id}_`)) wx.removeStorageSync(key)
          for (const [key, value] of [[modeKey, smoke.previousMode], [sessionKey, smoke.previousSession]]) {
            if (value === '') wx.removeStorageSync(key)
            else wx.setStorageSync(key, value)
          }
          const manager = wx.getFileSystemManager()
          const filename = `${wx.env.USER_DATA_PATH}/${id}.json`
          try { manager.accessSync(filename); manager.unlinkSync(filename) } catch (error) {}
          delete app.exp8CloudSmoke
          return true
        }, modeKey, sessionKey, runId)
      } catch (error) { evidence.checks.push({ step: '恢复模拟器本地状态', status: 'failed', code: 'automation-failed' }) }
    }
    if (mini) {
      try { await bounded(mini.disconnect(), '断开自动化连接') }
      catch (error) { evidence.checks.push({ step: '断开自动化连接', status: 'failed', code: 'automation-failed' }) }
    }
    evidence.completedAt = new Date().toISOString()
    await fs.writeFile(path.join(output, '云端小程序验收.json'), `${JSON.stringify(evidence, null, 2)}\n`)
  }
  console.log(`验收记录 ${path.relative(root, output)}`)
  if (failure) {
    const check = evidence.checks.find(item => item.status === 'failed')
    throw new Error(`${check.step}未通过（${check.code}）`)
  }
  console.log(rulesOnly ? '云端规则降级、确认保存和历史恢复通过。真实模型待单独验收。' : '云端真实模型、规则降级、确认保存和历史恢复通过。')
}

run().catch(error => {
  console.error(error.message)
  // The automator can leave a WebSocket open when its connection check fails.
  process.exit(1)
})
