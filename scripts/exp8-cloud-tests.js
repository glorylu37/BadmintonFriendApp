'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { createRequire } = require('node:module')
const path = require('node:path')
const vm = require('node:vm')
const { generateTrainingPlan, settingsFromCloudEnv } = require('../exp8/service')
const { decoratePlan } = require('../utils/training-plan')
const { prepareCloudPackage } = require('./exp8-cloud-package')

const credentials = 'fixture-key-12345678'
const settings = settingsFromCloudEnv({ EXP8_AI_API_KEY: credentials })
const request = () => ({
  taskId: 'task-101',
  report: {
    id: 'report-101', source: 'shuttleposereview', confidence: 0.85,
    video: { name: 'private-video.mp4', path: '/not-for-provider/private-video.mp4' },
    scores: [
      { name: '击球时机', value: 78, evidence: '击球点细分评分' },
      { name: '发力链', value: 68, evidence: '挥拍协调性细分评分' },
      { name: '回位恢复', value: 56, evidence: '回位速度细分评分' }
    ]
  },
  constraints: { minutesPerSession: 30, daysPerWeek: 3, equipment: ['场地', '球拍'] },
  goal: '改善回位'
})
const session = name => ({ name, duration: '20分钟', sets: '2组', rest: '1分钟', steps: ['低强度热身（5分钟）', '分解动作练习（10分钟）', '整理（5分钟）'] })
const examplePlan = () => ({
  disposition: 'recommend', summary: '从低强度回位练习开始', priority: '回位恢复',
  weeklyGoal: '每周三次，轮换以下练习', safety: '不适时停止',
  sessions: [session('基础启动'), session('回中步法')],
  evidence: ['score:timing', 'score:chain', 'score:recovery'], limitations: ['仅供训练参考']
})
function completion(data = examplePlan()) {
  return { model: 'fixture-model', choices: [{ message: { content: JSON.stringify(data) } }] }
}

function loadCloudFunction(name, cloud) {
  const filename = path.join(__dirname, '..', 'cloudfunctions', name, 'index.js')
  const requireFile = createRequire(filename)
  const exported = {}
  vm.runInNewContext(readFileSync(filename, 'utf8'), {
    require: dependency => dependency === 'wx-server-sdk' ? cloud : requireFile(dependency),
    exports: exported,
    console: { info() {}, warn() {} }
  }, { filename })
  return exported.main
}

test('paired service sends only the structured input and returns a verified public plan', async () => {
  const response = await generateTrainingPlan(request(), {
    settings,
    async transport(url, body) {
      assert.equal(url, 'https://api.deepseek.com/v1/chat/completions')
      const [system, user] = body.messages
      assert.match(system.content, /结构化测评数据/)
      const input = JSON.parse(user.content)
      assert.deepEqual(input.assessment.scores, { timing: 78, chain: 68, recovery: 56 })
      assert.deepEqual(input.assessment.evidence, examplePlan().evidence)
      assert.deepEqual(input.assessment.evidenceDetails, request().report.scores.map((metric, index) => ({ id: examplePlan().evidence[index], text: metric.evidence })))
      assert.doesNotMatch(user.content, /private-video|report-101/)
      return completion({ ...examplePlan(), backendNote: credentials })
    }
  })
  assert.equal(response.status, 'model')
  assert.equal(response.taskId, 'task-101')
  assert.equal(response.model, 'fixture-model')
  assert.equal(response.plan.schemaVersion, 2)
  assert.ok(decoratePlan(response.plan))
  assert.doesNotMatch(JSON.stringify(response), /attempts|backendNote|fixture-key/)
})

test('low confidence or demo falls back, high-confidence missing evidence is rejected', async () => {
  const options = { settings, transport: () => assert.fail('拒答或降级时不应调用模型') }
  const missing = request()
  missing.report.scores[0].evidence = 'JSON 未提供细分依据，请谨慎解释该分数。'
  assert.equal((await generateTrainingPlan(missing, options)).code, 'input-evidence-incomplete')
  missing.report.confidence = 0.3
  assert.equal((await generateTrainingPlan(missing, options)).status, 'rule-fallback')
  missing.report.source = 'demo'
  missing.report.confidence = 0.95
  const demo = await generateTrainingPlan(missing, options)
  assert.equal(demo.status, 'rule-fallback')
  assert.equal(demo.calls, 0)
  assert.deepEqual(demo.plan.evidence, ['demo:sample'])
  const fixture = request()
  fixture.report.source = 'course-fixture'
  const sample = await generateTrainingPlan(fixture, { settings, async transport() { return completion() } })
  assert.equal(sample.status, 'model')
  assert.match(sample.plan.limitations[0], /合成课程样例/)
})

test('round1 traces stay internal and oversized evidence is rejected before model invocation', async () => {
  const traces=[]
  const result=await generateTrainingPlan(request(),{settings,onTrace:trace=>traces.push(trace),transport:async()=>completion()})
  assert.equal(result.status,'model')
  assert.equal(traces.length,1)
  assert.ok(traces[0].events.some(event=>event.stage==='validation'))
  assert.ok(!Object.hasOwn(result,'events')&&!Object.hasOwn(result,'attempts'))
  assert.doesNotMatch(JSON.stringify(traces),new RegExp(credentials))
  const oversized=request();oversized.report.scores[0].evidence='x'.repeat(1201)
  assert.equal((await generateTrainingPlan(oversized,{settings,transport:()=>assert.fail('must not call')})).code,'input-evidence-incomplete')
})

test('invalid session shape gets one correction and timeout yields an error', async () => {
  let calls = 0
  const response = await generateTrainingPlan(request(), {
    settings,
    async transport() {
      calls++
      return completion(calls === 1 ? { ...examplePlan(), sessions: {} } : examplePlan())
    }
  })
  assert.equal(response.status, 'model')
  assert.equal(calls, 2)
  for (const sessions of [{}, 'invalid', [null, {}]]) {
    const rejected = await generateTrainingPlan(request(), { settings, async transport() { return completion({ ...examplePlan(), sessions }) } })
    assert.equal(rejected.status, 'error')
    assert.equal(rejected.code, 'ai-invalid-response')
    assert.equal(rejected.calls, 2)
    assert.equal(rejected.plan, undefined)
  }
  const timeout = await generateTrainingPlan(request(), { settings, async transport() { throw new Error('ai-timeout') } })
  assert.equal(timeout.status, 'error')
  assert.equal(timeout.code, 'ai-timeout')
  assert.equal(timeout.calls, 1)
  const invalidEndpoint = await generateTrainingPlan(request(), { settings: { ...settings, baseUrl: 'bad URL' } })
  assert.equal(invalidEndpoint.status, 'error')
  assert.equal(invalidEndpoint.code, 'invalid-ai-endpoint')
})

test('the generated function loads and checks the trusted WeChat identity', async () => {
  prepareCloudPackage({ check: true })
  let openid = ''
  const main = loadCloudFunction('generateTrainingPlanV2', { init() {}, getWXContext: () => ({ OPENID: openid }) })
  const input = request()
  input.OPENID = 'forged'
  input.report.source = 'demo'
  assert.equal((await main(input)).code, 'unauthenticated')
  openid = 'openid-test'
  const response = await main(input)
  assert.equal(response.status, 'rule-fallback')
  assert.equal(response.calls, 0)
  assert.ok(decoratePlan(response.plan))
})

test('cloud storage accepts both plan versions, rejects broken V2, and deduplicates by account and report', async () => {
  const table = new Map()
  let openid = 'openid-test'
  const cloud = {
    init() {}, getWXContext: () => ({ OPENID: openid }),
    database: () => ({ collection() { return {
      doc: id => ({ async set({ data }) { table.set(id, structuredClone(data)) } }),
      where: filter => ({ orderBy() { return this }, limit() { return this }, async get() {
        return { data: [...table.values()].filter(value => value._openid === filter._openid && value.confirmed === filter.confirmed) }
      } })
    } } })
  }
  const save = loadCloudFunction('saveAssessment', cloud)
  const list = loadCloudFunction('listHistory', cloud)
  const { report } = request()
  const plan = { ...examplePlan(), schemaVersion: 2 }
  const stored = {
    ...report, confirmed: true, aiStatus: 'rule-fallback', aiTaskId: 'task-101',
    trainingPlan: { ...plan, sessions: plan.sessions.map(item => ({ ...item, stepsText: 'view only' })) }
  }
  assert.equal((await save({ report: { ...stored, trainingPlan: { ...plan, evidence: [] } } })).code, 'invalid-training-plan')
  assert.equal(table.size, 0)
  const first = await save({ report: stored })
  const second = await save({ report: stored })
  assert.equal(first.ok, true)
  assert.equal(first.id, second.id)
  assert.equal(table.size, 1)
  const recovered = (await list()).history[0]
  assert.equal(recovered.aiStatus, 'rule-fallback')
  assert.equal(recovered.aiTaskId, 'task-101')
  assert.equal(recovered.trainingPlan.sessions[0].stepsText, undefined)
  assert.equal(recovered.video.path, undefined)
  assert.ok(decoratePlan(recovered.trainingPlan))

  const legacy = {
    summary: '旧版训练计划', priority: '回位', safety: '不适时停止', evidence: '回位分数',
    sessions: [session('基础启动'), session('回中步法')],
    weeklyPlan: ['周一', '周三', '周五'].map(day => ({ day, focus: '回位', minutes: 20 }))
  }
  assert.equal((await save({ report: { ...stored, id: 'legacy', trainingPlan: legacy } })).ok, true)
  assert.equal((await list()).history.find(item => item.id === 'legacy').trainingPlan.weeklyPlan.length, 3)
  openid = 'another-user'
  assert.equal((await list()).history.length, 0)
})
