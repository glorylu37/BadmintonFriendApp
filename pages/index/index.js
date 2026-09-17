const app = getApp()
Page({
  data: {
    profile: app.globalData.userProfile,
    friends: [
      { id: 1, nickname: "小林同学", region: "洪山区", availability: "周六晚", level: "入门至初级", tags: ["高远球稳定", "步法待提升"] },
      { id: 2, nickname: "阿杰", region: "武昌区", availability: "周日上午", level: "初级", tags: ["双打默契", "网前积极"] },
      { id: 3, nickname: "Momo", region: "光谷", availability: "工作日 19:00 后", level: "入门水平", tags: ["想练高远球", "可新手友好"] }
    ]
  },
  onShow() { this.setData({ profile: app.globalData.userProfile }) },
  openFriend(e) {
    const friend = e.currentTarget.dataset.friend
    wx.showModal({ title: friend.nickname, content: `${friend.region} · ${friend.availability}\n${friend.tags.join("、")}`, confirmText: "发起聊天", success: (res) => { if (res.confirm) wx.switchTab({ url: "/pages/chat/chat" }) } })
  },
  openProfile() { wx.switchTab({ url: "/pages/profile/profile" }) }
})
