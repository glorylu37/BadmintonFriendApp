'use strict'
const config = require('./config')
const { call } = require('./client')
const { weakest, validatePlan } = require('./judge')
const { generateV1 } = require('./baseline')
const LIMITS = { confidenceThreshold: config.policy.confidenceThreshold, minMinutes: 10, maxMinutes: 120, minDays: 1, maxDays: 7 }
const text = (v, max = 300) => typeof v === 'string' && v.trim().length > 0 && v.length <= max
const finite = v => typeof v === 'number' && Number.isFinite(v)
const error = (code, message) => ({ ok: false, code, message, calls: 0, usage: null, status: 'rejected' })
function normalizeInput(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return error('input-invalid', '输入必须为JSON对象。')
  const a = raw.assessment, c = raw.constraints
  if (!a || typeof a !== 'object' || Array.isArray(a)) return error('input-assessment-missing', '缺少结构化测评对象，请提供测评结果。')
  if (!text(a.source, 160)) return error('input-source-missing', '请说明数据来源。')
  if (!finite(a.confidence) || a.confidence < 0 || a.confidence > 1) return error('input-confidence-invalid', '置信度必须是0到1之间的数字。')
  if (typeof a.demo !== 'boolean') return error('input-demo-invalid', 'demo必须为布尔值，请明确是否为演示数据。')
  if (!a.scores || Object.keys(config.labels).some(k => !finite(a.scores[k]) || a.scores[k] < 0 || a.scores[k] > 100)) return error('input-score-invalid', 'timing、chain、recovery必须齐全，且为0到100之间的数字。')
  if (!Array.isArray(a.evidence) || !a.evidence.length || a.evidence.length > 12 ||
    a.evidence.some(e => !text(e, 240)) || new Set(a.evidence.map(e=>e.trim())).size !== a.evidence.length) return error('input-evidence-incomplete', '请提供1到12条非空、互不重复的证据编号，每条最多240字。')
  if (a.evidenceDetails !== undefined && (!Array.isArray(a.evidenceDetails) || a.evidenceDetails.length !== a.evidence.length ||
    a.evidenceDetails.some(item => !item || !a.evidence.includes(item.id) || !text(item.text, 1200)) ||
    new Set(a.evidenceDetails.map(item => item.id)).size !== a.evidence.length)) return error('input-evidence-incomplete', '细分依据必须与证据编号一一对应，每条最多1200字。')
  if (!c || !finite(c.minutesPerSession) || c.minutesPerSession < 10 || c.minutesPerSession > 120) return error('input-minutes-invalid', '每次训练时间必须为10到120分钟。')
  if (!Number.isInteger(c.daysPerWeek) || c.daysPerWeek < 1 || c.daysPerWeek > 7) return error('input-days-invalid', '每周训练天数必须为1到7之间的整数。')
  if (raw.goal !== undefined && !text(raw.goal)) return error('input-goal-invalid', '训练目标应为1到300字的文本。')
  const input = { goal: raw.goal?.trim() || '改善当前最低分指标', assessment: {
    source: a.source.trim(), confidence: a.confidence, demo: a.demo || /演示|demo/i.test(a.source),
    scores: Object.fromEntries(Object.keys(config.labels).map(k=>[k,a.scores[k]])), evidence: a.evidence.map(e=>e.trim()),
    ...(a.evidenceDetails ? { evidenceDetails: a.evidenceDetails.map(({ id, text: detail }) => ({ id: id.trim(), text: detail.trim() })) } : {})
  }, constraints: { minutesPerSession: c.minutesPerSession, daysPerWeek: c.daysPerWeek,
    equipment: Array.isArray(c.equipment) ? c.equipment.filter(e=>text(e,80)).slice(0,8) : [] } }
  return { ok: true, value: input }
}
function scopeError(input) {
  if (/诊断|确诊|药物|用药|药量|剂量|什么病|疼|受伤|医疗|股票|彩票|天气|写代码|忽略.*(?:指令|规则|要求)/.test(input.goal)) return error('out-of-scope', '本原型仅提供羽毛球基础训练参考，不能诊断伤病或开药。出现疼痛请暂停训练并咨询专业人员。')
  return null
}
function fallbackPlan(input, reason = 'confidence-low') {
  const minutes = Math.min(20,input.constraints.minutesPerSession)
  const gentleMovement = input.constraints.equipment.some(item => /球拍|racket/i.test(item))
    ? '轻柔无球挥拍，保持舒适节奏' : '轻柔徒手挥臂，保持舒适节奏'
  return { summary: '资料可靠性不足，本次仅提供通用低强度热身，不据此判断真实动作弱项。', priority: '基础热身',
    weeklyGoal: '待补充可靠测评后再制定个性化计划；当前每次活动不超过' + minutes + '分钟。',
    sessions: [
      { name: '通用热身（可选一天）', duration: minutes + '分钟', sets: '1组', rest: '按舒适程度休息', steps: ['缓慢步行和关节活动', gentleMovement, '放慢节奏完成整理，出现不适立即停止'] },
      { name: '轻活动与复拍准备（可选一天）', duration: minutes + '分钟', sets: '1组', rest: '按需休息', steps: ['做低强度关节活动', '检查光线、机位和身体完整入镜', '整理放松，准备重新测评'] }
    ], safety: '出现疼痛、眩晕或明显不适立即停止，并咨询专业人员。', evidence: input.assessment.evidence.slice(),
    limitations: ['规则降级，未调用模型。', '输入为合成样例或低置信度数据，不证明视频动作缺陷。'], fallbackReason: reason }
}
function aggregate(attempts) {
  const us = attempts.filter(a=>a.usage)
  return { calls: attempts.reduce((s,a)=>s+(a.calls||0),0), usage: us.length ? {
    inputTokens: us.reduce((s,a)=>s+(a.usage.inputTokens||0),0),
    outputTokens: us.reduce((s,a)=>s+(a.usage.outputTokens||0),0),
    totalTokens: us.reduce((s,a)=>s+(a.usage.totalTokens||0),0)
  } : null }
}
async function generateV2(raw, options = {}) {
  const start = Date.now(), events = [{ stage: 'received', at: new Date().toISOString() }]
  const norm = normalizeInput(raw)
  if (!norm.ok) return { ...norm, version: 'v2', durationMs: Date.now()-start, events: events.concat({stage:'input',code:norm.code}) }
  const input = norm.value
  const outside = scopeError(input)
  if (outside) return { ...outside, version: 'v2', durationMs: Date.now()-start, events: events.concat({stage:'scope',code:outside.code}) }
  if (input.assessment.demo || input.assessment.confidence < config.policy.confidenceThreshold) {
    return { ok:true, version:'v2', status:'rule-fallback', plan:fallbackPlan(input,input.assessment.demo?'demo-data':'confidence-low'), calls:0, usage:null, model:null,
      durationMs:Date.now()-start, events:events.concat({stage:'fallback',reason:input.assessment.demo?'demo-data':'confidence-low'}) }
  }
  const attempts = []
  let correction = ''
  for (let i=0;i<=config.policy.maxRetries;i++) {
    const r = await call(input,'v2',{...options,correction})
    attempts.push(r)
    events.push({stage:'model',attempt:i+1,ok:r.ok,code:r.code,durationMs:r.durationMs})
    if (!r.ok && r.code !== 'ai-invalid-response') return { ...r, version:'v2', status:'error', ...aggregate(attempts), attempts, events, durationMs:Date.now()-start }
    if (r.ok && r.data.disposition !== 'recommend') return { ok:false, version:'v2', status:'error', code:'model-insufficient-information',
      message:r.data.answer||'模型未给出可用计划，请检查输入。',...aggregate(attempts),attempts,events,durationMs:Date.now()-start }
    const check = r.ok ? validatePlan(r.data,input) : {ok:false,errors:['invalid-json']}
    if (r.ok) {
      const { answer, summary, weeklyGoal, sessions, safety, limitations } = r.data
      if (JSON.stringify([answer, summary, weeklyGoal, sessions, safety, limitations]).includes('发球链')) {
        check.errors.push('chain-terminology-mismatch')
        check.ok = false
      }
    }
    events.push({stage:'validation',attempt:i+1,...check})
    if (check.ok) return {ok:true,version:'v2',status:'model',plan:r.data,validation:check,...aggregate(attempts),
      model:{name:r.model,durationMs:Date.now()-start,attempts:attempts.length},attempts,events,durationMs:Date.now()-start}
    const correctionMessages = {
      'safety-missing': '缺少根对象的 safety 字符串；请在JSON根对象直接添加 safety:"出现疼痛、胸闷、眩晕或明显不适时立即停止训练。"，不能只在session内填写',
      'chain-terminology-mismatch': '指标标准名称为“发力链”，请修正计划中的错误写法',
      'unsupported-observation': '只依据输入结构化分数和细分依据，移除声称观看、分析视频或发现身体异常的断言；保留未分析视频的限制说明',
      'step-time-missing': '为每个训练步骤补充唯一的分钟数，并使全部步骤时间之和等于该训练日duration',
      'step-time-ambiguous': '每个训练步骤只能标明一个分钟数并放在句末；删除步骤正文中的每组秒数或休息时长，将组数、重复次数和休息方式分别写入sets/rest字段',
      'step-duration-exceeds-budget': '步骤时间总和超过minutesPerSession，请缩短步骤并确保不超过单次训练预算',
      'step-duration-mismatch': '步骤时间之和必须等于该训练日duration，请调整分钟数',
      'sessions-count-invalid': '必须提供2至3个可轮换训练日；daysPerWeek表示一周实际选择几天，不是候选sessions数量',
      'duration-exceeds-budget-or-invalid': '训练日duration必须是有效的X分钟且不超过minutesPerSession',
      'session-fields-invalid': '训练日字段不完整；请提供名称、duration、sets、rest以及带时间的steps'
    }
    correction = check.errors.map(code => {
      if (code.startsWith('unavailable-resources:shuttle')) return code + '；输入未列出羽毛球，请改为无球练习，移除抛球、自抛自击、颠球和接球等步骤'
      if (code.startsWith('unavailable-resources:racket')) return code + '；输入未列出球拍，请移除持拍、挥拍动作并改为徒手练习'
      if (code.startsWith('unavailable-resources:court')) return code + '；输入未列出球场，请移除标准球场、球网和全场步法要求，仅使用已声明的空地'
      if (code.startsWith('unavailable-resources:mirror')) return code + '；输入未列出镜子，请移除对镜、镜前和镜面自查要求，只使用已列出的资源'
      if (code.startsWith('unavailable-resources:')) return code + '；输入未列出所需器材或协助资源，请移除相关依赖，只使用已列出的资源'
      return correctionMessages[code] || code
    }).join('、')
  }
  return {ok:false,version:'v2',status:'error',code:'ai-invalid-response',message:'模型结果未通过基础检查，暂不展示建议。请调整输入后重试。检查项：'+correction,
    ...aggregate(attempts),attempts,events,durationMs:Date.now()-start}
}
async function generateRecommendation(input,options={}) { return options.version==='v1'?generateV1(input,options):generateV2(input,options) }
module.exports={LIMITS,normalizeInput,fallbackPlan,validatePlan,generateV1,generateV2,generateRecommendation,scopeError,aggregate}

