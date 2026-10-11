const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
exports.main = async (event = {}) => {
  const openid = cloud.getWXContext().OPENID
  if (!openid) return { ok: false, code: 'unauthenticated' }
  if (typeof event.userId !== 'string' || !event.userId || event.userId.length > 100) return { ok: false, code: 'missing-user' }
  try {
    const users = cloud.database().collection('users')
    const current = await users.where({ _openid: openid }).limit(1).get()
    if (!current.data[0] || current.data[0].role !== 'admin') return { ok: false, code: 'forbidden' }
    const result = await users.where({ _id: event.userId }).limit(1).get()
    return result.data[0] ? { ok: true, user: result.data[0] } : { ok: false, code: 'user-not-found' }
  } catch (error) { console.warn('[羽友][adminGetUser] database-failed'); return { ok: false, code: 'database-unavailable' } }
}
