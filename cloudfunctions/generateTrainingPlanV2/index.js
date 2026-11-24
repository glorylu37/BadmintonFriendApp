'use strict'

const cloud = require('wx-server-sdk')
const { generateTrainingPlan, settingsFromCloudEnv } = require('./lib/exp8/service')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

exports.main = async event => {
  if (!cloud.getWXContext().OPENID) {
    return { ok: false, status: 'rejected', code: 'unauthenticated', message: '请从已登录的小程序调用。' }
  }

  const result = await generateTrainingPlan(event, { settings: settingsFromCloudEnv() })
  console.info('[羽友][training-v2]', {
    taskId: result.taskId, status: result.status, code: result.code || '',
    calls: result.calls, durationMs: result.durationMs
  })
  return result
}
