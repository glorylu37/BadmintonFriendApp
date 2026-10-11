const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
exports.main = async () => {
  const openid = cloud.getWXContext().OPENID
  if (!openid) return { ok: false, code: 'unauthenticated' }
  try { const result = await cloud.database().collection('assessments').where({ _openid: openid, confirmed: true }).orderBy('createdAt', 'desc').limit(30).get(); return { ok: true, history: result.data } }
  catch (error) { console.warn('[羽友][listHistory] database-failed'); return { ok: false, code: 'database-unavailable' } }
}
