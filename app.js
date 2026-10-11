const { DEFAULT_PROFILE } = require('./utils/sample-data')
const { loadProfile } = require('./utils/storage')
const { initCloud } = require('./utils/cloud')
App({ globalData: { userProfile: { ...DEFAULT_PROFILE } }, onLaunch() { initCloud(); this.globalData.userProfile = loadProfile(DEFAULT_PROFILE) } })
