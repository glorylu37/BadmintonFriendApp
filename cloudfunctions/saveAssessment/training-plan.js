function nonempty(value) { return typeof value === 'string' && value.trim().length > 0 && value.length <= 2000 }
const EVIDENCE_LABELS = {
  'score:timing': '击球时机的测评依据',
  'score:chain': '发力链的测评依据',
  'score:recovery': '回位恢复的测评依据',
  'demo:sample': '固定演示指标'
}
function textList(items, max) {
  return Array.isArray(items) && items.length > 0 && items.length <= max && items.every(nonempty)
}
function validSessions(sessions, max) {
  return Array.isArray(sessions) && sessions.length >= 2 && sessions.length <= max &&
    sessions.every(item => item && ['name', 'duration', 'sets', 'rest'].every(key => nonempty(item[key])) && textList(item.steps, 8))
}
function validPlan(plan) {
  if (!plan || !['summary', 'priority', 'safety'].every(key => nonempty(plan[key]))) return false
  if (plan.schemaVersion === 2) {
    return nonempty(plan.weeklyGoal) && validSessions(plan.sessions, 3) &&
      plan.sessions.every(session => {
        const duration = /^(\d+(?:\.\d+)?)分钟$/.exec(session.duration)
        return duration && Number(duration[1]) > 0 && Number(duration[1]) <= 120
      }) &&
      textList(plan.evidence, 12) && new Set(plan.evidence).size === plan.evidence.length &&
      textList(plan.limitations, 12)
  }
  return !!(nonempty(plan.evidence) && validSessions(plan.sessions, 4) &&
    Array.isArray(plan.weeklyPlan) && plan.weeklyPlan.length >= 3 && plan.weeklyPlan.length <= 5 && plan.weeklyPlan.every(item => item && nonempty(item.day) && nonempty(item.focus) && Number.isFinite(item.minutes) && item.minutes > 0 && item.minutes <= 60))
}
function decoratePlan(plan) {
  if (!validPlan(plan)) return null
  const evidenceText = plan.schemaVersion === 2
    ? plan.evidence.map(item => EVIDENCE_LABELS[item] || item).join('、')
    : plan.evidence
  return { ...plan, evidenceText, sessions: plan.sessions.map(item => ({ ...item, stepsText: item.steps.join('；') })) }
}
module.exports = { validPlan, decoratePlan }
