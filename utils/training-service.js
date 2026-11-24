const { trainingPlanMode } = require('./config')
const LOCAL_KEY = 'bf_exp8_local_mode'
const LOCAL_URL = 'http://127.0.0.1:4188/api/training-plan'

function isDevTools() {
  if (typeof wx === 'undefined') return false
  if (typeof wx.getDeviceInfo === 'function') return wx.getDeviceInfo().platform === 'devtools'
  return typeof wx.getSystemInfoSync === 'function' && wx.getSystemInfoSync().platform === 'devtools'
}

function isLocalMode() {
  try { return isDevTools() && wx.getStorageSync(LOCAL_KEY) === true }
  catch (error) { return false }
}

function setLocalMode(enabled) {
  if (!isDevTools()) return false
  try { wx.setStorageSync(LOCAL_KEY, enabled); return true }
  catch (error) { return false }
}

function getTrainingMode() {
  if (isLocalMode()) return 'local'
  return trainingPlanMode === 'cloud-v2' ? 'cloud-v2' : 'legacy'
}

function requestLocalPlan(payload) {
  let request
  const promise = new Promise((resolve, reject) => {
    request = wx.request({
      url: LOCAL_URL,
      method: 'POST',
      header: { 'content-type': 'application/json', 'X-Yuyou-Exp8': '1' },
      data: payload,
      timeout: 58000,
      success(response) {
        if (response.data && typeof response.data === 'object') return resolve(response.data)
        reject(Object.assign(new Error('本地服务返回了无效结果。'), { code: 'ai-invalid-response' }))
      },
      fail(error) {
        const timeout = /timeout/i.test(String(error && error.errMsg))
        const message = timeout ? '训练计划请求超时，可以重试。' : '本地训练服务未连接。请启动服务后重试。'
        reject(Object.assign(new Error(message), { code: timeout ? 'ai-timeout' : 'local-service-unavailable' }))
      }
    })
  })
  return { promise, cancel: () => { if (request && typeof request.abort === 'function') request.abort() } }
}

module.exports = { isDevTools, isLocalMode, setLocalMode, getTrainingMode, requestLocalPlan }
