const { requireLogin } = require('../../utils/auth')
const { MATCHES } = require('../../utils/sample-data')
Page({ data: { matches: MATCHES }, onShow() { requireLogin() } })
