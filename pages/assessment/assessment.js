const app = getApp()
const { validateVideo } = require("../../utils/validation")
const { runAnalysis } = require("../../utils/analysis-adapter")
const { loadLastReport, saveProfile, saveReport, clearReports } = require("../../utils/storage")
const { decorateReport } = require("../../utils/report")
const { callCloud } = require("../../utils/cloud")

function prepareTrainingPlan(plan) {
  if (!plan) return null
  return {
    ...plan,
    sessions: (plan.sessions || []).map(session => ({
      ...session,
      stepsText: Array.isArray(session.steps) ? session.steps.join("；") : String(session.steps || "")
    })),
    weeklyPlan: (plan.weeklyPlan || []).map(day => ({ ...day, minutesLabel: `${Number(day.minutes || 0)} 分钟` }))
  }
}

Page({
  data: { status: "idle", videoName: "", videoMeta: "", result: null, error: "", restored: false, aiStatus: "idle", aiStatusLabel: "待生成", trainingPlan: null },

  onShow() { if (this.data.status === "idle" && !this.data.result) this.restoreLastReport() },

  restoreLastReport() {
    const report = loadLastReport()
    if (!report) return
    const plan = prepareTrainingPlan(report.trainingPlan)
    const decorated = decorateReport({ ...report, trainingPlan: plan, aiStatus: plan ? "success" : (report.aiStatus || "unavailable") })
    this.setData({ status: "success", result: decorated, videoName: decorated.video && decorated.video.name || "练习视频", videoMeta: `${decorated.video && decorated.video.size ? Math.round(decorated.video.size / 1024 / 1024 * 10) / 10 : "<0.1"}MB · ${decorated.video && decorated.video.duration || 0}秒`, trainingPlan: plan, aiStatus: plan ? "success" : "unavailable", aiStatusLabel: plan ? "已生成" : "未配置", restored: true })
    console.info("[羽友][assessment] restored report", decorated.id)
  },

  chooseVideo() {
    wx.chooseVideo({ sourceType: ["album", "camera"], compressed: false, maxDuration: 60, camera: "back", success: (file) => {
      const validation = validateVideo(file)
      if (!validation.ok) { console.warn("[羽友][assessment] validation rejected", validation.code); return this.setData({ status: "error", error: validation.message, result: null, restored: false, trainingPlan: null, aiStatus: "idle", aiStatusLabel: "待生成" }) }
      const meta = validation.meta
      this.setData({ status: "processing", videoName: meta.name, videoMeta: `${meta.sizeLabel} · ${meta.durationLabel || "最长60秒"}`, error: "", result: null, restored: false, trainingPlan: null, aiStatus: "loading", aiStatusLabel: "生成中" })
      console.info("[羽友][assessment] analysis started", meta.name)
      this.runDemoAnalysis(meta)
    }, fail: () => { console.info("[羽友][assessment] choose cancelled"); this.setData({ status: "idle", error: "" }) } })
  },

  runDemoAnalysis(meta) {
    runAnalysis(meta).then(report => {
      const decorated = decorateReport(report)
      console.info("[羽友][assessment] analysis completed", decorated.source, decorated.confidence)
      this.setData({ status: "success", result: decorated })
      this.requestAiPlan(decorated)
    }).catch(error => {
      console.error("[羽友][assessment] analysis failed", error)
      this.setData({ status: "error", error: "分析暂时不可用，请稍后重试。", result: null, aiStatus: "unavailable", aiStatusLabel: "未配置" })
    })
  },

  requestAiPlan(report) {
    this.setData({ aiStatus: "loading", aiStatusLabel: "生成中" })
    callCloud("generateTrainingPlan", { report }).then(result => {
      if (!result || !result.ok || !result.plan) throw new Error(result && result.code || "ai-invalid-response")
      const plan = prepareTrainingPlan(result.plan)
      const next = { ...this.data.result, trainingPlan: plan, aiStatus: "success" }
      this.setData({ result: decorateReport(next), trainingPlan: plan, aiStatus: "success", aiStatusLabel: "已生成" })
      console.info("[羽友][assessment] AI training plan generated", result.model || result.provider || "model")
    }).catch(error => {
      console.warn("[羽友][assessment] AI unavailable", error && error.message)
      this.setData({ aiStatus: "unavailable", aiStatusLabel: "未配置", trainingPlan: null, result: decorateReport({ ...this.data.result, trainingPlan: null, aiStatus: "unavailable" }) })
    })
  },

  confirmResult() {
    const result = this.data.result
    if (!result || result.confirmed) return
    const nextResult = { ...result, trainingPlan: this.data.trainingPlan, aiStatus: this.data.aiStatus, confirmed: true, confirmedAt: new Date().toISOString() }
    const profile = { ...app.globalData.userProfile, level: result.level, tags: result.tags }
    app.globalData.userProfile = profile
    saveProfile(profile)
    saveReport(nextResult)
    this.setData({ result: decorateReport(nextResult), restored: false })
    console.info("[羽友][assessment] report confirmed", nextResult.id)
    wx.showToast({ title: "已保存到我的资料", icon: "success" })
  },

  clearLastReport() {
    clearReports()
    this.setData({ status: "idle", error: "", result: null, videoName: "", videoMeta: "", restored: false, trainingPlan: null, aiStatus: "idle", aiStatusLabel: "待生成" })
    wx.showToast({ title: "已清除最近报告", icon: "success" })
  },

  retry() { this.setData({ status: "idle", error: "", result: null, videoName: "", videoMeta: "", restored: false, trainingPlan: null, aiStatus: "idle", aiStatusLabel: "待生成" }) }
})
