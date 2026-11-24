const { isLocalMode } = require('./training-service')
const SESSION_KEY = 'bf_wechat_session'
function clone(value) { return value == null ? value : JSON.parse(JSON.stringify(value)) }
function read(key, fallback) {
  try { const value = wx.getStorageSync(key); return value === '' || value == null ? clone(fallback) : clone(value) }
  catch (error) { console.warn('[羽友][storage] read-failed', key); return clone(fallback) }
}
function write(key, value) {
  try { wx.setStorageSync(key, clone(value)); return true }
  catch (error) { console.warn('[羽友][storage] write-failed', key); return false }
}
function loadSession() { const session = read(SESSION_KEY, null); return session && typeof session.id === 'string' && ['user', 'admin'].includes(session.role) ? session : null }
function saveSession(session) { return write(SESSION_KEY, session) }
function clearSession() { try { wx.removeStorageSync(SESSION_KEY); return true } catch (error) { return false } }
function key(name) {
  const session = loadSession()
  const prefix = isLocalMode() ? 'bf_exp8_local' : 'bf_wechat'
  return `${prefix}_${session && session.id || 'demo-user'}_${name}`
}
function loadProfile(defaultProfile = {}) { const value = read(key('profile'), {}); return { ...clone(defaultProfile), ...(value && typeof value === 'object' && !Array.isArray(value) ? value : {}) } }
function saveProfile(profile) { return write(key('profile'), profile) }
function loadLastReport() { const report = read(key('lastReport'), null); return report && report.confirmed && Array.isArray(report.scores) ? report : null }
function loadReportHistory() { const items = read(key('history'), []); return Array.isArray(items) ? items.filter(item => item && item.confirmed && Array.isArray(item.scores)) : [] }
function saveReport(report) {
  if (!report || !report.confirmed || !report.id || !Array.isArray(report.scores)) return false
  const safe = clone(report)
  // 临时路径不能成为长期业务数据。
  safe.video = { name: String(report.video && report.video.name || ''), size: Number(report.video && report.video.size || 0), duration: Number(report.video && report.video.duration || 0) }
  const lastKey = key('lastReport'), historyKey = key('history')
  const oldLast = read(lastKey, null), oldHistory = loadReportHistory()
  try {
    wx.setStorageSync(lastKey, safe)
    wx.setStorageSync(historyKey, [safe, ...oldHistory.filter(item => item.id !== safe.id)].slice(0, 30))
    return true
  } catch (error) {
    try { wx.setStorageSync(lastKey, oldLast); wx.setStorageSync(historyKey, oldHistory) } catch (rollbackError) { console.warn('[羽友][storage] rollback-failed') }
    console.warn('[羽友][storage] save-report-failed')
    return false
  }
}
function clearReports() { try { wx.removeStorageSync(key('lastReport')); wx.removeStorageSync(key('history')); return true } catch (error) { return false } }
function resetBusinessData(defaultProfile) { return clearReports() && saveProfile(defaultProfile) }
module.exports = { loadSession, saveSession, clearSession, loadProfile, saveProfile, loadLastReport, loadReportHistory, saveReport, clearReports, resetBusinessData }
