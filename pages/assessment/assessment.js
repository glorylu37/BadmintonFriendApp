Page({
  data: {
    status: "idle",
    videoName: "",
    videoMeta: "",
    result: null,
    error: ""
  },

  chooseVideo() {
    wx.chooseVideo({ sourceType: ["album", "camera"], compressed: false, maxDuration: 60, camera: "back", success: (file) => {
      const name = (file.tempFilePath || "").split("/").pop() || "练习视频.mp4"
      const isMp4 = /\.mp4$/i.test(name)
      const size = file.size || 0
      if (!isMp4) return this.setData({ status: "error", error: "暂只支持 MP4 格式，请重新选择视频。" })
      if (size > 100 * 1024 * 1024) return this.setData({ status: "error", error: "视频不能超过 100MB，请压缩后重新上传。" })
      this.setData({ status: "processing", videoName: name, videoMeta: `${Math.round((size / 1024 / 1024) * 10) / 10 || "<0.1"}MB · 最长60秒`, error: "", result: null })
      this.runDemoAnalysis()
    }, fail: () => this.setData({ status: "idle" }) })
  },

  runDemoAnalysis() {
    setTimeout(() => this.setData({ status: "success", result: { level: "入门至初级", scores: [{ name: "高远球", value: 68, issue: "击球点略低，随挥动作不够完整" }, { name: "步法移动", value: 62, issue: "回中速度较慢，启动前重心偏后" }], tags: ["高远球待提升", "移动恢复待练习"], advice: "先练习无球启动与回中，再进行高远球多球练习。每组 8—10 次，组间休息 60 秒。", basis: "根据视频中肩肘角度、击球点高度与回中轨迹的结构化测评结果生成。", confidence: 0.82, confirmed: false } }), 1200)
  },

  confirmResult() {
    const app = getApp()
    app.globalData.userProfile.level = this.data.result.level
    app.globalData.userProfile.tags = this.data.result.tags
    this.setData({ "result.confirmed": true })
    wx.showToast({ title: "已保存到我的资料", icon: "success" })
  },

  retry() { this.setData({ status: "idle", error: "", result: null, videoName: "" }) }
})
