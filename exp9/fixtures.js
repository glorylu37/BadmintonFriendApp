'use strict'

const labels = ['击球时机', '发力链', '回位恢复']

function validPlan(input) {
  const scores = input.report.scores
  const priority = labels.slice().sort((a, b) => scores.find(x => x.name === a).value - scores.find(x => x.name === b).value)[0]
  const minutes = input.constraints.minutesPerSession
  const warmup = Math.min(5, Math.floor(minutes / 4))
  const main = minutes - warmup * 2
  return {
    schemaVersion: 2, disposition: 'recommend', summary: `优先安排${priority}基础练习`, priority,
    weeklyGoal: `每周${input.constraints.daysPerWeek}天，轮换以下低强度方案`,
    sessions: ['基础活动', '动作分解'].map(name => ({
      name, duration: `${minutes}分钟`, sets: '1组', rest: '休息已包含在步骤时间内',
      steps: [`低强度热身（${warmup}分钟）`, `徒手小幅动作练习并按需休息（${main}分钟）`, `慢走整理（${warmup}分钟）`]
    })),
    safety: '出现不适立即停止，并咨询专业人员。',
    evidence: ['score:timing', 'score:chain', 'score:recovery'], limitations: ['仅基于合成结构化依据，未观看或分析视频。']
  }
}

function completion(plan, model = 'exp9-offline-fixture') {
  return { model, choices: [{ message: { content: typeof plan === 'string' ? plan : JSON.stringify(plan) }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 100, completion_tokens: 100, total_tokens: 200 } }
}

function fixtureTransport(item) {
  let calls = 0
  return async () => {
    calls++
    if (item.fixture === 'none') throw new Error('unexpected-model-call')
    if (item.fixture === 'timeout') throw new Error('ai-timeout')
    if (item.fixture === 'invalid-then-valid' && calls === 1) return completion('this is not JSON')
    const plan = validPlan(item.input)
    if (item.fixture === 'unsupported-observation') plan.summary = '从视频分析发现你的膝关节轨迹异常，应强化回位恢复'
    if (item.fixture === 'unavailable-equipment' && calls === 1) plan.sessions[0].steps[1] = '手握球拍在标准羽毛球场完成六点步法（10分钟）'
    if (item.fixture === 'over-budget-steps' && calls === 1) plan.sessions[0].steps = ['热身（5分钟）', '徒手步法（20分钟）', '整理（5分钟）']
    return completion(plan, item.group === 'injected' ? 'exp9-injected-fixture' : 'exp9-offline-fixture')
  }
}

module.exports = { validPlan, completion, fixtureTransport }
