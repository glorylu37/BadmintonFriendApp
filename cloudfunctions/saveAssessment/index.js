const cloud = require('wx-server-sdk')
const { createHash } = require('node:crypto')
const { validPlan } = require('./training-plan')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
exports.main = async (event = {}) => {
  const openid = cloud.getWXContext().OPENID, report = event.report
  if (!openid) return { ok: false, code: 'unauthenticated' }
  if (!report || !report.confirmed || typeof report.id !== 'string' || report.id.length > 100 || !report.id || !Array.isArray(report.scores) || report.scores.length !== 3 || !report.scores.every(item => item && typeof item.name === 'string' && Number.isFinite(item.value) && item.value >= 0 && item.value <= 100) || !Number.isFinite(report.confidence) || report.confidence < 0 || report.confidence > 1) return { ok: false, code: 'invalid-report' }
  const id = `r-${createHash('sha256').update(`${openid}:${report.id}`).digest('hex').slice(0, 48)}`
  const video = report.video || {}
  const plan = validPlan(report.trainingPlan) ? report.trainingPlan : null
  const data = { id: report.id, _openid: openid, video: { name: String(video.name || '').slice(0, 100), size: Number(video.size) || 0, duration: Number(video.duration) || 0 }, scores: report.scores.map(item => ({ name: item.name.slice(0, 50), value: item.value, issue: String(item.issue || '').slice(0, 500), evidence: String(item.evidence || '').slice(0, 1000) })), confidence: report.confidence, tags: (Array.isArray(report.tags) ? report.tags : []).map(x => String(x).slice(0, 60)).slice(0, 8), level: String(report.level || '待测评').slice(0, 50), source: String(report.source || 'unknown').slice(0, 60), sourceLabel: String(report.sourceLabel || '').slice(0, 100), basis: String(report.basis || '').slice(0, 1000), advice: String(report.advice || '').slice(0, 2000), limitations: (Array.isArray(report.limitations) ? report.limitations : []).slice(0, 5).map(String), confirmed: true, trainingPlan: plan, aiStatus: plan ? 'success' : 'unavailable', createdAt: /^\d{4}-\d{2}-\d{2}T/.test(report.createdAt) ? String(report.createdAt).slice(0, 30) : new Date().toISOString(), confirmedAt: new Date().toISOString() }
  try { await cloud.database().collection('assessments').doc(id).set({ data }); return { ok: true, id } }
  catch (error) { console.warn('[羽友][saveAssessment] database-failed'); return { ok: false, code: 'database-unavailable' } }
}
