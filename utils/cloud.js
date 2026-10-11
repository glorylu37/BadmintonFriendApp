const { cloudEnvId } = require('./config')
let initialized = false
function isCloudConfigured() { return !!(typeof wx !== 'undefined' && wx.cloud && cloudEnvId) }
function initCloud() {
  if (!isCloudConfigured()) return false
  if (initialized) return true
  try { wx.cloud.init({ env: cloudEnvId, traceUser: true }); initialized = true; return true }
  catch (error) { console.warn('[羽友][cloud] init-failed'); return false }
}
function callCloud(name, data = {}) {
  if (!initCloud()) return Promise.reject(Object.assign(new Error('尚未配置微信云环境'), { code: 'cloud-not-configured' }))
  return wx.cloud.callFunction({ name, data }).then(response => {
    const result = response && response.result
    if (!result || result.ok === false) throw Object.assign(new Error(result && result.message || '云服务不可用'), { code: result && result.code || 'cloud-failed' })
    return result
  })
}
module.exports = { isCloudConfigured, initCloud, callCloud }
