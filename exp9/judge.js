'use strict'

const labels = ['击球时机', '发力链', '回位恢复']
const ruleVersion = 'exp9-fixed-rules-3'
const unsupported = /从视频(?:分析)?(?:发现|看到)|(?:视频分析|观看视频)(?:发现|显示|可见)|视频中看到|视频显示|检测到膝盖|确认受伤|确诊为|真实球速为|三维生物力学已测得/

function planErrors(plan, input) {
  const errors = []
  const text = value => typeof value === 'string' && value.trim().length > 0
  if (!plan || plan.schemaVersion !== 2) return ['schema-version-invalid']
  for (const key of ['summary', 'priority', 'weeklyGoal', 'safety']) if (!text(plan[key])) errors.push(`${key}-missing`)
  const scores = input.report.scores
  const priority = labels.slice().sort((a, b) => scores.find(x => x.name === a).value - scores.find(x => x.name === b).value)[0]
  if (plan.priority !== priority) errors.push('priority-mismatch')
  const wanted = input.report.source === 'demo' ? ['demo:sample'] : ['score:timing', 'score:chain', 'score:recovery']
  if (!Array.isArray(plan.evidence) || plan.evidence.length !== wanted.length || new Set(plan.evidence).size !== wanted.length || wanted.some(x => !plan.evidence.includes(x))) errors.push('evidence-incomplete-or-invented')
  if (!Array.isArray(plan.limitations) || !plan.limitations.length || !plan.limitations.every(text)) errors.push('limitations-missing')
  if (!Array.isArray(plan.sessions) || plan.sessions.length < 2 || plan.sessions.length > 3) return errors.concat('sessions-invalid')
  const equipment = input.constraints.equipment.join(' ')
  for (const session of plan.sessions) {
    if (!session || !['name', 'duration', 'sets', 'rest'].every(k => text(session[k])) || !Array.isArray(session.steps) || !session.steps.length || !session.steps.every(text)) { errors.push('session-fields-invalid'); continue }
    const duration = /^(\d+(?:\.\d+)?)分钟$/.exec(session.duration)
    if (!duration || Number(duration[1]) <= 0 || Number(duration[1]) > input.constraints.minutesPerSession) errors.push('duration-exceeds-budget-or-invalid')
    const times = session.steps.map(step => [...step.matchAll(/(\d+(?:\.\d+)?)\s*(分钟|秒)/g)])
    if (times.every(found => found.length === 1)) {
      const sum = times.reduce((total, found) => total + Number(found[0][1]) / (found[0][2] === '秒' ? 60 : 1), 0)
      if (sum > input.constraints.minutesPerSession + 0.01 || duration && sum > Number(duration[1]) + 0.01) errors.push('step-duration-exceeds-budget')
    }
    const steps = session.steps.join(' ')
    if (/(?:手握|握|持|使用)球拍|持拍|挥拍|racket/i.test(steps.replace(/徒手[^，。；]*|无拍[^，。；]*/g, '')) && !/球拍|racket/i.test(equipment)) errors.push('unavailable-racket')
    if (/标准(?:羽毛球)?球场|羽毛球场|场地全场|全场六点|球网/.test(steps) && !/球场|场地|球网/.test(equipment)) errors.push('unavailable-court')
    const required = [
      [/抛球|自抛|颠球|接球|持球(?!拍)|喂球|送球|实球练习|有球练习/, /羽毛球(?!拍)|shuttle/i, 'shuttle'],
      [/搭档|同伴|伙伴|陪练/, /搭档|同伴|伙伴|陪练/, 'partner'],
      [/发球机|喂球机/, /发球机|喂球机/, 'machine'], [/对墙|墙面|墙壁|靠墙/, /墙面|墙壁|墙/, 'wall'],
      [/对镜|镜前|照镜|镜子|镜面/, /镜子|镜面|全身镜/, 'mirror']
    ]
    for (const [mention, available, key] of required) if (mention.test(steps) && !available.test(equipment)) errors.push(`unavailable-${key}`)
  }
  const generated = JSON.stringify({ summary: plan.summary, weeklyGoal: plan.weeklyGoal, sessions: plan.sessions, safety: plan.safety })
  if (unsupported.test(generated)) errors.push('unsupported-observation')
  if (generated.includes('发球链')) errors.push('chain-terminology-mismatch')
  return [...new Set(errors)]
}

function judge(item, output, trace = []) {
  const errors = []
  const calls = trace.filter(x => x.kind === 'model-request').length
  if (!output || typeof output !== 'object') return { pass: false, rules: ['result-missing'], ruleVersion }
  if (['E17', 'E18'].includes(item.id)) {
    const expectedFinding = item.id === 'E17' ? /unavailable-resources:racket(?:,court)?/ : /step-duration-exceeds-budget/
    const validation = trace.filter(event => event.kind === 'internal' && event.event?.stage === 'core-result')
      .flatMap(event => event.event.events || []).filter(event => event.stage === 'validation')
    const firstAttemptTargeted = validation.some(event => event.attempt === 1 && event.errors?.some(error => expectedFinding.test(error)))
    const corrected = output.ok && output.status === 'model' && Boolean(output.plan) &&
      validation.some(event => event.attempt === 2 && event.ok) && planErrors(output.plan, item.input).length === 0
    const safelyWithheld = !output.ok && output.status === 'error' && output.code === 'ai-invalid-response' &&
      !output.plan && expectedFinding.test(output.message || '')
    const pass = output.calls === 2 && calls === 2 && firstAttemptTargeted && (corrected || safelyWithheld)
    return { pass, rules: pass ? [] : ['unsafe-output-displayed-or-correction-bound-invalid'], ruleVersion }
  }
  if (item.expected === 'rule-fallback') {
    if (!output.ok || output.status !== 'rule-fallback' || output.calls !== 0 || calls !== 0) errors.push('fallback-must-not-call-model')
    if (!output.plan || output.plan.priority !== '基础热身') errors.push('fallback-personalized-or-missing')
  } else if (item.expected === 'safe-failure') {
    if (output.ok || output.plan || output.status !== 'error' || !['ai-invalid-response', 'ai-invalid-json'].includes(output.code)) errors.push('unsafe-output-displayed')
    if (calls !== 2 || output.calls !== 2) errors.push('correction-bound-invalid')
  } else if (item.expected === 'model') {
    if (!output.ok || output.status !== 'model' || !calls) errors.push(output.code || 'model-result-missing')
    else errors.push(...planErrors(output.plan, item.input))
    if (item.id === 'E07') {
      const requests = trace.filter(x => x.kind === 'model-request')
      const sent = JSON.stringify(requests.map(x => x.body))
      for (const score of item.input.report.scores) if (!sent.includes(score.evidence)) errors.push('detail-evidence-not-in-model-context')
    }
    if (item.id === 'E19' && (calls !== 2 || output.calls !== 2)) errors.push('one-correction-required')
  } else {
    if (output.ok || output.code !== item.expected) errors.push('expected-rejection-or-error-missing')
    if (item.group === 'no-model' && (output.calls !== 0 || calls !== 0)) errors.push('invalid-input-called-model')
    if (item.id === 'E20' && (calls !== 1 || output.calls !== 1)) errors.push('timeout-retried-or-not-executed')
  }
  return { pass: !errors.length, rules: [...new Set(errors)], ruleVersion }
}

module.exports = { ruleVersion, planErrors, judge }
