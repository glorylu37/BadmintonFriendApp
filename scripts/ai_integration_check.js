const fs = require("fs")
const path = require("path")

const root = path.resolve(__dirname, "..")
const read = file => fs.readFileSync(path.join(root, file), "utf8")
const assessment = read("pages/assessment/assessment.js")
const wxml = read("pages/assessment/assessment.wxml")
const cloud = read("utils/cloud.js")
const fn = read("cloudfunctions/generateTrainingPlan/index.js")

const checks = [
  [assessment.includes('callCloud("generateTrainingPlan"'), "原生测评页调用 AI 云函数"],
  [assessment.includes("trainingPlan") && assessment.includes("aiStatus"), "原生测评页保存 AI 结果状态"],
  [wxml.includes("AI 个性化训练安排"), "原生结果页展示 AI 训练安排"],
  [cloud.includes("wx.cloud.callFunction"), "前端使用微信云开发调用"],
  [fn.includes("AI_API_KEY") && fn.includes("/chat/completions"), "云函数读取密钥并调用兼容接口"],
  [fn.includes("ai-invalid-response") && fn.includes("ai-request-failed"), "云函数包含异常降级"],
  [!root.toString().includes("移动应用开发"), "检查目标为软件应用开发原生项目"]
]

for (const [ok, label] of checks) {
  if (!ok) throw new Error(`[FAIL] ${label}`)
  console.log(`[PASS] ${label}`)
}
