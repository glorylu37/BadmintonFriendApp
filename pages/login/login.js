const { loadSession, saveSession, clearSession, loadProfile, saveProfile } = require('../../utils/storage')
const { DEFAULT_PROFILE } = require('../../utils/sample-data')
const { callCloud } = require('../../utils/cloud')
Page({
  data: { mode: 'user', adminUsername: '', adminPassword: '', error: '' },
  onShow() { if (loadSession()) wx.switchTab({ url: '/pages/index/index' }) },
  showAdmin() { this.setData({ mode: 'admin', error: '' }) },
  backToUser() { this.setData({ mode: 'user', adminUsername: '', adminPassword: '', error: '' }) },
  input(e) { this.setData({ [e.currentTarget.dataset.field]: e.detail.value }) },
  complete(role) {
    const session = { id: role === 'admin' ? 'demo-admin' : 'demo-user', role, nickname: role === 'admin' ? '羽友管理员' : '羽球新人', demo: true, loggedInAt: new Date().toISOString() }
    if (!saveSession(session)) return this.setData({ error: '无法保存登录状态，请清理设备空间后重试。' })
    const profile = loadProfile({ ...DEFAULT_PROFILE, nickname: session.nickname })
    if (!saveProfile(profile)) { clearSession(); return this.setData({ error: '资料保存失败，请重试。' }) }
    getApp().globalData.userProfile = profile
    // 前端的演示管理员角色绝不能成为云端管理员授权。
    callCloud('syncUser', { profile }).catch(() => {})
    wx.switchTab({ url: '/pages/index/index' })
  },
  confirmUserLogin() { this.complete('user') },
  confirmAdminLogin() {
    if (this.data.adminUsername !== 'admin' || this.data.adminPassword !== 'admin123') return this.setData({ error: '演示管理员账号或密码不正确。' })
    this.complete('admin')
  }
})
