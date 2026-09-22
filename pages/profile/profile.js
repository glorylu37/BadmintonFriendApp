const app = getApp()
const { loadProfile, saveProfile } = require("../../utils/storage")
Page({
  data: { profile: app.globalData.userProfile, editing: false, displayVideoPublic: false },
  onShow() {
    app.globalData.userProfile = loadProfile(app.globalData.userProfile)
    this.setData({ profile: app.globalData.userProfile, displayVideoPublic: app.globalData.userProfile.displayVideoPublic })
  },
  edit() { this.setData({ editing: true }) },
  input(e) { const field = e.currentTarget.dataset.field; this.setData({ [`profile.${field}`]: e.detail.value }) },
  save() {
    const profile = { ...this.data.profile, displayVideoPublic: this.data.displayVideoPublic }
    app.globalData.userProfile = profile
    saveProfile(profile)
    this.setData({ editing: false })
    wx.showToast({ title: "资料已保存", icon: "success" })
  },
  toggleVideo(e) { this.setData({ displayVideoPublic: e.detail.value }) },
  chooseDisplayVideo() { wx.chooseVideo({ sourceType: ["album", "camera"], maxDuration: 60, success: (res) => { this.setData({ "profile.displayVideo": res.tempFilePath }) } }) }
})
