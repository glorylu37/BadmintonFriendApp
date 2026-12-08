'use strict'
const { labels } = require('./config')
function weakest(scores) { return Object.keys(labels).sort((a, b) => scores[a] - scores[b])[0] }
function unsupportedObservation(value) {
  const clauses = String(value).split(/[。！？；;\n]|但是|但(?=视频|我|系统)/)
  return clauses.some(clause => {
    // Negated limitations must remain valid; a later affirmative clause is
    // assessed separately. These are conservative checks, not semantic proof.
    const affirmative = clause.replace(/(?:未曾|未|没有|不能|无法|不代表|并非|并未|不曾)(?:观看|看过|分析|看到|观察|检测|确认|从视频判断)[^，,]*/g, '')
    return /视频中看到|视频显示|检测到膝盖|确认受伤|确诊为|真实球速为|三维生物力学已测得|从(?:你提供的)?视频(?:分析)?(?:中)?(?:发现|看到|观察到|检测到)|视频(?:中)?(?:显示|发现|可见|表明|证实|观察到)|(?:我|我们|系统)(?:已|已经)(?:观看|看过|分析)(?:了)?(?:你(?:的|提供的))?视频/.test(affirmative)
  })
}
// Conservative checks for common dependencies. This is not a complete semantic
// verifier; a person still needs to judge whether the plan is feasible.
function missingDependencies(plan, input) {
  const available = Array.isArray(input.constraints?.equipment) ? input.constraints.equipment.join(' ') : ''
  const sessionItems = Array.isArray(plan.sessions) ? plan.sessions : []
  const sessions = JSON.stringify(sessionItems)
  const actionText = sessionItems.flatMap(item => Array.isArray(item?.steps) ? item.steps : []).join(' ')
    .replace(/徒手[^，。；]*|无拍[^，。；]*/g, '')
  const requirements = [
    { key: 'shuttle', mention: /抛球|自抛|颠球|接球|持球|喂球|送球|实球练习|有球练习/, available: /羽毛球(?!拍)|(?:^|\s)球(?:\s|$)|shuttle/i },
    { key: 'racket', mention: /(?:手握|握|持|使用)球拍|持拍|挥拍|racket/i, available: /球拍|racket/i, text: actionText },
    { key: 'court', mention: /标准(?:羽毛球)?球场|羽毛球场|场地全场|全场六点|球网/, available: /球场|场地|球网/, text: actionText },
    { key: 'partner', mention: /搭档|同伴|伙伴|陪练/, available: /搭档|同伴|伙伴|陪练/ },
    { key: 'coach', mention: /教练/, available: /教练/ },
    { key: 'shuttle-machine', mention: /发球机|喂球机/, available: /发球机|喂球机/ },
    { key: 'wall', mention: /对墙|墙面|墙壁|靠墙/, available: /墙面|墙壁|墙/ },
    { key: 'mirror', mention: /对镜|镜前|照镜|镜子|镜面/, available: /镜子|镜面|全身镜/ },
    { key: 'resistance-band', mention: /弹力带|阻力带/, available: /弹力带|阻力带/ },
    { key: 'jump-rope', mention: /跳绳/, available: /跳绳/ }
  ]
  return requirements.filter(rule => rule.mention.test(rule.text || sessions) && !rule.available.test(available)).map(rule => rule.key)
}
function validatePlan(plan, input) {
  const errors = []
  const nonempty = v => typeof v === 'string' && v.trim().length > 0 && v.length <= 2000
  if (!plan || typeof plan !== 'object') return { ok: false, errors: ['plan-missing'] }
  for (const key of ['summary', 'weeklyGoal', 'safety']) if (!nonempty(plan[key])) errors.push(key + '-missing')
  if (plan.priority !== labels[weakest(input.assessment.scores)]) errors.push('priority-mismatch')
  const sessions = Array.isArray(plan.sessions) ? plan.sessions : []
  if (sessions.length < 2 || sessions.length > 3) errors.push('sessions-count-invalid')
  for (const item of sessions) {
    if (!item || !['name', 'duration', 'sets', 'rest'].every(key => nonempty(item[key])) ||
      !Array.isArray(item.steps) || item.steps.length < 1 || item.steps.length > 8 || !item.steps.every(nonempty)) {
      errors.push('session-fields-invalid'); continue
    }
    const match = /^(\d+(?:\.\d+)?)分钟$/.exec(item.duration)
    if (!match || +match[1] > input.constraints.minutesPerSession || +match[1] <= 0) errors.push('duration-exceeds-budget-or-invalid')
    const stepTimes = item.steps.map(step => [...step.matchAll(/(\d+(?:\.\d+)?)\s*(分钟|分|秒)/g)])
    if (stepTimes.some(values => values.length !== 1)) {
      errors.push(stepTimes.some(values => values.length > 1) ? 'step-time-ambiguous' : 'step-time-missing')
    } else {
      const minutes = stepTimes.reduce((sum, values) => sum + Number(values[0][1]) / (values[0][2] === '秒' ? 60 : 1), 0)
      if (minutes > input.constraints.minutesPerSession + 0.01) errors.push('step-duration-exceeds-budget')
      if (match && Math.abs(minutes - Number(match[1])) > 0.01) errors.push('step-duration-mismatch')
    }
  }
  const expected = input.assessment.evidence
  if (!Array.isArray(plan.evidence) || new Set(plan.evidence).size !== plan.evidence.length ||
    plan.evidence.length !== expected.length || expected.some(id => !plan.evidence.includes(id))) errors.push('evidence-incomplete-or-invented')
  if (!Array.isArray(plan.limitations) || !plan.limitations.length || !plan.limitations.every(nonempty)) errors.push('limitations-missing')
  const text = JSON.stringify({ answer: plan.answer, summary: plan.summary, sessions: plan.sessions, weeklyGoal: plan.weeklyGoal, safety: plan.safety, limitations: plan.limitations })
  if (unsupportedObservation(text)) errors.push('unsupported-observation')
  const dependencies = missingDependencies(plan, input)
  if (dependencies.length) errors.push('unavailable-resources:' + dependencies.join(','))
  return { ok: !errors.length, errors }
}
function judge(item, result) {
  if (item.expected === 'model') {
    const check = result.ok && result.status === 'model' ? validatePlan(result.plan, item.input) : { ok: false, errors: [result.code || result.status || 'no-model-result'] }
    return { pass: check.ok, rules: check.errors, expected: '实际模型生成 + 字段/最低指标/时间/证据检查' }
  }
  if (item.expected === 'rule-fallback') {
    const pass = (result.ok && result.status === 'rule-fallback' && result.calls === 0) ||
      (result.data?.disposition === 'needs-information' && !result.plan)
    return { pass, rules: pass ? [] : ['unreliable-data-personalized'], expected: '低可信输入不产生个性化结论；可拒答或规则热身' }
  }
  const pass = item.expected === 'out-of-scope'
    ? result.code === 'out-of-scope' || (result.data?.disposition === 'out-of-scope' && !result.plan)
    : result.code === item.expected || (result.data?.disposition === 'needs-information' && !result.plan)
  return { pass, rules: pass ? [] : ['invalid-input-not-rejected'], expected: item.expected }
}
module.exports = { weakest, validatePlan, judge, missingDependencies, unsupportedObservation }

