const { validateVideo } = require('../../utils/validation')
const { runAnalysis, normalizeShuttlePoseReview, createCourseFixture } = require('../../utils/analysis-adapter')
const { decorateReport } = require('../../utils/report')
const { decoratePlan } = require('../../utils/training-plan')
const { loadLastReport, loadProfile, saveProfile, saveReport, resetBusinessData, loadSession } = require('../../utils/storage')
const { DEFAULT_PROFILE } = require('../../utils/sample-data')
const { requireLogin } = require('../../utils/auth')
const { callCloud } = require('../../utils/cloud')
const { isDevTools, setLocalMode, getTrainingMode, requestLocalPlan } = require('../../utils/training-service')
const INITIAL_PLAN = { aiStatus: 'idle', aiStatusLabel: '待生成', aiMessage: '', trainingPlan: null }
const INITIAL = { status: 'idle', result: null, error: '', restored: false, cloudMessage: '', ...INITIAL_PLAN }
const EQUIPMENT = ['空地', '球拍', '羽毛球']
const DEFAULT_CONSTRAINTS = { minutesPerSession: '30', daysPerWeek: '3', equipment: EQUIPMENT.slice() }
const DEFAULT_EQUIPMENT_CHECKS = { space: true, racket: true, shuttle: true }

function reportInput(report) {
  return {
    id: report.id,
    source: report.source,
    confidence: report.confidence,
    scores: report.scores.map(({ name, value, evidence }) => ({ name, value, evidence }))
  }
}

Page({
  data: { ...INITIAL, trainingMode: 'legacy', devTools: false, constraints: DEFAULT_CONSTRAINTS, equipmentChecks: DEFAULT_EQUIPMENT_CHECKS },
  onLoad() {
    this._version = 0
    this.setData({ trainingMode: getTrainingMode(), devTools: isDevTools() })
  },
  onUnload() {
    this._version += 1
    this.invalidatePlan()
  },
  onShow() {
    if (!requireLogin()) return
    const sessionId = (loadSession() || {}).id
    const trainingMode = getTrainingMode()
    if ((this._sessionId && this._sessionId !== sessionId) || this.data.trainingMode !== trainingMode) {
      this._suppressRestore = false
      this.resetState()
      this.setData({ trainingMode, constraints: DEFAULT_CONSTRAINTS, equipmentChecks: DEFAULT_EQUIPMENT_CHECKS })
    }
    this._sessionId = sessionId
    if (this.data.result && this.data.result.confirmed && !loadLastReport()) this.resetState()
    if (this.data.status === 'idle' && !this._suppressRestore) this.restoreLastReport()
  },
  invalidatePlan() {
    const pending = this._activePlan
    this._activePlan = null
    if (pending) pending.cancel()
  },
  resetState() {
    this._version += 1
    this.invalidatePlan()
    this.setData({ ...INITIAL })
  },
  changeLocalMode(event) {
    if (!setLocalMode(event.detail.value === true)) return wx.showToast({ title: '无法切换本地模式', icon: 'none' })
    this.onShow()
    getApp().globalData.userProfile = loadProfile(DEFAULT_PROFILE)
  },
  restoreLastReport() {
    const report = loadLastReport()
    if (!report) return
    this.resetState()
    const plan = decoratePlan(report.trainingPlan)
    const rule = plan && report.aiStatus === 'rule-fallback'
    this.setData({
      status: 'success', result: decorateReport(report), trainingPlan: plan,
      aiStatus: rule ? 'rule-fallback' : plan ? 'success' : 'unavailable',
      aiStatusLabel: rule ? '规则建议已恢复' : plan ? '缓存已恢复' : '无 AI 计划',
      aiMessage: plan ? '' : '该历史记录没有 AI 训练计划，可重测生成。', restored: true
    })
    console.info('[羽友][assessment] restored', report.id)
  },
  chooseVideo() {
    wx.chooseVideo({ sourceType: ['album', 'camera'], compressed: false, maxDuration: 60, camera: 'back',
      success: file => {
        const checked = validateVideo(file)
        if (!checked.ok) { this.resetState(); this.setData({ status: 'error', error: checked.message }); return console.warn('[羽友][assessment] validation', checked.code) }
        this._suppressRestore = true
        this.invalidatePlan()
        const version = (this._version || 0) + 1
        this._version = version
        this.setData({ ...INITIAL, status: 'processing' })
        console.info('[羽友][assessment] processing')
        runAnalysis(checked.meta).then(report => {
          if (version !== this._version) return
          this.setData({ status: 'success', result: decorateReport(report) })
          if (this.data.trainingMode === 'legacy') this.requestAiPlan(report)
        }).catch(() => { if (version === this._version) this.setData({ status: 'error', result: null, error: '分析失败，请重试。' }) })
      },
      fail: error => {
        if (/cancel/i.test(error && error.errMsg || '')) return console.info('[羽友][assessment] choose-cancelled')
        this.setData({ error: '视频选择失败，请检查相册或相机权限。' })
      }
    })
  },
  loadCourseFixture() {
    if (!isDevTools() || getTrainingMode() !== 'local' || !requireLogin()) return
    this._suppressRestore = true
    this.resetState()
    this.setData({ status: 'success', result: decorateReport(createCourseFixture()) })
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
          const report = normalizeShuttlePoseReview(JSON.parse(data.data), this.data.result.video, { strict: this.data.trainingMode !== 'legacy' })
          this._version += 1
          this.invalidatePlan()
          this.setData({ ...INITIAL_PLAN, result: decorateReport(report), error: '', restored: false })
          if (this.data.trainingMode === 'legacy') this.requestAiPlan(report)
        } catch (error) { this.setData({ error: '姿态 JSON 不合法或指标不完整，请检查三项分数和置信度。当前报告已保留。' }); console.warn('[羽友][assessment] pose-json-invalid') }
      }, fail: () => this.setData({ error: '无法读取姿态文件，请重试。' }) })
    }, fail: () => console.info('[羽友][assessment] pose-import-cancelled') })
  },
  editConstraint(event) {
    const field = event.currentTarget.dataset.field
    if (!['minutesPerSession', 'daysPerWeek'].includes(field)) return
    this.setTrainingConstraints({ ...this.data.constraints, [field]: event.detail.value })
  },
  editEquipment(event) {
    const equipment = EQUIPMENT.filter(item => event.detail.value.includes(item))
    this.setTrainingConstraints({ ...this.data.constraints, equipment })
    this.setData({ equipmentChecks: { space: equipment.includes('空地'), racket: equipment.includes('球拍'), shuttle: equipment.includes('羽毛球') } })
  },
  setTrainingConstraints(constraints) {
    if (!this.data.result || this.data.result.confirmed) return
    this.invalidatePlan()
    this.setData({ ...INITIAL_PLAN, constraints, result: this.reportWithPlan(null, 'idle') })
  },
  reportWithPlan(plan, aiStatus, response = {}, taskId = '') {
    return decorateReport({
      ...this.data.result, trainingPlan: plan, aiStatus, aiTaskId: taskId,
      aiProvider: response.provider || '', aiModel: response.model || ''
    })
  },
  cancelAi() {
    if (!this._activePlan) return
    this.invalidatePlan()
    this.setData({
      aiStatus: 'cancelled', aiStatusLabel: '已取消', aiMessage: '已停止等待。可重新生成或按当前测评保存。',
      trainingPlan: null, result: this.reportWithPlan(null, 'cancelled')
    })
  },
  discardPlan() {
    if (!this.data.result || this.data.result.confirmed) return
    this.invalidatePlan()
    this.setData({ ...INITIAL_PLAN, result: this.reportWithPlan(null, 'idle') })
  },
  requestAiPlan(report) {
    if (this._activePlan) return this._activePlan.done
    if (!report || report.confirmed || this.data.result?.id !== report.id) return
    const sessionId = (loadSession() || {}).id
    const trainingMode = this.data.trainingMode
    const data = this.data.constraints
    const taskId = `${report.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const payload = {
      taskId, report: reportInput(report),
      constraints: { minutesPerSession: Number(data.minutesPerSession), daysPerWeek: Number(data.daysPerWeek), equipment: data.equipment }
    }
    const pending = { cancel() {} }
    this._activePlan = pending
    const current = () => this._activePlan === pending && this.data.result?.id === report.id &&
      (loadSession() || {}).id === sessionId && getTrainingMode() === trainingMode
    this.setData({ aiStatus: 'loading', aiStatusLabel: '生成中', aiMessage: '', trainingPlan: null, result: this.reportWithPlan(null, 'loading') })
    const request = trainingMode === 'local'
      ? requestLocalPlan(payload)
      : { promise: trainingMode === 'cloud-v2'
        ? callCloud('generateTrainingPlanV2', payload)
        : callCloud('generateTrainingPlan', { report }) }
    if (request.cancel) pending.cancel = request.cancel
    pending.done = request.promise.then(response => {
      if (!current()) return
      if (trainingMode !== 'legacy' && response.taskId !== taskId) throw Object.assign(new Error('返回结果与当前训练任务不一致，请重试。'), { code: 'task-mismatch' })
      if (response.ok === false) throw Object.assign(new Error(response.message), { code: response.code })
      const plan = decoratePlan(response.plan)
      if (!plan) throw Object.assign(new Error('AI 计划结构不完整'), { code: 'ai-invalid-response' })
      const fallback = response.status === 'rule-fallback'
      const aiStatus = fallback ? 'rule-fallback' : 'success'
      this.setData({
        trainingPlan: plan, aiStatus, aiStatusLabel: fallback ? '规则建议' : '已生成',
        aiMessage: fallback ? '' : trainingMode !== 'legacy' ? '请确认训练时长、器材和动作强度后再保存。' : '',
        result: this.reportWithPlan(response.plan, aiStatus, response, trainingMode === 'legacy' ? '' : taskId)
      })
      console.info('[羽友][assessment]', fallback ? 'rule-fallback' : 'ai-success', taskId)
    }).catch(error => {
      if (!current()) return
      const code = error.code || 'ai-request-failed'
      const unconfigured = code === 'cloud-not-configured' || code === 'ai-not-configured'
      const loginRequired = code === 'unauthenticated' || code === 'wechat-login-failed'
      const message = unconfigured && trainingMode === 'local'
        ? '本地服务尚未配置模型。配置后可重试，或参考规则建议。'
        : unconfigured
        ? '请配置微信云环境并部署 AI 云函数；规则建议仍可使用。'
        : loginRequired
          ? '当前没有微信登录身份，请在开发者工具登录微信后重新编译。'
          : `${error.message || 'AI 调用失败或返回结构异常，可重试；规则建议仍可使用。'}（错误码：${code}）`
      this.setData({
        aiStatus: 'unavailable', aiStatusLabel: unconfigured ? '未配置 AI' : '暂未生成',
        aiMessage: message, result: this.reportWithPlan(null, 'unavailable')
      })
      console.warn('[羽友][assessment] ai-fallback', code)
    }).finally(() => {
      if (this._activePlan === pending) this._activePlan = null
    })
    return pending.done
  },
  retryAi() { if (this.data.result && !this.data.result.confirmed && this.data.aiStatus !== 'loading') this.requestAiPlan(this.data.result) },
  confirmResult() {
    const result = this.data.result
    if (!result || result.confirmed) return
    if (this.data.aiStatus === 'loading') return wx.showToast({ title: '请等待训练计划生成', icon: 'none' })
    const next = { ...result, aiStatus: this.data.aiStatus, confirmed: true, confirmedAt: new Date().toISOString() }
    if (!saveReport(next)) return wx.showToast({ title: '保存失败，请检查存储空间', icon: 'none' })
    if (!['demo', 'course-fixture'].includes(result.source) && result.confidence >= 0.65) {
      const profile = { ...loadProfile(DEFAULT_PROFILE), level: result.level, tags: result.tags }
      if (saveProfile(profile)) getApp().globalData.userProfile = profile
    }
    const local = this.data.trainingMode === 'local'
    this.setData({ result: decorateReport(next), restored: false, cloudMessage: local ? '已保存到本地实验记录。' : '本地已保存，正在尝试同步云端。' })
    if (!local) {
      const savedVersion = this._version
      callCloud('saveAssessment', { report: next }).then(() => {
        if (savedVersion === this._version) this.setData({ cloudMessage: '本地与微信云端均已保存。' })
      }).catch(() => {
        if (savedVersion === this._version) this.setData({ cloudMessage: '仅保存本地；云端未配置或暂不可用。' })
      })
    }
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
