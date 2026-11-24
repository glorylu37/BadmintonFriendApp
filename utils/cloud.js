const { cloudEnvId } = require('./config')
const { isLocalMode } = require('./training-service')
let initialized = false
let loginPromise = null
function isCloudConfigured() { return !!(typeof wx !== 'undefined' && wx.cloud && cloudEnvId && !isLocalMode()) }
function initCloud() {
  if (!isCloudConfigured()) return false
  if (initialized) return true
  try { wx.cloud.init({ env: cloudEnvId, traceUser: true }); initialized = true; return true }
  catch (error) { console.warn('[羽友][cloud] init-failed'); return false }
}
function ensureWeChatLogin() {
  if (typeof wx === 'undefined' || typeof wx.login !== 'function') return Promise.resolve()
  if (loginPromise) return loginPromise
  loginPromise = new Promise((resolve, reject) => {
    wx.login({
      success: result => result && result.code ? resolve(result.code) : reject(Object.assign(new Error('微信登录未返回 code'), { code: 'wechat-login-failed' })),
      fail: () => reject(Object.assign(new Error('微信登录失败，请检查开发者工具登录状态'), { code: 'wechat-login-failed' }))
    })
  }).catch(error => {
    loginPromise = null
    throw error
  })
  return loginPromise
}
function callCloud(name, data = {}) {
  if (isLocalMode()) return Promise.reject(Object.assign(new Error('正在使用本地模式'), { code: 'local-mode' }))
  if (!initCloud()) return Promise.reject(Object.assign(new Error('尚未配置微信云环境'), { code: 'cloud-not-configured' }))
  return ensureWeChatLogin().then(() => {
    if (isLocalMode()) throw Object.assign(new Error('正在使用本地模式'), { code: 'local-mode' })
    return wx.cloud.callFunction({ name, data })
  }).then(response => {
    const result = response && response.result
    if (!result || result.ok === false) throw Object.assign(new Error(result && result.message || '云服务不可用'), { code: result && result.code || 'cloud-failed' })
    return result
  }).catch(error => {
    console.warn('[羽友][cloud] call-failed', name, error && error.code || 'cloud-failed')
    throw error
  })
}
module.exports = { isCloudConfigured, initCloud, ensureWeChatLogin, callCloud }
