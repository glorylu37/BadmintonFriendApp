const cloud = require('wx-server-sdk')
const { generate } = require('./service')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV, timeout: 60000 })
exports.main = async event => {
  if (!cloud.getWXContext().OPENID) return { ok: false, code: 'unauthenticated', message: '请从已登录的小程序调用。' }
  return generate(event && event.report)
}
