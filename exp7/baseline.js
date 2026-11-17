'use strict'
const { call } = require('./client')
async function generateV1(input, options = {}) {
  const result = await call(input, 'v1', options)
  return { version: 'v1', ...result, status: !result.ok ? 'error' : result.data.disposition === 'recommend' ? 'model' : result.data.disposition,
    plan: result.data?.disposition === 'recommend' ? result.data : null, message: result.message || result.data?.answer || '' }
}
module.exports = { generateV1 }

