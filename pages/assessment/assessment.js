const { validateVideo } = require('../../utils/validation')
const { runAnalysis, normalizeShuttlePoseReview } = require('../../utils/analysis-adapter')
const { decorateReport } = require('../../utils/report')
const { decoratePlan } = require('../../utils/training-plan')
const { loadLastReport, loadProfile, saveProfile, saveReport, resetBusinessData, loadSession } = require('../../utils/storage')
const { DEFAULT_PROFILE } = require('../../utils/sample-data')
const { requireLogin } = require('../../utils/auth')
const { callCloud } = require('../../utils/cloud')
const INITIAL = { status: 'idle', result: null, error: '', restored: false, aiStatus: 'idle', aiStatusLabel: '待生成', aiMessage: '', trainingPlan: null, cloudMessage: '' }
Page({
  data: { ...INITIAL },
  onLoad() { this._version = 0 },
  onUnload() { this._version = (this._version || 0) + 1 },
  onShow() {
    if (!requireLogin()) return
    if (this.data.result && this.data.result.confirmed && !loadLastReport()) this.resetState()
    if (this.data.status === 'idle' && !this._suppressRestore) this.restoreLastReport()
  },
  resetState() { this._version = (this._version || 0) + 1; this.setData({ ...INITIAL }) },
  restoreLastReport() {
    const report = loadLastReport()
    if (!report) return
    const plan = decoratePlan(report.trainingPlan)
    this.setData({ status: 'success', result: decorateReport(report), trainingPlan: plan, aiStatus: plan ? 'success' : 'unavailable', aiStatusLabel: plan ? '缓存已恢复' : '无 AI 计划', aiMessage: plan ? '' : '该历史记录没有 AI 训练计划，可重测生成。', restored: true })
    console.info('[羽友][assessment] restored', report.id)
  },
  chooseVideo() {
    wx.chooseVideo({ sourceType: ['album', 'camera'], compressed: false, maxDuration: 60, camera: 'back',
      success: file => {
        const checked = validateVideo(file)
        if (!checked.ok) { this.resetState(); this.setData({ status: 'error', error: checked.message }); return console.warn('[羽友][assessment] validation', checked.code) }
        this._suppressRestore = true
        const version = (this._version || 0) + 1
        this._version = version
        this.setData({ ...INITIAL, status: 'processing' })
        console.info('[羽友][assessment] processing')
        runAnalysis(checked.meta).then(report => {
          if (version !== this._version) return
          this.setData({ status: 'success', result: decorateReport(report) })
          this.requestAiPlan(report)
        }).catch(() => { if (version === this._version) this.setData({ status: 'error', result: null, error: '分析失败，请重试。' }) })
      },
      fail: error => {
        if (/cancel/i.test(error && error.errMsg || '')) return console.info('[羽友][assessment] choose-cancelled')
        this.setData({ error: '视频选择失败，请检查相册或相机权限。' })
      }
    })
  },
  importPoseJson() {
    if (!this.data.result || this.data.result.confirmed) return
    const oldVersion = this._version
    wx.chooseMessageFile({ count: 1, type: 'file', extension: ['json'], success: response => {
      const file = response.tempFiles && response.tempFiles[0]
      if (!file || file.size > 1024 * 1024) return wx.showToast({ title: '请选择不超过1MB的JSON', icon: 'none' })
      wx.getFileSystemManager().readFile({ filePath: file.path, encoding: 'utf8', success: data => {
        if (oldVersion !== this._version || !this.data.result || this.data.result.confirmed) return
        try {
          const report = normalizeShuttlePoseReview(JSON.parse(data.data), this.data.result.video)
          this._version += 1
          this.setData({ result: decorateReport(report), error: '', restored: false })
          this.requestAiPlan(report)
        } catch (error) { this.setData({ error: '姿态 JSON 不合法或指标不完整，未覆盖当前结果。' }); console.warn('[羽友][assessment] pose-json-invalid') }
      }, fail: () => this.setData({ error: '无法读取姿态文件，请重试。' }) })
    }, fail: () => console.info('[羽友][assessment] pose-import-cancelled') })
  },
  requestAiPlan(report) {
    const version = (this._version || 0) + 1
    this._version = version
    const sessionId = (loadSession() || {}).id
    const current = () => version === this._version && this.data.result && this.data.result.id === report.id && (loadSession() || {}).id === sessionId
    this.setData({ aiStatus: 'loading', aiStatusLabel: '生成中', aiMessage: '', trainingPlan: null })
    callCloud('generateTrainingPlan', { report }).then(response => {
      if (!current()) return
      const plan = decoratePlan(response.plan)
      if (!plan) throw Object.assign(new Error('AI 计划结构不完整'), { code: 'ai-invalid-response' })
      this.setData({ trainingPlan: plan, aiStatus: 'success', aiStatusLabel: '已生成', result: decorateReport({ ...this.data.result, trainingPlan: plan, aiStatus: 'success', aiProvider: response.provider, aiModel: response.model }) })
      console.info('[羽友][assessment] ai-success', report.id)
    }).catch(error => {
      if (!current()) return
      const code = error.code || 'ai-request-failed'
      const unconfigured = code === 'cloud-not-configured' || code === 'ai-not-configured'
      const loginRequired = code === 'unauthenticated' || code === 'wechat-login-failed'
      const message = unconfigured
        ? '请配置微信云环境并部署 AI 云函数；规则建议仍可使用。'
        : loginRequired
          ? '当前没有微信登录身份，请在开发者工具登录微信后重新编译。'
          : `${error.message || 'AI 调用失败或返回结构异常，可重试；规则建议仍可使用。'}（错误码：${code}）`
      this.setData({ aiStatus: 'unavailable', aiStatusLabel: unconfigured ? '未配置 AI' : 'AI 暂不可用', aiMessage: message, result: decorateReport({ ...this.data.result, trainingPlan: null, aiStatus: 'unavailable' }) })
      console.warn('[羽友][assessment] ai-fallback', code)
    })
  },
  retryAi() { if (this.data.result && !this.data.result.confirmed && this.data.aiStatus !== 'loading') this.requestAiPlan(this.data.result) },
  confirmResult() {
    const result = this.data.result
    if (!result || result.confirmed) return
    if (this.data.aiStatus === 'loading') return wx.showToast({ title: '请等待训练计划生成', icon: 'none' })
    const next = { ...result, trainingPlan: this.data.trainingPlan, aiStatus: this.data.aiStatus, confirmed: true, confirmedAt: new Date().toISOString() }
    if (!saveReport(next)) return wx.showToast({ title: '保存失败，请检查存储空间', icon: 'none' })
    if (result.source !== 'demo' && result.confidence >= 0.65) {
      const profile = { ...loadProfile(DEFAULT_PROFILE), level: result.level, tags: result.tags }
      if (saveProfile(profile)) getApp().globalData.userProfile = profile
    }
    this.setData({ result: decorateReport(next), restored: false, cloudMessage: '本地已保存，正在尝试同步云端。' })
    const savedVersion = this._version
    callCloud('saveAssessment', { report: next }).then(() => { if (savedVersion === this._version) this.setData({ cloudMessage: '本地与微信云端均已保存。' }) }).catch(() => { if (savedVersion === this._version) this.setData({ cloudMessage: '仅保存本地；云端未配置或暂不可用。' }) })
    console.info('[羽友][assessment] confirmed', next.id)
    wx.showToast({ title: '报告已保存到本地', icon: 'success' })
  },
  clearCache() {
    wx.showModal({ title: '清空本地业务缓存', content: '清除当前演示账号的报告、历史与能力标签。不会删除微信云端记录。', success: response => {
      if (!response.confirm) return
      if (!resetBusinessData(DEFAULT_PROFILE)) return wx.showToast({ title: '清空失败，请重试', icon: 'none' })
      getApp().globalData.userProfile = { ...DEFAULT_PROFILE }
      this._suppressRestore = true
      this.resetState()
      wx.showToast({ title: '已恢复初始状态', icon: 'success' })
    } })
  },
  retry() { this._suppressRestore = true; this.resetState() }
})
