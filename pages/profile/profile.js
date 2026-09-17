const app = getApp()
Page({
  data: { profile: app.globalData.userProfile, editing: false, displayVideoPublic: false },
  onShow() { this.setData({ profile: app.globalData.userProfile, displayVideoPublic: app.globalData.userProfile.displayVideoPublic }) },
  edit() { this.setData({ editing: true }) },
  input(e) { const field = e.currentTarget.dataset.field; this.setData({ [`profile.${field}`]: e.detail.value }) },
  save() { app.globalData.userProfile = { ...this.data.profile, displayVideoPublic: this.data.displayVideoPublic }; this.setData({ editing: false }); wx.showToast({ title: "资料已保存", icon: "success" }) },
  toggleVideo(e) { this.setData({ displayVideoPublic: e.detail.value }) },
  chooseDisplayVideo() { wx.chooseVideo({ sourceType: ["album", "camera"], maxDuration: 60, success: (res) => { this.setData({ "profile.displayVideo": res.tempFilePath }) } }) }
})
