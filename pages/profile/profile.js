const { loadProfile, saveProfile } = require('../../utils/storage')
const { DEFAULT_PROFILE } = require('../../utils/sample-data')
const { requireLogin, logout } = require('../../utils/auth')
const { validateVideo } = require('../../utils/validation')
const { callCloud } = require('../../utils/cloud')
Page({
  data: { profile: DEFAULT_PROFILE, avatarText: '羽', editing: false, displayVideoPublic: false },
  onShow() { if (!requireLogin()) return; const profile = loadProfile(DEFAULT_PROFILE); this.setData({ profile, avatarText: String(profile.nickname || '羽').slice(0, 1), displayVideoPublic: !!profile.displayVideoPublic }) },
  edit() { this.setData({ editing: true }) },
  input(e) { const field = e.currentTarget.dataset.field; if (['nickname', 'region', 'availability'].includes(field)) this.setData({ [`profile.${field}`]: e.detail.value }) },
  toggleVideo(e) { this.setData({ displayVideoPublic: e.detail.value, editing: true }) },
  save() {
    const profile = { ...this.data.profile, displayVideoPublic: this.data.displayVideoPublic }
    for (const field of ['nickname', 'region', 'availability']) profile[field] = String(profile[field] || '').trim()
    if (!profile.nickname || !profile.region || !profile.availability) return wx.showToast({ title: '资料字段不能为空', icon: 'none' })
    if (!saveProfile(profile)) return wx.showToast({ title: '保存失败，请重试', icon: 'none' })
    getApp().globalData.userProfile = profile
    this.setData({ editing: false, profile, avatarText: profile.nickname.slice(0, 1) })
    callCloud('syncUser', { profile }).catch(() => {})
    wx.showToast({ title: '资料已保存', icon: 'success' })
  },
  chooseDisplayVideo() { wx.chooseVideo({ sourceType: ['album', 'camera'], maxDuration: 60, success: response => { const checked = validateVideo(response); if (!checked.ok) return wx.showToast({ title: checked.message, icon: 'none' }); this.setData({ 'profile.displayVideoName': checked.meta.name }) } }) },
  logout
})
