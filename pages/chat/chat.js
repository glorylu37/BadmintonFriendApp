const { requireLogin } = require('../../utils/auth')
Page({
  data: { sessions: [{ id: '1', nickname: '小林同学', avatarText: '小', preview: '周六体育馆见？', time: '昨天', unread: 1 }], active: null, draft: '' },
  onShow() { requireLogin() },
  openSession() { this.setData({ active: { nickname: '小林同学', messages: [{ mine: false, text: '你好，看到你的标签了！' }, { mine: true, text: '你好，周末一起练球吗？' }, { mine: false, text: '周六体育馆见？' }] } }) },
  backToList() { this.setData({ active: null }) },
  input(e) { this.setData({ draft: e.detail.value }) },
  send() { const text = this.data.draft.trim(); if (!text || !this.data.active) return; if (text.length > 500) return wx.showToast({ title: '消息不能超过500字', icon: 'none' }); this.setData({ 'active.messages': [...this.data.active.messages, { mine: true, text }], draft: '' }) }
})
