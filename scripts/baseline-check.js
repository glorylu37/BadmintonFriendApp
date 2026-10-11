// 只读本仓库覆盖前的Git快照，所有wx/云SDK均模拟，不调用真实网络。
const assert = require('node:assert/strict')
const path = require('node:path')
const vm = require('node:vm')
const { spawnSync } = require('node:child_process')
const root = path.resolve(__dirname, '..')
const revision = process.argv[2] || '5ae11b1'
const memory = new Map()
const copy = value => value == null ? value : JSON.parse(JSON.stringify(value))
const wx = { getStorageSync: key => memory.has(key) ? copy(memory.get(key)) : '', setStorageSync: (key, value) => memory.set(key, copy(value)), removeStorageSync: key => memory.delete(key) }
function snapshot(file, extra = '') {
  const result = spawnSync('git', ['show', `${revision}:${file}`], { cwd: root, encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`无法读取基线 ${revision}:${file}`)
  const module = { exports: {} }
  const sandbox = { module, exports: module.exports, wx, console: { warn() {}, info() {}, error() {} }, Date, Math, Number, setTimeout, URL, process: { env: {} }, require(name) {
    if (name === 'wx-server-sdk') return { init() {}, DYNAMIC_CURRENT_ENV: 'baseline' }
    if (name === 'https') return { request() { throw new Error('基线禁止真实网络') } }
    throw new Error(`基线不支持依赖：${name}`)
  } }
  vm.runInNewContext(result.stdout + extra, sandbox, { filename: `${revision}:${file}` })
  return module.exports
}
const validation = snapshot('utils/validation.js')
const storage = snapshot('utils/storage.js')
const analysis = snapshot('utils/analysis-adapter.js')
const ai = snapshot('cloudfunctions/generateTrainingPlan/index.js', '\nmodule.exports = { validPlan }\n')
const input = { tempFilePath: 'wxfile://baseline.mp4', size: 1024 * 1024, duration: 15 }
function record(code, label, observed, expected) {
  assert.equal(observed, expected, `${code}基线与记录不一致`)
  console.log(`[BASELINE ${code}] ${label}: ${JSON.stringify(observed)}`)
}
record('B01', '合法MP4通过', validation.validateVideo(input).ok, true)
record('B02', '非MP4被拒绝', !validation.validateVideo({ ...input, name: 'bad.avi' }).ok, true)
record('B03', '超100MB被拒绝', !validation.validateVideo({ ...input, size: 101 * 1024 * 1024 }).ok, true)
record('B04', '空输入被拒绝', !validation.validateVideo({}).ok, true)
record('B05', '负数大小和时长仍被接受（问题）', validation.validateVideo({ ...input, size: -1, duration: -1 }).ok, true)
const report = analysis.createFallbackAnalysis(validation.validateVideo(input).meta)
storage.saveReport(report)
record('B06', '未确认报告已被缓存（问题）', !!storage.loadLastReport(), true)
memory.set(storage.KEYS.history, { broken: true })
let crashed = false
try { storage.saveReport(report) } catch (error) { crashed = true }
record('B07', '损坏历史对象导致保存抛异常（问题）', crashed, true)
memory.clear()
const badPlan = { summary: '模拟', priority: '模拟', sessions: [{ steps: '不是数组' }, {}], weeklyPlan: [{}, {}, {}], safety: '模拟', evidence: '模拟' }
record('B08', '非法嵌套AI计划被接受（问题）', ai.validPlan(badPlan), true)
storage.saveReport(report); storage.saveReport(report)
record('B09', '同ID重复保存历史数量', wx.getStorageSync(storage.KEYS.history).length, 1)
assert.equal(report.source, 'rule-fallback'); assert.equal(report.confidence, 0.58)
console.log('[BASELINE B10] 无姿态数据仍标规则分析（问题）: ' + JSON.stringify({ source: report.source, confidence: report.confidence, scores: report.scores.map(item => item.value) }))
record('B11', '空姿态JSON仍生成分数（问题）', analysis.normalizeShuttlePoseReview({}, validation.validateVideo(input).meta).scores.length, 3)
storage.saveReport({ ...report, video: { ...report.video, tempFilePath: 'wxfile://not-a-real-video.mp4' } })
record('B12', '临时路径被长期缓存（问题）', !!storage.loadLastReport().video.tempFilePath, true)
console.log('[PASS] 基线取自本仓库 ' + revision + '；只验证JS模块与模拟数据，不代表旧版UI或真实AI运行。')

