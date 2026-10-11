const cloud = require('wx-server-sdk')
const { createHash } = require('node:crypto')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
exports.main = async (event = {}) => {
  const openid = cloud.getWXContext().OPENID
  if (!openid) return { ok: false, code: 'unauthenticated' }
  const profile = event.profile || {}
  const nickname = String(profile.nickname || '').trim().slice(0, 30)
  if (!nickname) return { ok: false, code: 'invalid-profile' }
  const db = cloud.database(), users = db.collection('users')
  try {
    const found = await users.where({ _openid: openid }).limit(1).get()
    const current = found.data[0]
    const id = current && current._id || `u-${createHash('sha256').update(openid).digest('hex').slice(0, 40)}`
    const data = { nickname, region: String(profile.region || '').slice(0, 50), availability: String(profile.availability || '').slice(0, 60), level: String(profile.level || '待测评').slice(0, 50), tags: (Array.isArray(profile.tags) ? profile.tags : []).map(x => String(x).slice(0, 60)).slice(0, 8), displayVideoPublic: !!profile.displayVideoPublic, updatedAt: new Date().toISOString() }
    if (current) await users.doc(id).update({ data })
    else await users.doc(id).set({ data: { ...data, _openid: openid, role: 'user', createdAt: data.updatedAt } })
    return { ok: true, id, role: current && current.role || 'user' }
  } catch (error) { console.warn('[羽友][syncUser] database-failed'); return { ok: false, code: 'database-unavailable' } }
}
