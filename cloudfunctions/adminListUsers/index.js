const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
exports.main = async () => {
  const openid = cloud.getWXContext().OPENID
  if (!openid) return { ok: false, code: 'unauthenticated' }
  try {
    const users = cloud.database().collection('users')
    const current = await users.where({ _openid: openid }).limit(1).get()
    if (!current.data[0] || current.data[0].role !== 'admin') return { ok: false, code: 'forbidden' }
    const result = await users.orderBy('updatedAt', 'desc').limit(100).get()
    return { ok: true, users: result.data }
  } catch (error) { console.warn('[羽友][adminListUsers] database-failed'); return { ok: false, code: 'database-unavailable' } }
}
