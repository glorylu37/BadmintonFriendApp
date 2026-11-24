'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const automator = require('miniprogram-automator')
const { createServer, PORT } = require('../local-server')
const { generateTrainingPlan } = require('../service')
const fixture = require('../course-fixture.json')

const assessment = '/pages/assessment/assessment'
const center = '/pages/role-center/role-center'
const output = path.resolve(__dirname, '..', '..', '..', '实验8成果')
const pictureDir = path.join(output, '截图')
const evidenceDir = path.join(output, '运行证据')
const sessionKey = 'bf_wechat_session'
const modeKey = 'bf_exp8_local_mode'
const probeId = `exp8-e2e-${Date.now()}`
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
async function bounded(promise, label, ms = 4500) {
  let timer
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} 超时`)), ms) })]) }
  finally { clearTimeout(timer) }
}

async function until(read, predicate, label, timeout = 6000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await read()
    if (predicate(value)) return value
    await sleep(100)
  }
  throw new Error(`等待 ${label} 超时`)
}

async function main() {
  await Promise.all([fs.mkdir(evidenceDir, { recursive: true }), fs.mkdir(pictureDir, { recursive: true })])
  const startedAt = new Date().toISOString()
  const results = []
  const calls = []
  let mode = 'production'
  let releaseSlow
  const server = createServer({ generate: async payload => {
    const request = {
      taskId: payload.taskId, source: payload.report.source, confidence: payload.report.confidence,
      minutesPerSession: payload.constraints.minutesPerSession, mode, startedAt: new Date().toISOString()
    }
    calls.push(request)
    let result
    if (mode === 'timeout') {
      result = { taskId: payload.taskId, ok: false, status: 'error', code: 'ai-timeout', message: '生成超时，可重试或保存规则建议。', calls: 0 }
    } else if (mode === 'malformed') {
      result = { taskId: payload.taskId, ok: true, status: 'model', plan: { sessions: {} }, calls: 0 }
    } else if (mode === 'slow') {
      await new Promise(resolve => { releaseSlow = resolve })
      result = await generateTrainingPlan(payload)
    } else {
      result = await generateTrainingPlan(payload)
    }
    Object.assign(request, { finishedAt: new Date().toISOString(), status: result.status, code: result.code, calls: result.calls,
      model: result.model, durationMs: result.durationMs, usage: result.usage })
    return result
  } })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(PORT, '127.0.0.1', resolve) })

  let mini, prior, posePath, invalidPath, visibleBefore
  const attempts = []
  async function run(id, name, precondition, action, expected, check) {
    const start = Date.now()
    const entry = { id, name, precondition, action, expected }
    results.push(entry)
    try {
      entry.actual = await check()
      entry.pass = true
      console.log(`[PASS] ${id} ${name}`)
    } catch (error) {
      entry.pass = false
      entry.actual = error.message
      console.error(`[FAIL] ${id} ${name}: ${error.message}`)
    }
    entry.elapsedMs = Date.now() - start
  }
  async function evaluate(fn, ...args) {
    return bounded(mini.evaluate(fn, ...args), '模拟器逻辑层')
  }
  async function read(key) {
    return evaluate(field => field.split('.').reduce((value, part) => value?.[part], getCurrentPages().slice(-1)[0]?.data), key)
  }
  async function act(method, ...args) {
    return evaluate((name, parameters) => {
      getCurrentPages().slice(-1)[0][name](...parameters)
      return true
    }, method, args)
  }
  async function route(url) {
    await evaluate(target => { wx.switchTab({ url: target }); return true }, url)
    await until(() => evaluate(() => getCurrentPages().slice(-1)[0]?.route), value => value === url.slice(1), '进入小程序页面')
  }
  async function status(expected, timeout) {
    return until(() => read('aiStatus'), value => value === expected, `训练状态 ${expected}`, timeout)
  }
  async function screenshot(name, scrollTop = 0) {
    try {
      await evaluate(top => { wx.pageScrollTo({ scrollTop: top, duration: 0 }); return true }, scrollTop)
      await sleep(350)
      await bounded(mini.screenshot({ path: path.join(pictureDir, name) }), '模拟器截图')
      return `截图/${name}`
    } catch (error) { console.warn(`截图未取得 ${name}: ${error.message}`); return null }
  }
  async function mockVideo(extension = 'mp4') {
    await bounded(mini.mockWxMethod('chooseVideo', { tempFilePath: `wxfile://exp8-evidence.${extension}`, size: 621794, duration: 15 }), '视频选择替身')
  }
  async function choose(extension = 'mp4') {
    await mockVideo(extension)
    await act('chooseVideo')
  }
  async function startCase() {
    mode = 'production'
    await act('retry')
    await choose()
    await until(() => read('status'), value => value === 'success', '视频测评结果')
    assert.equal(await read('result.source'), 'demo')
    await constraint(30)
  }
  async function mockResult(name, result) {
    await evaluate((method, value) => {
      const originals = getApp().exp8E2EMocks || (getApp().exp8E2EMocks = {})
      if (!Object.prototype.hasOwnProperty.call(originals, method)) originals[method] = Object.getOwnPropertyDescriptor(wx, method)
      Object.defineProperty(wx, method, { configurable: true, writable: true, value(options) {
        options.success(value)
        if (options.complete) options.complete(value)
      } })
      return true
    }, name, result)
  }
  async function pose(filename = posePath) {
    await mockResult('chooseMessageFile', { tempFiles: [{ path: filename, size: 480 }] })
    await act('importPoseJson')
  }
  async function constraint(value) { await act('editConstraint', { currentTarget: { dataset: { field: 'minutesPerSession' } }, detail: { value: String(value) } }) }
  async function generate() { await act('retryAi') }

  try {
    mini = await bounded(automator.connect({ wsEndpoint: process.env.EXP8_AUTOMATOR_URL || 'ws://127.0.0.1:9420' }), '连接微信开发者工具')
    visibleBefore = await evaluate(() => getCurrentPages().slice(-1)[0]?.route)
    prior = await evaluate((modeKey, sessionKey) => ({ mode: wx.getStorageSync(modeKey), session: wx.getStorageSync(sessionKey) }), modeKey, sessionKey)
    await evaluate((modeKey, sessionKey, id) => {
      wx.setStorageSync(modeKey, true)
      wx.setStorageSync(sessionKey, { id, role: 'user', nickname: '课程验收', demo: true })
    }, modeKey, sessionKey, probeId)
    ;[posePath, invalidPath] = await evaluate((name, input, invalid) => {
      const filename = `${wx.env.USER_DATA_PATH}/${name}.json`
      const invalidFile = `${wx.env.USER_DATA_PATH}/${name}-invalid.json`
      wx.getFileSystemManager().writeFileSync(filename, JSON.stringify(input), 'utf8')
      wx.getFileSystemManager().writeFileSync(invalidFile, JSON.stringify(invalid), 'utf8')
      return [filename, invalidFile]
    }, probeId, fixture, { ...fixture, stroke_metrics: [{ ...fixture.stroke_metrics[0], timing: { score: 120 } }] })
    await route(assessment)
    await act('onShow')
    await act('retry')
    assert.equal(await read('trainingMode'), 'local')
    assert.equal(await read('status'), 'idle')

    await run('E01', '非法视频', '本地模式，自测空白', '从选视频按钮送入 AVI 元数据', '拒绝格式并保持无报告', async () => {
      await choose('avi')
      await until(() => read('status'), value => value === 'error', '格式错误')
      assert.match(await read('error'), /MP4/)
      assert.equal(await read('result'), null)
      return { message: await read('error'), screenshot: await screenshot('图01-视频格式反馈.png') }
    })
    await run('E02', '低可信度演示规则降级', '合法 MP4 元数据，未导入结构化样例', '点击生成训练计划', '生成规则建议且网络模型调用次数为零', async () => {
      await startCase()
      await generate()
      await status('rule-fallback')
      assert.equal(calls.at(-1).calls, 0)
      assert.equal(await read('trainingPlan.schemaVersion'), 2)
      return { label: await read('aiStatusLabel'), calls: calls.at(-1).calls, screenshot: await screenshot('图02-规则建议.png', 630) }
    })
    await run('E03', '非法训练条件', '演示报告，训练时长输入 5 分钟', '点击生成训练计划', '服务端拒绝范围外输入，页面给出修正提示', async () => {
      await startCase()
      await constraint(5)
      await generate()
      await status('unavailable')
      assert.equal(calls.at(-1).code, 'input-minutes-invalid')
      assert.match(await read('aiMessage'), /10到120分钟|10 至 120|10 到 120/)
      return { message: await read('aiMessage'), screenshot: await screenshot('图03-非法训练条件.png', 630) }
    })
    await run('E04', '生成中重复操作与取消', '演示报告，服务故意延迟第一个任务', '触发第二次生成与保存，点击取消，以新任务生成，再释放旧响应', '只发出一次旧请求、等待时拒绝保存、迟到响应不覆盖新任务', async () => {
      await startCase()
      mode = 'slow'
      const countBefore = calls.length
      await generate()
      await until(() => calls.length, count => count === countBefore + 1, '服务收到第一任务')
      await status('loading')
      await generate()
      await act('confirmResult')
      assert.equal(await read('result.confirmed'), false)
      assert.equal(calls.length, countBefore + 1)
      const first = calls.at(-1).taskId
      await act('cancelAi')
      await status('cancelled')
      const image = await screenshot('图04-取消生成.png', 630)
      mode = 'production'
      await generate()
      await status('rule-fallback')
      const second = await read('result.aiTaskId')
      assert.notEqual(first, second)
      releaseSlow()
      await until(() => calls.find(call => call.taskId === first)?.finishedAt, Boolean, '旧服务返回')
      assert.equal(await read('result.aiTaskId'), second)
      return { oldTask: first, currentTask: second, screenshot: image }
    })
    await run('E05', '超时与重试', '受控服务超时', '生成失败后使用同一报告重新生成', '超时给提示，可重试并恢复规则建议', async () => {
      await startCase()
      mode = 'timeout'
      await generate()
      await status('unavailable')
      assert.match(await read('aiMessage'), /超时/)
      const message = await read('aiMessage')
      const image = await screenshot('图05-生成超时.png', 630)
      mode = 'production'
      await generate()
      await status('rule-fallback')
      return { message, afterRetry: await read('aiStatusLabel'), screenshot: image }
    })
    await run('E06', '结构错误与仅保留测评', '受控服务返回结构错误计划', '尝试生成，核对反馈，然后按现有测评保存', '错误计划无法展示；规则测评仍可保存', async () => {
      await startCase()
      mode = 'malformed'
      await generate()
      await status('unavailable')
      assert.match(await read('aiMessage'), /ai-invalid-response/)
      assert.equal(await read('trainingPlan'), null)
      await act('confirmResult')
      assert.equal(await read('result.confirmed'), true)
      assert.equal(await read('result.trainingPlan'), null)
      return { message: await read('aiMessage'), confirmed: await read('result.confirmed') }
    })
    await run('E07', '真实模型全链路', '合法 MP4 元数据并导入高置信合成结构化样例', '生成训练计划并在页面检查模型来源和训练优先项', '真实请求返回带来源、周目标和安全提示的计划', async () => {
      await startCase()
      await pose()
      await until(() => read('result.source'), value => value === 'course-fixture', '合成课程样例')
      await generate()
      const end = await until(() => read('aiStatus'), value => value === 'success' || value === 'unavailable', '真实模型返回', 57000)
      assert.equal(end, 'success', await read('aiMessage'))
      const plan = await read('trainingPlan')
      assert.equal(plan.priority, '回位恢复')
      assert.ok(plan.safety && plan.weeklyGoal && plan.sessions.length >= 2)
      assert.ok(calls.at(-1).calls >= 1 && calls.at(-1).model)
      return { screenshot: await screenshot('图06-真实模型训练计划.png', 650), priority: plan.priority,
        ...calls.at(-1) }
    })
    await run('E08', '确认保存、去重和历史恢复', '已经取得可保存的训练计划', '确认保存两次，进中心查看，重进自测', '同一报告仅一条，保留计划和生成状态', async () => {
      if (await read('aiStatus') !== 'success') {
        await startCase()
        await generate()
        await status('rule-fallback')
      }
      const reportId = await read('result.id')
      const planStatus = await read('aiStatus')
      await act('confirmResult')
      await act('confirmResult')
      await route(center)
      const entries = (await read('history')).filter(item => item.id === reportId)
      assert.equal(entries.length, 1)
      assert.ok(entries[0].trainingPlan)
      await evaluate(url => { wx.reLaunch({ url }); return true }, assessment)
      await until(() => read('restored'), Boolean, '重新启动后的缓存恢复')
      assert.equal(await read('result.id'), reportId)
      assert.equal(await read('aiStatus'), planStatus)
      return { sameIdRecordCount: entries.length, planStatus, screenshot: await screenshot('图07-历史训练计划恢复.png', 630) }
    })
    await run('E09', '清空本地记录', '当前验收账号有已保存报告', '在自测页确认清空；检查自测和历史', '自测回到初始态，当前账号历史为空', async () => {
      await mockResult('showModal', { confirm: true, cancel: false })
      await act('clearCache')
      await until(() => read('status'), value => value === 'idle', '缓存清理')
      await route(center)
      assert.equal((await read('history')).length, 0)
      return { status: 'idle', remaining: (await read('history')).length }
    })
    await run('E10', '姿态分数边界', '已有视频演示报告，导入含 120 分的合成 JSON', '调用页面的导入操作', '报告保持原有值，明确提示数据错误', async () => {
      await route(assessment)
      await startCase()
      const reportId = await read('result.id')
      await pose(invalidPath)
      const error = await until(() => read('error'), value => /姿态 JSON/.test(value), '非法姿态提示')
      assert.equal(await read('result.id'), reportId)
      assert.equal(await read('result.source'), 'demo')
      return { error, previousReportPreserved: true }
    })
  } catch (error) {
    attempts.push({ at: new Date().toISOString(), error: error.message })
  } finally {
    if (releaseSlow) releaseSlow()
    if (mini) {
      try {
        await bounded(mini.restoreWxMethod('chooseVideo'), '恢复视频选择')
        if (prior) await evaluate((modeKey, sessionKey, previous, id, filenames) => {
          const originals = getApp().exp8E2EMocks || {}
          for (const method of Object.keys(originals)) {
            if (originals[method]) Object.defineProperty(wx, method, originals[method])
            else delete wx[method]
          }
          delete getApp().exp8E2EMocks
          for (const key of wx.getStorageInfoSync().keys) if (key.startsWith(`bf_exp8_local_${id}_`)) wx.removeStorageSync(key)
          if (previous.mode === '') wx.removeStorageSync(modeKey); else wx.setStorageSync(modeKey, previous.mode)
          if (previous.session === '') wx.removeStorageSync(sessionKey); else wx.setStorageSync(sessionKey, previous.session)
          for (const filename of filenames) if (filename) wx.getFileSystemManager().unlinkSync(filename)
        }, modeKey, sessionKey, prior, probeId, [posePath, invalidPath])
      } catch (error) { console.warn('清理验收环境时出现问题', error.message) }
      if (visibleBefore && prior?.mode === true && prior?.session) {
        try { await bounded(mini.reLaunch('/' + visibleBefore), '恢复页面') }
        catch (error) { console.warn('恢复页面失败', error.message) }
      }
      await mini.disconnect()
    }
    await new Promise(resolve => server.close(resolve))
    const report = {
      platform: '微信开发者工具自动化', startedAt, completedAt: new Date().toISOString(),
      testInputs: '微信开发者工具官方自动化 App.evaluate 调用实际页面绑定的处理方法，并读取该页面逻辑层状态。视频选择替身提供合法或非法元数据，文件选择替身提供已写入小程序沙箱的合成课程样例。正常生成使用真实模型。超时及返回结构错误由本地服务测试分支注入。',
      passed: results.filter(item => item.pass).length, total: results.length, results, serviceCalls: calls, setupErrors: attempts
    }
    await fs.writeFile(path.join(evidenceDir, '小程序端到端-最近运行.json'), JSON.stringify(report, null, 2) + '\n')
    if (report.passed !== 10) process.exitCode = 1
    console.log(`${report.passed}/${report.total} 通过`)
    for (const error of attempts) console.error(error.error)
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1 })
