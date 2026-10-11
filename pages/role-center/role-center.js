const { requireLogin, currentSession, logout } = require('../../utils/auth')
const { loadReportHistory } = require('../../utils/storage')
const { decorateReport } = require('../../utils/report')
const { callCloud } = require('../../utils/cloud')
const { FRIENDS } = require('../../utils/sample-data')
Page({
  data: { role: 'user', source: '本地数据', history: [], users: [], selectedUser: null, stats: { count: 0, average: 0, latest: 0 } },
  onShow() { if (!requireLogin()) return; const role = currentSession().role; this.setData({ role }); this._generation = (this._generation || 0) + 1; if (role === 'admin') this.loadUsers(); else this.loadHistory() },
  setHistory(items, source) {
    const history = items.map(decorateReport).filter(Boolean).map(item => ({ ...item, dateLabel: String(item.createdAt || '').slice(0, 19).replace('T', ' '), aiSummary: item.trainingPlan && item.trainingPlan.summary || '未生成 AI 计划' }))
    const values = history.map(item => item.scoreAverage)
    this.setData({ history, source, stats: { count: history.length, average: values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : 0, latest: values[0] || 0 } })
  },
  loadHistory() {
    const generation = this._generation
    this.setHistory(loadReportHistory(), '本地已确认报告')
    callCloud('listHistory').then(response => {
      if (generation !== this._generation || this.data.role !== 'user') return
      const merged = new Map()
      for (const item of [...loadReportHistory(), ...(response.history || [])]) if (item.confirmed) merged.set(item.id || item._id, item)
      this.setHistory([...merged.values()].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))), '本地 + 微信云端（按报告ID去重）')
    }).catch(() => {})
  },
  loadUsers() {
    const generation = this._generation
    const fallback = () => { if (generation === this._generation) this.setData({ users: FRIENDS.map(item => ({ ...item, _id: item.id, roleLabel: '演示普通用户' })), source: '本地管理员演示；不代表拥有云端权限' }) }
    callCloud('adminListUsers').then(response => { if (generation === this._generation) this.setData({ users: response.users.map(item => ({ ...item, avatarText: String(item.nickname || '友').slice(0, 1), roleLabel: item.role === 'admin' ? '管理员' : '普通用户' })), source: '微信云端：已核验服务端管理员权限' }) }).catch(fallback)
  },
  selectUser(e) {
    const user = this.data.users.find(item => item._id === e.currentTarget.dataset.id)
    if (!user) return
    this.setData({ selectedUser: user })
    if (!this.data.source.startsWith('微信云端')) return
    callCloud('adminGetUser', { userId: user._id }).then(response => { if (this.data.selectedUser && this.data.selectedUser._id === user._id) this.setData({ selectedUser: response.user }) }).catch(() => {})
  },
  closeUser() { this.setData({ selectedUser: null }) },
  stopTap() {},
  logout
})
