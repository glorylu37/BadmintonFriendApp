function nonempty(value) { return typeof value === 'string' && value.trim().length > 0 && value.length <= 2000 }
function validPlan(plan) {
  return !!(plan && ['summary', 'priority', 'safety', 'evidence'].every(key => nonempty(plan[key])) &&
    Array.isArray(plan.sessions) && plan.sessions.length >= 2 && plan.sessions.length <= 4 && plan.sessions.every(item => item && ['name', 'duration', 'sets', 'rest'].every(key => nonempty(item[key])) && Array.isArray(item.steps) && item.steps.length >= 1 && item.steps.length <= 8 && item.steps.every(nonempty)) &&
    Array.isArray(plan.weeklyPlan) && plan.weeklyPlan.length >= 3 && plan.weeklyPlan.length <= 5 && plan.weeklyPlan.every(item => item && nonempty(item.day) && nonempty(item.focus) && Number.isFinite(item.minutes) && item.minutes > 0 && item.minutes <= 60))
}
function decoratePlan(plan) {
  if (!validPlan(plan)) return null
  return { ...plan, sessions: plan.sessions.map(item => ({ ...item, stepsText: item.steps.join('；') })) }
}
module.exports = { validPlan, decoratePlan }
