const { loadProfile } = require("./utils/storage")
const { initCloud } = require("./utils/cloud")

App({
  globalData: {
    userProfile: {
      nickname: "羽球新人",
      region: "武汉",
      availability: "周末晚上",
      level: "待测评",
      tags: ["等待首次测评"],
      displayVideo: "",
      displayVideoPublic: false
    }
  },
  onLaunch() {
    initCloud()
    this.globalData.userProfile = loadProfile(this.globalData.userProfile)
  }
})
