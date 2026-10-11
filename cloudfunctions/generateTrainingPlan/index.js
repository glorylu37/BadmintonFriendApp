const cloud = require("wx-server-sdk")
const https = require("https")

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const DEFAULT_BASE_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1"

function config() {
  return {
    provider: process.env.AI_PROVIDER || "qwen",
    baseUrl: (process.env.AI_BASE_URL || DEFAULT_BASE_URL).replace(/\/$/, ""),
    apiKey: process.env.AI_API_KEY || "",
    model: process.env.AI_MODEL || "qwen-turbo"
  }
}

function compactReport(report) {
  return {
    level: report.level || "待测评",
    confidence: Number(report.confidence || 0),
    scores: (Array.isArray(report.scores) ? report.scores : []).map(item => ({
      name: String(item.name || ""),
      value: Number(item.value || 0),
      issue: String(item.issue || "")
    })),
    tags: Array.isArray(report.tags) ? report.tags.map(String).slice(0, 8) : [],
    basis: String(report.basis || "")
  }
}

function promptFor(report) {
  return `你是一名羽毛球训练教练。请根据以下已经由程序分析得到的结构化测评结果，安排一份安全、可执行、适合入门至初级用户的训练计划。只能使用输入中出现的事实，不得虚构视频细节、真实球速、医学结论或保证效果。\n\n测评结果：${JSON.stringify(compactReport(report))}\n\n请只返回 JSON，不要 Markdown 代码块，字段必须为：\n{"summary":"一句话总结","priority":"最优先训练方向","sessions":[{"name":"训练名称","duration":"例如10分钟","steps":["步骤1","步骤2"],"sets":"组数或次数","rest":"休息安排"}],"weeklyPlan":[{"day":"周一","focus":"训练重点","minutes":30}],"safety":"安全提示","evidence":"说明建议对应了哪些分数或问题"}\n要求：sessions 2 到 4 项，weeklyPlan 3 到 5 天；如果置信度低于0.65，summary 和 safety 必须提醒用户先重新拍摄清晰视频并把建议作为参考。`
}

function parseJson(text) {
  const cleaned = String(text || "").replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim()
  try { return JSON.parse(cleaned) } catch (error) { return null }
}

function validPlan(plan) {
  return !!(plan && typeof plan.summary === "string" && typeof plan.priority === "string" && Array.isArray(plan.sessions) && plan.sessions.length >= 2 && Array.isArray(plan.weeklyPlan) && plan.weeklyPlan.length >= 3 && typeof plan.safety === "string" && typeof plan.evidence === "string")
}

function requestJson(urlString, body, apiKey) {
  return new Promise((resolve, reject) => {
    const target = new URL(urlString)
    const request = https.request({
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port || 443,
      path: `${target.pathname}${target.search}`,
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      timeout: 30000
    }, response => {
      let raw = ""
      response.setEncoding("utf8")
      response.on("data", chunk => { raw += chunk })
      response.on("end", () => {
        if (response.statusCode < 200 || response.statusCode >= 300) return reject(new Error(`AI HTTP ${response.statusCode}`))
        try { resolve(JSON.parse(raw)) } catch (error) { reject(new Error("AI returned invalid JSON")) }
      })
    })
    request.on("timeout", () => request.destroy(new Error("AI request timeout")))
    request.on("error", reject)
    request.write(JSON.stringify(body))
    request.end()
  })
}

exports.main = async (event) => {
  const report = event && event.report ? event.report : {}
  const settings = config()
  if (!settings.apiKey || !settings.model) return { ok: false, code: "ai-not-configured", message: "微信云函数尚未配置 AI_API_KEY 或 AI_MODEL。" }
  const body = {
    model: settings.model,
    temperature: 0.2,
    max_tokens: 1600,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: "你输出严格、简洁、可执行的羽毛球训练建议。" },
      { role: "user", content: promptFor(report) }
    ]
  }
  try {
    const payload = await requestJson(`${settings.baseUrl}/chat/completions`, body, settings.apiKey)
    const content = payload && payload.choices && payload.choices[0] && payload.choices[0].message && payload.choices[0].message.content
    const plan = parseJson(content)
    if (!validPlan(plan)) return { ok: false, code: "ai-invalid-response", message: "AI 返回内容未通过结构校验。" }
    return { ok: true, provider: settings.provider, model: settings.model, plan: { ...plan, generatedAt: new Date().toISOString() } }
  } catch (error) {
    console.error("[羽友][ai] generate plan failed", error)
    return { ok: false, code: "ai-request-failed", message: "AI 服务暂时不可用，请继续使用规则建议。" }
  }
}
