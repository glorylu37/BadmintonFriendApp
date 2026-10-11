const { DEFAULT_PROFILE, FRIENDS, BANNERS } = require('../../utils/sample-data')
const { loadProfile } = require('../../utils/storage')
const { requireLogin } = require('../../utils/auth')
const { callCloud } = require('../../utils/cloud')
Page({
  data: { profile: DEFAULT_PROFILE, avatarText: '羽', banners: BANNERS, friends: FRIENDS, filter: false },
  onShow() {
    if (!requireLogin()) return
    const profile = loadProfile(DEFAULT_PROFILE)
    this.setData({ profile, avatarText: String(profile.nickname || '羽').slice(0, 1) })
    callCloud('listBanners').then(result => { if (Array.isArray(result.banners) && result.banners.length) this.setData({ banners: result.banners }) }).catch(() => {})
  },
  openProfile() { wx.switchTab({ url: '/pages/profile/profile' }) },
  openMatches() { wx.navigateTo({ url: '/pages/matches/matches' }) },
  toggleFilter() { const filter = !this.data.filter; this.setData({ filter, friends: filter ? FRIENDS.filter(item => item.region === this.data.profile.region || this.data.profile.region === '武汉') : FRIENDS }); wx.showToast({ title: filter ? '已筛选同地区' : '已恢复全部', icon: 'none' }) },
  openFriend(e) {
    const friend = this.data.friends.find(item => item.id === e.currentTarget.dataset.id)
    if (!friend) return
    wx.showModal({ title: friend.nickname, content: `${friend.region} · ${friend.availability}\n${friend.tags.join('、')}\n此处为本地演示资料。`, confirmText: '发起聊天', success: res => { if (res.confirm) wx.switchTab({ url: '/pages/chat/chat' }) } })
  }
})
