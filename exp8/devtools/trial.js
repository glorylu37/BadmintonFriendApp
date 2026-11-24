'use strict'

const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs/promises')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const automator = require('miniprogram-automator')
const { createServer, PORT } = require('../local-server')

const root = path.resolve(__dirname, '../..')
const output = path.resolve(root, '..', '实验8成果')
const assessment = 'pages/assessment/assessment'
const center = 'pages/role-center/role-center'
const sessionKey = 'bf_wechat_session'
const modeKey = 'bf_exp8_local_mode'
const trialId = `exp8-trial-${Date.now()}`

async function waitFor(read, accepts, description, timeout = 6500) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const result = await read()
    if (accepts(result)) return result
    await delay(175)
  }
  throw new Error(`等待${description}超时`)
}

async function run() {
  await fs.mkdir(path.join(output, '运行证据'), { recursive: true })
  await fs.mkdir(path.join(output, '截图'), { recursive: true })
  const startedAt = new Date()
  const version = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  const observations = []
  const requests = []
  const server = createServer({ onResult({ taskId, status, model, calls, durationMs }) {
    requests.push({ taskId, status, model, calls, durationMs })
  } })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(PORT, '127.0.0.1', resolve)
  })

  let mini, snapshot, failure
  const figures = []
  const read = () => mini.evaluate(() => {
    const page = getCurrentPages().slice(-1)[0]
    const { status, aiStatus, result, trainingPlan, history, restored, constraints, aiMessage } = page.data
    return { route: page.route, status, aiStatus, reportId: result?.id, confirmed: result?.confirmed,
      taskId: result?.aiTaskId, source: result?.source, plan: trainingPlan,
      count: history?.length, historyIds: history?.map(item => item.id), restored, constraints, aiMessage }
  })
  const click = (name, event) => mini.evaluate((name, event) => {
    const page = getCurrentPages().slice(-1)[0]
    page[name](event)
  }, name, event || null)
  const note = (step, outcome) => observations.push({ at: new Date().toISOString(), step, outcome })
  async function picture(name, title, noteText, target) {
    const relative = `截图/${name}.png`
    if (target) await mini.evaluate(selector => {
      const page = getCurrentPages().slice(-1)[0]
      wx.createSelectorQuery().in(page).select(selector).boundingClientRect().selectViewport().scrollOffset().exec(([rect, viewport]) => {
        if (rect && viewport) wx.pageScrollTo({ scrollTop: Math.max(0, rect.top + viewport.scrollTop - 60), duration: 0 })
      })
    }, target)
    await delay(500)
    const guard = new AbortController()
    try {
      await Promise.race([mini.screenshot({ path: path.join(output, relative) }), delay(6000, null, { signal: guard.signal }).then(() => { throw new Error('模拟器截图超时') })])
      figures.push({ path: relative, title, note: noteText })
    } catch (error) { note('截图', error.message) }
    finally { guard.abort() }
  }

  try {
    mini = await automator.connect({ wsEndpoint: process.env.EXP8_AUTOMATOR_URL || 'ws://127.0.0.1:9420' })
    snapshot = await mini.evaluate((modeKey, sessionKey, id) => {
      const page = getCurrentPages().slice(-1)[0]
      const previous = { mode: wx.getStorageSync(modeKey), session: wx.getStorageSync(sessionKey), route: page?.route }
      wx.setStorageSync(modeKey, true)
      wx.setStorageSync(sessionKey, { id, role: 'user', nickname: '课程模拟试用', demo: true })
      return previous
    }, modeKey, sessionKey, trialId)

    await mini.reLaunch(`/${assessment}`)
    await waitFor(read, item => item.route === assessment, '自测入口')
    await click('retry')
    await waitFor(read, item => item.status === 'idle', '空白测评')
    await click('loadCourseFixture')
    await waitFor(read, item => item.source === 'course-fixture', '合成课程样例')
    note('进入自测并使用合成课程样例', '页面展示带合成标识的三项评分。内置样例省去了从消息文件选择器导入的步骤。')

    await click('editConstraint', { currentTarget: { dataset: { field: 'minutesPerSession' } }, detail: { value: '25' } })
    await click('editConstraint', { currentTarget: { dataset: { field: 'daysPerWeek' } }, detail: { value: '3' } })
    await click('editEquipment', { detail: { value: ['空地', '球拍'] } })
    await click('retryAi')
    const generated = await waitFor(read, item => ['success', 'unavailable'].includes(item.aiStatus), '训练计划返回', 57000)
    assert.equal(generated.aiStatus, 'success', generated.aiMessage)
    const model = requests.find(item => item.taskId === generated.taskId)
    assert.ok(model?.model && model.calls > 0, '找不到对应真实模型调用')
    assert.equal(generated.plan.priority, '回位恢复')
    assert.ok(generated.plan.sessions.every(item => Number.parseInt(item.duration, 10) <= 25))
    assert.ok(generated.plan.evidence.length && generated.plan.safety)
    note('编辑条件并生成', `设置单次25分钟、每周3天、空地和球拍。${model.model} 在 ${model.durationMs} 毫秒返回，优先项为回位恢复，页面显示依据和安全说明。`)
    await picture('图08-模拟试用训练计划', '模拟试用中的训练建议', '合成样例经实际模型生成，图中显示计划、依据和安全提醒。', '#training-state')

    await click('confirmResult')
    const saved = await waitFor(read, item => item.confirmed === true, '确认保存')
    assert.equal(saved.reportId, generated.reportId)
    await mini.switchTab(`/${center}`)
    await waitFor(read, item => item.route === center && item.historyIds?.includes(saved.reportId), '历史显示')
    await picture('图09-模拟试用查看历史', '模拟试用保存后的测评历史', '使用独立本地课程账号确认一条报告，历史显示该记录。')
    await mini.reLaunch(`/${assessment}`)
    const recovered = await waitFor(read, item => item.restored && item.reportId === saved.reportId, '恢复报告')
    assert.equal(recovered.taskId, generated.taskId)
    note('确认、查看历史并重新进入自测', '历史显示本次报告，回到自测后恢复同一报告编号和训练任务。')
  } catch (error) {
    failure = error.message
    note('未完成', failure)
  } finally {
    if (mini && snapshot) {
      try {
        await mini.evaluate((modeKey, sessionKey, previous, id) => {
          for (const key of wx.getStorageInfoSync().keys) if (key.startsWith(`bf_exp8_local_${id}_`)) wx.removeStorageSync(key)
          if (previous.mode === '') wx.removeStorageSync(modeKey); else wx.setStorageSync(modeKey, previous.mode)
          if (previous.session === '') wx.removeStorageSync(sessionKey); else wx.setStorageSync(sessionKey, previous.session)
        }, modeKey, sessionKey, snapshot, trialId)
      } catch (error) { note('试用结束后的状态恢复', error.message) }
    }
    if (mini) await mini.disconnect()
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }

  const completedAt = new Date()
  const formatter = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'medium', timeZone: 'Asia/Shanghai' })
  const evidence = {
    context: `${formatter.format(startedAt)} 至 ${formatter.format(completedAt)}（北京时间），Codex 模拟普通用户，微信开发者工具，本地版本 ${version}。`,
    result: observations.map(item => `${item.step}。${item.outcome}`).join('\n'),
    feedback: '初次演练需要准备设备可选择的结构化 JSON。微信消息文件选择器为本地课程演示增加了材料准备步骤。',
    follow_up: failure ? '在本地训练模式加入「使用合成课程样例」。此次试用遇到上述问题，需复测。' : '在本地训练模式加入「使用合成课程样例」。此轮从该入口完成训练条件编辑、实际生成、确认保存和历史恢复，保留了实际导入入口。',
    startedAt: startedAt.toISOString(), completedAt: completedAt.toISOString(), version, observations, requests, figures,
    completed: !failure
  }
  await fs.writeFile(path.join(output, '运行证据/模拟试用.json'), `${JSON.stringify(evidence, null, 2)}\n`)
  if (failure) throw new Error(failure)
  console.log(`模拟试用完成，模型调用 ${requests.length} 次，截图 ${figures.length} 张。`)
}

run().catch(error => { console.error(error.message); process.exitCode = 1 })
