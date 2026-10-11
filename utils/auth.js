const { loadSession, clearSession } = require('./storage')
function requireLogin() { if (loadSession()) return true; wx.reLaunch({ url: '/pages/login/login' }); return false }
function logout() { clearSession(); wx.reLaunch({ url: '/pages/login/login' }) }
module.exports = { requireLogin, currentSession: loadSession, logout }
