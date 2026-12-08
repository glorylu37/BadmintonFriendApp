const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const root = path.resolve(__dirname, '..')
const project = JSON.parse(fs.readFileSync(path.join(root, 'project.config.json'), 'utf8'))
const mp = path.join(root, project.miniprogramRoot || './')
const { validateVideo } = require(path.join(mp, 'utils/validation'))
const { createFallbackAnalysis, normalizeShuttlePoseReview } = require(path.join(mp, 'utils/analysis-adapter'))
const { validPlan } = require(path.join(mp, 'utils/training-plan'))
const { generate, compactReport, requestJson, isAllowedHost, safeAiFailureCode, settingsFromEnv, completionEndpoint, modelsEndpoint, isAutoModel, chooseModel, responseText } = require('../cloudfunctions/generateTrainingPlan/service')
const { generateTrainingPlan, settingsFromCloudEnv } = require('../exp8/service')
const clone = value => JSON.parse(JSON.stringify(value))
const file = { tempFilePath: 'wxfile://training.mp4', size: 1024 * 1024, duration: 15 }
const meta = validateVideo(file).meta
const plan = { summary: '低强度步法练习', priority: '回位', sessions: [{ name: '热身', duration: '10分钟', steps: ['轻松走动'], sets: '1组', rest: '60秒' }, { name: '无球回位', duration: '10分钟', steps: ['慢速回中'], sets: '2组', rest: '60秒' }], weeklyPlan: [{ day: '周一', focus: '基础', minutes: 20 }, { day: '周三', focus: '回位', minutes: 20 }, { day: '周五', focus: '复盘', minutes: 20 }], safety: '不适立即停止', evidence: '根据低置信度指标安排保守练习' }
const pose = { confidence: 0.86, stroke_metrics: [{ timing: { score: 80, score_breakdown: { contact: 0.8 } }, chain: { score: 72 }, recovery: { score: 64 } }] }

function loader(globals = {}, stubs = {}) {
  const cache = new Map()
  function load(filename) {
    if (!path.extname(filename)) filename += '.js'
    filename = path.resolve(filename)
    if (cache.has(filename)) return cache.get(filename).exports
    const module = { exports: {} }; cache.set(filename, module)
    const context = vm.createContext({ console: { info() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Date, Math, URL, Promise, ...globals, module, exports: module.exports, __dirname: path.dirname(filename), require(name) {
      if (Object.hasOwn(stubs, name)) return stubs[name]
      return name.startsWith('.') ? load(path.resolve(path.dirname(filename), name)) : require(name)
    } })
    vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename })
    return module.exports
  }
  return load
}
function harness(cloudCall, options = {}) {
  const trainingPlanMode = options.trainingPlanMode || 'legacy'
  const memory = new Map(), app = { globalData: { userProfile: { nickname: '羽球新人', level: '待测评', tags: ['等待首次测评'] } } }, toasts = []
  const wx = { getStorageSync: key => memory.has(key) ? clone(memory.get(key)) : '', setStorageSync: (key, value) => memory.set(key, clone(value)), removeStorageSync: key => memory.delete(key), showToast: info => toasts.push(info.title), showModal: info => info.success({ confirm: true }), switchTab() {}, reLaunch() {}, chooseVideo() {} }
  let definition
  const stubs = {
    // Keep existing page tests independent from the production default mode.
    './config': { cloudEnvId: 'test-env', trainingPlanMode }
  }
  if (cloudCall) stubs['../../utils/cloud'] = { callCloud: cloudCall }
  const load = loader({ wx, getApp: () => app, Page: value => { definition = value } }, stubs)
  const storage = load(path.join(mp, 'utils/storage.js'))
  storage.saveSession({ id: 'demo-user', role: 'user' })
  function page(name = 'assessment') {
    // 页面 module cache 仅加载一次；实例可以重新建立以模拟重新进入。
    load(path.join(mp, `pages/${name}/${name}.js`))
    const instance = { ...definition, data: clone(definition.data), setData(update) { for (const [key, value] of Object.entries(update)) { const parts = key.split('.'); let node = this.data; for (const part of parts.slice(0, -1)) node = node[part] ||= {}; node[parts.at(-1)] = value } } }
    if (instance.onLoad) instance.onLoad()
    return instance
  }
  return { wx, app, memory, storage, page, load, toasts }
}
const flush = () => new Promise(resolve => setImmediate(resolve))
const response = content => ({ choices: [{ message: { content } }] })

test('TC01 合法 MP4 与100MB/60秒边界', () => {
  assert.equal(validateVideo(file).ok, true)
  assert.equal(validateVideo({ ...file, size: 100 * 1024 * 1024, duration: 60 }).ok, true)
})
test('TC02 非MP4、超大小、超时长均拒绝', () => {
  assert.equal(validateVideo({ ...file, name: 'bad.avi' }).code, 'format')
  assert.equal(validateVideo({ ...file, size: 100 * 1024 * 1024 + 1 }).code, 'size')
  assert.equal(validateVideo({ ...file, duration: 61 }).code, 'duration')
})
test('TC03 空输入、负数、NaN与缺失元信息被拒绝', () => {
  for (const input of [{}, { ...file, size: -1 }, { ...file, duration: NaN }, { tempFilePath: 'a.mp4' }]) assert.equal(validateVideo(input).ok, false)
})
test('TC04 取消选择不崩溃、不产生标签或缓存', () => {
  const h = harness(), page = h.page()
  h.wx.chooseVideo = options => options.fail({ errMsg: 'chooseVideo:fail cancel' })
  page.chooseVideo()
  assert.equal(page.data.status, 'idle')
  assert.equal(h.storage.loadLastReport(), null)
})
test('TC05 未接入姿态模型时明确为演示指标，置信度为0', () => {
  const report = createFallbackAnalysis(meta)
  assert.equal(report.source, 'demo'); assert.equal(report.confidence, 0)
  assert.match(report.basis, /尚未/)
})
test('TC06 ShuttlePoseReview JSON归一化、分数置信度边界、非法JSON', () => {
  const report = normalizeShuttlePoseReview(pose, meta)
  assert.equal(report.scores[0].value, 80); assert.match(report.scores[0].evidence, /contact/)
  assert.throws(() => normalizeShuttlePoseReview({}, meta))
  const huge = clone(pose); huge.confidence = 5; huge.stroke_metrics[0].timing.score = 1000
  const safe = normalizeShuttlePoseReview(huge, meta); assert.equal(safe.confidence, 1); assert.equal(safe.scores[0].value, 100)
})
test('TC07 云函数未配置密钥时不发送网络请求', async () => {
  let sent = false
  const result = await generate(createFallbackAnalysis(meta), { provider: 'zrocode', apiKey: '', model: '', baseUrl: 'https://zrocode.cc/v1' }, async () => { sent = true })
  assert.equal(result.code, 'ai-not-configured'); assert.equal(sent, false)
})
test('TC07C zrocode 固定使用 Responses API，即使云端残留 chat 配置', () => {
  const config = settingsFromEnv({ AI_PROVIDER: 'anything', AI_BASE_URL: '', AI_API_KEY: 'test-only', AI_MODEL: 'relay-model' })
  assert.equal(config.provider, 'zrocode'); assert.equal(config.mode, 'responses'); assert.equal(config.baseUrl, 'https://zrocode.cc/v1')
  assert.equal(settingsFromEnv({ AI_API_MODE: 'chat' }).mode, 'responses')
})
test('TC07D 自动发现中转站模型 ID', async () => {
  assert.equal(modelsEndpoint('https://zrocode.cc/v1'), 'https://zrocode.cc/v1/models')
  assert.equal(isAutoModel('auto'), true)
  assert.equal(chooseModel({ data: [{ id: 'text-embedding-3-small' }, { id: 'gpt-test' }] }), 'gpt-test')
  let calls = []
  const result = await generate(createFallbackAnalysis(meta), { provider: 'zrocode', mode: 'responses', baseUrl: 'https://zrocode.cc/v1', model: 'auto', apiKey: 'test-only' }, async (url, body, key, options) => {
    calls.push({ url, body, options })
    if (options.method === 'GET') return { data: [{ id: 'gpt-auto-test' }] }
    assert.equal(body.model, 'gpt-auto-test')
    return response(JSON.stringify(plan))
  })
  assert.equal(result.ok, true)
  assert.equal(result.model, 'gpt-auto-test')
  assert.equal(calls[0].url, 'https://zrocode.cc/v1/models')
  assert.equal(calls[1].url, 'https://zrocode.cc/v1/responses')
})
test('TC07A zrocode Chat Completions返回训练计划且仅发送结构化指标', async () => {
  const config = { provider: 'zrocode', mode: 'chat', baseUrl: 'https://zrocode.cc/v1', model: 'relay-model', apiKey: 'test-only' }
  const result = await generate(createFallbackAnalysis(meta), config, async (url, body, key, options) => {
    assert.equal(url, 'https://zrocode.cc/v1/chat/completions')
    assert.equal(key, 'test-only'); assert.equal(options.allowedHost, 'zrocode.cc')
    assert.equal(body.model, 'relay-model'); assert.equal(typeof body.messages[1].content, 'string'); assert.equal(body.input, undefined)
    assert.equal(JSON.stringify(body).includes('tempFilePath'), false)
    return response(JSON.stringify(plan))
  })
  assert.equal(result.ok, true); assert.equal(result.provider, 'zrocode'); assert.equal(result.model, 'relay-model'); assert.match(result.plan.summary, /未验证/)
})
test('TC07B Chat/Responses端点和多种响应结构可归一化', () => {
  assert.equal(completionEndpoint('https://zrocode.cc/v1'), 'https://zrocode.cc/v1/responses')
  assert.equal(completionEndpoint('https://zrocode.cc/v1', 'chat'), 'https://zrocode.cc/v1/chat/completions')
  assert.equal(completionEndpoint('https://zrocode.cc/v1/responses'), 'https://zrocode.cc/v1/responses')
  assert.equal(completionEndpoint('https://zrocode.cc/v1', 'responses'), 'https://zrocode.cc/v1/responses')
  assert.equal(responseText({ output: [{ content: [{ type: 'output_text', text: 'a' }] }] }), 'a')
  assert.equal(responseText({ choices: [{ message: { content: [{ type: 'text', text: 'b' }] } }] }), 'b')
})
test('TC08 AI服务失败、非法JSON、嵌套字段不合格都安全降级', async () => {
  const config = { apiKey: 'test-only', model: 'test', mode: 'chat', provider: 'zrocode', baseUrl: 'https://zrocode.cc/v1' }
  const report = createFallbackAnalysis(meta)
  assert.equal((await generate(report, config, async () => { throw new Error('HTTP 401') })).code, 'ai-network-error')
  assert.equal((await generate(report, config, async () => response('{bad}'))).code, 'ai-invalid-response')
  const bad = clone(plan); bad.sessions[0].steps = '不是数组'
  assert.equal(validPlan(bad), false)
  assert.equal((await generate(report, config, async () => response(JSON.stringify(bad)))).code, 'ai-invalid-response')
})
test('TC09 模型服务函数仅传结构化指标、低置信度强制警告（模拟响应）', async () => {
  const report = createFallbackAnalysis(meta); report.video.tempFilePath = 'sensitive-video-path'
  const config = { apiKey: 'test-only', model: 'test', mode: 'chat', provider: 'zrocode', baseUrl: 'https://zrocode.cc/v1' }
  const result = await generate(report, config, async (url, body) => { assert.equal(JSON.stringify(body).includes('sensitive-video-path'), false); assert.match(body.messages[1].content, /source=demo/); return response(JSON.stringify(plan)) })
  assert.equal(result.ok, true); assert.match(result.plan.summary, /未验证/); assert.match(result.plan.safety, /重拍/)
  assert.equal(JSON.stringify(compactReport(report)).includes('video'), false)
})
test('TC10 不允许将密钥发送到非白名单或HTTP地址', async () => {
  await assert.rejects(requestJson('https://example.invalid/chat/completions', {}, 'test-only'), /invalid-ai-endpoint/)
  await assert.rejects(requestJson('http://zrocode.cc/v1/chat/completions', {}, 'test-only'), /invalid-ai-endpoint/)
  assert.equal(isAllowedHost('zrocode.cc'), true)
  assert.equal(isAllowedHost('example.invalid'), false)
  assert.equal(safeAiFailureCode(new Error('ai-http-401')), 'ai-http-401')
  assert.equal(safeAiFailureCode(new Error('secret-key-leaked')), 'ai-network-error')
})
test('TC11 未确认结果不能缓存；重复保存按ID去重并去除视频路径', () => {
  const h = harness(), report = createFallbackAnalysis(meta)
  assert.equal(h.storage.saveReport(report), false)
  const confirmed = { ...report, confirmed: true, video: { ...meta, tempFilePath: 'not-persistent' } }
  assert.equal(h.storage.saveReport(confirmed), true); h.storage.saveReport(confirmed)
  assert.equal(h.storage.loadReportHistory().length, 1)
  assert.equal(JSON.stringify(h.storage.loadLastReport()).includes('not-persistent'), false)
})
test('TC12 保存AI计划、重新进入页面恢复缓存', () => {
  const h = harness(), report = { ...createFallbackAnalysis(meta), confirmed: true, trainingPlan: plan }
  h.storage.saveReport(report)
  const page = h.page(); page.onShow()
  assert.equal(page.data.restored, true); assert.equal(page.data.trainingPlan.summary, plan.summary)
})
test('TC13 重复确认不重复记录；演示或低置信度不写能力标签', () => {
  const h = harness(() => Promise.reject(new Error('offline'))), page = h.page()
  page.setData({ status: 'success', result: createFallbackAnalysis(meta), aiStatus: 'unavailable' })
  page.confirmResult(); page.confirmResult()
  assert.equal(h.storage.loadReportHistory().length, 1)
  assert.equal(h.app.globalData.userProfile.level, '待测评')
  const low = normalizeShuttlePoseReview({ ...pose, confidence: 0.3 }, meta)
  page.setData({ result: low }); page.confirmResult()
  assert.equal(h.app.globalData.userProfile.level, '待测评')
})
test('TC14 可靠姿态结果只有确认后才写入资料', () => {
  const h = harness(() => Promise.reject(new Error('offline'))), page = h.page()
  page.setData({ result: normalizeShuttlePoseReview(pose, meta), aiStatus: 'unavailable' })
  assert.equal(h.app.globalData.userProfile.level, '待测评')
  page.confirmResult(); assert.equal(h.app.globalData.userProfile.level, '训练参考')
})
test('TC15 AI生成中禁止保存，防止计划丢失', () => {
  const h = harness(), page = h.page(); page.setData({ result: createFallbackAnalysis(meta), aiStatus: 'loading' }); page.confirmResult()
  assert.equal(h.storage.loadReportHistory().length, 0)
  assert.equal(h.toasts.at(-1), '请等待训练计划生成')
})
test('TC16 AI返回后保存，缓存包含训练计划且状态一致', async () => {
  const h = harness(() => Promise.resolve({ ok: true, plan })), page = h.page(), report = createFallbackAnalysis(meta)
  page.setData({ result: report }); page.requestAiPlan(report); await flush()
  assert.equal(page.data.aiStatus, 'success'); page.confirmResult()
  assert.equal(h.storage.loadLastReport().trainingPlan.summary, plan.summary)
})
test('TC17 重测或清空后旧AI响应不能污染新页面', async () => {
  let resolve
  const h = harness(() => new Promise(done => { resolve = done })), page = h.page(), report = createFallbackAnalysis(meta)
  page.setData({ result: report }); page.requestAiPlan(report); page.retry(); resolve({ plan }); await flush()
  assert.equal(page.data.result, null); assert.equal(page.data.status, 'idle'); assert.equal(page.data.trainingPlan, null)
})
for (const [firstReply, secondReply] of [[0, 1], [1, 0]]) {
  test(`TC17-${firstReply + 1} 实验8两份报告交错生成（${firstReply === 0 ? '旧任务先返回' : '新任务先返回'}）`, async t => {
    const h = harness()
    const requests = []
    h.wx.getDeviceInfo = () => ({ platform: 'devtools' })
    h.wx.setStorageSync('bf_exp8_local_mode', true)
    h.wx.chooseVideo = options => options.success(file)
    h.wx.request = options => {
      assert.equal(options.url, 'http://127.0.0.1:4188/api/training-plan')
      const request = { data: clone(options.data), success: options.success, aborts: 0 }
      requests.push(request)
      // 记录取消，同时让测试可以模拟已经在途的迟到回调。
      return { abort() { request.aborts += 1 } }
    }
    const page = h.page()
    page.onShow()
    assert.equal(page.data.trainingMode, 'local')
    const setMinutes = value => page.editConstraint({ currentTarget: { dataset: { field: 'minutesPerSession' } }, detail: { value } })

    page.chooseVideo()
    await flush()
    const oldReportId = page.data.result.id
    setMinutes('12')
    page.retryAi()
    assert.equal(page.data.aiStatus, 'loading')

    page.retry()
    page.chooseVideo()
    await flush()
    h.wx.chooseMessageFile = options => options.success({ tempFiles: [{ path: 'fixture.json', size: 256 }] })
    h.wx.getFileSystemManager = () => ({
      readFile: options => options.success({ data: JSON.stringify({ ...pose, _synthetic: true, confidence: 0.3 }) })
    })
    page.importPoseJson()
    const newReportId = page.data.result.id
    setMinutes('18')
    page.retryAi()

    assert.equal(requests.length, 2)
    const [oldRequest, newRequest] = requests
    assert.notEqual(oldReportId, newReportId)
    assert.equal(oldRequest.data.report.id, oldReportId)
    assert.equal(newRequest.data.report.id, newReportId)
    assert.notEqual(oldRequest.data.taskId, newRequest.data.taskId)
    assert.ok(oldRequest.data.taskId.startsWith(`${oldReportId}-`))
    assert.ok(newRequest.data.taskId.startsWith(`${newReportId}-`))
    assert.equal(oldRequest.aborts, 1)
    assert.equal(newRequest.aborts, 0)
    assert.deepEqual(requests.map(request => request.data.report.source), ['demo', 'course-fixture'])
    assert.deepEqual(requests.map(request => request.data.report.scores.map(score => score.value)), [[68, 64, 62], [80, 72, 64]])
    assert.deepEqual(requests.map(request => request.data.constraints.minutesPerSession), [12, 18])

    const settings = settingsFromCloudEnv({})
    const responses = await Promise.all(requests.map(request => generateTrainingPlan(request.data, {
      settings, transport: () => assert.fail('规则降级不应调用模型')
    })))
    assert.deepEqual(responses.map(response => response.taskId), requests.map(request => request.data.taskId))
    assert.deepEqual(responses.map(response => response.status), ['rule-fallback', 'rule-fallback'])
    assert.deepEqual(responses.map(response => response.calls), [0, 0])
    assert.deepEqual(responses.map(response => response.plan.sessions[0].duration), ['12分钟', '18分钟'])

    const states = []
    function assertActiveReport(phase, settled) {
      const { result, aiStatus, constraints, trainingPlan } = page.data
      assert.equal(result.id, newReportId)
      assert.deepEqual(clone(result.scores).map(score => score.value), [80, 72, 64])
      assert.equal(constraints.minutesPerSession, '18')
      assert.equal(aiStatus, settled ? 'rule-fallback' : 'loading')
      assert.equal(result.aiTaskId, settled ? newRequest.data.taskId : '')
      assert.deepEqual(clone(result.trainingPlan), settled ? responses[1].plan : null)
      assert.equal(trainingPlan && trainingPlan.sessions[0].duration, settled ? '18分钟' : null)
      states.push({ phase, reportId: result.id, status: aiStatus, taskId: result.aiTaskId, duration: trainingPlan && trainingPlan.sessions[0].duration })
    }
    assertActiveReport('两请求已发出', false)
    requests[firstReply].success({ data: responses[firstReply] })
    await flush()
    assertActiveReport('收到第一次回调', firstReply === 1)
    requests[secondReply].success({ data: responses[secondReply] })
    await flush()
    assertActiveReport('收到第二次回调', true)

    page.confirmResult()
    const saved = h.storage.loadReportHistory()
    assert.equal(saved.length, 1)
    assert.equal(saved[0].id, newReportId)
    assert.equal(saved[0].aiTaskId, newRequest.data.taskId)
    assert.deepEqual(clone(saved[0].trainingPlan), responses[1].plan)
    t.diagnostic(JSON.stringify({
      requests: requests.map(({ data, aborts }, index) => ({ taskId: data.taskId, reportId: data.report.id, source: data.report.source,
        scores: data.report.scores.map(score => score.value), minutes: data.constraints.minutesPerSession, aborts,
        serviceStatus: responses[index].status, modelCalls: responses[index].calls })),
      responseOrder: [firstReply, secondReply].map(index => responses[index].taskId),
      states, saved: { count: saved.length, reportId: saved[0].id, taskId: saved[0].aiTaskId }
    }))
  })
}
test('TC18 清空缓存恢复初始状态；读取损坏历史不崩溃', () => {
  const h = harness(), page = h.page(); h.storage.saveReport({ ...createFallbackAnalysis(meta), confirmed: true }); page.onShow(); page.clearCache()
  assert.equal(page.data.status, 'idle'); assert.equal(h.storage.loadLastReport(), null); assert.equal(h.storage.loadReportHistory().length, 0)
  h.memory.set('bf_wechat_demo-user_history', { broken: true }); assert.equal(h.storage.loadReportHistory().length, 0)
})
test('TC19 账号本地资料与报告隔离', () => {
  const h = harness(); h.storage.saveReport({ ...createFallbackAnalysis(meta), confirmed: true }); h.storage.saveSession({ id: 'demo-admin', role: 'admin' })
  assert.equal(h.storage.loadReportHistory().length, 0)
  h.storage.saveSession({ id: 'demo-user', role: 'user' }); assert.equal(h.storage.loadReportHistory().length, 1)
})
test('TC20 存储写失败不显示已确认/保存成功', () => {
  const h = harness(), page = h.page(); page.setData({ result: createFallbackAnalysis(meta), aiStatus: 'unavailable' })
  h.wx.setStorageSync = () => { throw new Error('quota') }; page.confirmResult()
  assert.equal(page.data.result.confirmed, false); assert.match(h.toasts.at(-1), /保存失败/)
})

function fakeCloud() {
  const tables = { users: new Map(), banners: new Map(), assessments: new Map() }
  const context = { OPENID: 'openid-1' }
  const db = { collection(name) {
    const table = tables[name]
    const query = (filter = {}) => { let cap = Infinity; const api = { where(next) { return query(next) }, limit(n) { cap = n; return api }, orderBy() { return api }, async get() { return { data: [...table.values()].filter(row => Object.entries(filter).every(([key, value]) => row[key] === value)).slice(0, cap).map(clone) } }, doc(id) { return { async set({ data }) { table.set(id, { ...clone(data), _id: id }) }, async update({ data }) { table.set(id, { ...table.get(id), ...clone(data) }) } } } }; return api }
    return query()
  } }
  return { tables, context, sdk: { init() {}, DYNAMIC_CURRENT_ENV: 'test-env', getWXContext: () => context, database: () => db } }
}
test('TC21 云端不信任前端OPENID/管理员角色，缺身份拒绝', async () => {
  const cloud = fakeCloud(), load = loader({}, { 'wx-server-sdk': cloud.sdk })
  const sync = load(path.join(root, 'cloudfunctions/syncUser/index.js'))
  const result = await sync.main({ profile: { nickname: '测试', role: 'admin', _openid: 'forged' }, role: 'admin', OPENID: 'forged' })
  assert.equal(result.role, 'user'); assert.equal([...cloud.tables.users.values()][0]._openid, 'openid-1')
  const admin = load(path.join(root, 'cloudfunctions/adminListUsers/index.js'))
  assert.equal((await admin.main({ role: 'admin' })).code, 'forbidden')
  cloud.context.OPENID = ''
  const ai = load(path.join(root, 'cloudfunctions/generateTrainingPlan/index.js'))
  assert.equal((await ai.main({ report: createFallbackAnalysis(meta) })).code, 'unauthenticated')
})
test('TC22 云端重复保存幂等，历史仅返回当前微信账号', async () => {
  const cloud = fakeCloud(), load = loader({}, { 'wx-server-sdk': cloud.sdk })
  const save = load(path.join(root, 'cloudfunctions/saveAssessment/index.js'))
  const history = load(path.join(root, 'cloudfunctions/listHistory/index.js'))
  const report = { ...createFallbackAnalysis(meta), confirmed: true, video: { ...meta, path: 'not-persistent' } }
  await save.main({ report }); await save.main({ report }); assert.equal(cloud.tables.assessments.size, 1)
  assert.equal(JSON.stringify([...cloud.tables.assessments.values()]).includes('not-persistent'), false)
  assert.equal((await history.main()).history.length, 1)
  cloud.context.OPENID = 'openid-2'; assert.equal((await history.main()).history.length, 0)
})
test('TC23 原生页面完整选择→校验→AI→确认→缓存→重新进入闭环', async () => {
  const calls = []
  const h = harness((name, data) => { calls.push(name); return Promise.resolve(name === 'generateTrainingPlan' ? { ok: true, plan } : { ok: true }) })
  h.wx.chooseVideo = options => options.success(file)
  const page = h.page(); page.chooseVideo(); await flush()
  assert.equal(page.data.status, 'success'); assert.equal(page.data.aiStatus, 'success')
  assert.equal(h.storage.loadLastReport(), null)
  page.confirmResult(); await flush()
  assert.equal(h.storage.loadReportHistory().length, 1); assert.match(page.data.cloudMessage, /云端均已保存/)
  assert.equal(calls.filter(name => name === 'generateTrainingPlan').length, 1)
  const restored = h.page(); restored.onShow(); assert.equal(restored.data.restored, true); assert.equal(restored.data.trainingPlan.sessions.length, 2)
})
test('TC23A cloud-v2 正常入口编辑→生成→确认→恢复保留任务与V2计划（模拟云响应）', async () => {
  const calls = []
  const modelPlan = {
    disposition: 'recommend', summary: '合成样例优先练习回位恢复', priority: '回位恢复', weeklyGoal: '每周3天，每次25分钟',
    sessions: ['前后回位', '左右回位'].map(name => ({ name, duration: '25分钟', sets: '2组', rest: '休息已计入步骤时间', steps: ['热身：原地关节活动（5分钟）', '小步移动后回到起点（15分钟）', '慢走整理（5分钟）'] })),
    safety: '不适时立即停止', evidence: ['score:timing', 'score:chain', 'score:recovery'], limitations: ['仅基于合成样例，未分析视频']
  }
  let modelCalls = 0
  const h = harness(async (name, data) => {
    calls.push({ name, data: clone(data) })
    if (name === 'generateTrainingPlanV2') return generateTrainingPlan(data, {
      settings: settingsFromCloudEnv({ EXP8_AI_API_KEY: 'test-only' }),
      async transport() { modelCalls += 1; return { ...response(JSON.stringify(modelPlan)), model: 'fixture-model' } }
    })
    assert.equal(name, 'saveAssessment')
    return { ok: true }
  }, { trainingPlanMode: 'cloud-v2' })
  h.wx.chooseVideo = options => options.success(file)
  h.wx.chooseMessageFile = options => options.success({ tempFiles: [{ path: 'fixture.json', size: 512 }] })
  h.wx.getFileSystemManager = () => ({ readFile: options => options.success({ data: JSON.stringify(require('../exp8/course-fixture.json')) }) })
  const page = h.page(); page.onShow(); page.chooseVideo(); await flush()
  assert.equal(page.data.trainingMode, 'cloud-v2')
  assert.equal(page.data.status, 'success'); assert.equal(page.data.aiStatus, 'idle')
  assert.equal(calls.length, 0)
  page.importPoseJson()
  assert.equal(page.data.result.source, 'course-fixture')
  page.editConstraint({ currentTarget: { dataset: { field: 'minutesPerSession' } }, detail: { value: '25' } })
  page.retryAi(); await flush()
  assert.equal(modelCalls, 1); assert.equal(page.data.aiStatus, 'success')
  assert.equal(page.data.trainingPlan.schemaVersion, 2)
  assert.equal(page.data.trainingPlan.priority, '回位恢复')
  assert.equal(page.data.result.aiModel, 'fixture-model')
  const request = calls[0].data, taskId = page.data.result.aiTaskId
  assert.equal(request.taskId, taskId)
  assert.equal(request.report.id, page.data.result.id)
  assert.equal(request.constraints.minutesPerSession, 25)
  assert.equal(h.storage.loadLastReport(), null)
  page.confirmResult(); page.confirmResult(); await flush()
  assert.deepEqual(calls.map(call => call.name), ['generateTrainingPlanV2', 'saveAssessment'])
  assert.equal(h.storage.loadReportHistory().length, 1)
  assert.match(page.data.cloudMessage, /云端均已保存/)
  const restored = h.page(); restored.onShow()
  assert.equal(restored.data.trainingMode, 'cloud-v2'); assert.equal(restored.data.restored, true)
  assert.equal(restored.data.result.aiTaskId, taskId)
  assert.equal(restored.data.trainingPlan.schemaVersion, 2)
  assert.deepEqual(clone(restored.data.result.trainingPlan), clone(h.storage.loadLastReport().trainingPlan))
})
test('TC24 原生页面导入非法姿态JSON不覆盖当前报告', () => {
  const h = harness(), page = h.page(), report = createFallbackAnalysis(meta)
  page.setData({ result: report })
  h.wx.chooseMessageFile = options => options.success({ tempFiles: [{ size: 100, path: 'input.json' }] })
  h.wx.getFileSystemManager = () => ({ readFile: options => options.success({ data: '{invalid}' }) })
  page.importPoseJson(); assert.equal(page.data.result.id, report.id); assert.match(page.data.error, /不合法/)
})
test('TC25 样例格式JSON即使误填高置信度仍保持演示来源', () => {
  const sample = { ...pose, _notice: '演示样例', confidence: 0.99 }
  const result = normalizeShuttlePoseReview(sample, meta)
  assert.equal(result.source, 'demo'); assert.equal(result.confidence, 0)
})
test('TC26 页面AI失败保留当前报告并允许确认规则建议', async () => {
  const h = harness(() => Promise.reject(Object.assign(new Error('not configured'), { code: 'cloud-not-configured' }))), page = h.page(), report = createFallbackAnalysis(meta)
  page.setData({ status: 'success', result: report }); page.requestAiPlan(report); await flush()
  assert.equal(page.data.aiStatusLabel, '未配置 AI'); assert.equal(page.data.result.id, report.id)
  page.confirmResult(); assert.equal(h.storage.loadLastReport().confirmed, true)
})
