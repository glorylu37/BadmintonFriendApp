const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
exports.main = async () => {
  try { const result = await cloud.database().collection('banners').where({ enabled: true }).orderBy('sort', 'asc').limit(10).get(); return { ok: true, banners: result.data } }
  catch (error) { console.warn('[羽友][listBanners] database-failed'); return { ok: false, code: 'database-unavailable' } }
}
