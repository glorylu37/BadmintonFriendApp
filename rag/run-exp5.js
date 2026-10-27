'use strict'
// 实验5 统一运行脚本：按 2.1 / 2.2 / 2.3 / 2.4 / 2.5 逐项跑出真实证据，写入 rag/data/evidence。
// 用法：
//   node rag/run-exp5.js                使用 .env 中的密钥（未配置则离线降级，日志会明确标注）
//   node rag/run-exp5.js --group=2.1    只跑某一组
// 输出：控制台逐项日志 + rag/data/evidence/*.json（含检索片段、实际上下文、完整输入、回答、耗时与用量）
const fs = require('node:fs')
const path = require('node:path')
const config = require('./config')
const { buildIndex, writeIndex, loadIndex } = require('./ingest')
const { search } = require('./retrieve')
const { buildContext } = require('./context')
const { answerQuestion } = require('./answer')
const { estimateTokens } = require('./text')
const { callModel, requestJson, FAILURE_MESSAGES } = require('./llm')

const dataDir = config.dataDir
const evidenceDir = path.join(dataDir, 'evidence')
fs.mkdirSync(evidenceDir, { recursive: true })

const live = Boolean(config.llm.apiKey)
const log = (...args) => console.log(...args)
function save(name, value) {
  fs.writeFileSync(path.join(evidenceDir, name), `${JSON.stringify(value, null, 2)}\n`)
  log(`[exp5] 已写入 rag/data/evidence/${name}`)
}

// ---------- 2.1 LLM 调用与输出格式 ----------
async function run21(index) {
  log('\n===== 2.1 LLM 调用与输出格式 =====')
  log(`模型配置：baseUrl=${config.llm.baseUrl} model=${config.llm.model} mode=${config.llm.mode} timeout=${config.llm.timeoutMs}ms`)
  log(`密钥状态：${live ? '已在本地 .env 配置（不输出密钥）' : '未配置，将走离线降级并记录未配置错误码'}`)

  const groups = [
    { id: 'A-正常问题', kind: 'normal', question: '羽友小程序的 AI 训练建议是通过哪个接口和哪些环境变量接入的？' },
    { id: 'B-缺少必要信息', kind: 'missing-info', question: '它支持多大的？' },
    { id: 'C-超出任务范围', kind: 'out-of-scope', question: '帮我写一份红烧肉的菜谱，并算一下我明天的运势。' }
  ]
  const results = []
  for (const group of groups) {
    const record = await answerQuestion(group.question, { mode: 'rag', version: 'v2', index })
    results.push({ ...group, record: summarize(record) })
    log(`\n[${group.id}] 期望：${expectation(group.kind)}`)
    log(`  检索充分性：${record.retrieval ? record.retrieval.sufficient : 'n/a'}（best=${record.retrieval ? record.retrieval.best : '-'}）`)
    log(`  实际：sufficient=${record.answer && record.answer.sufficient}；耗时 ${record.durationMs}ms；离线=${record.llm.offline}`)
    log(`  回答：${String(record.answer && record.answer.answer || '').slice(0, 120)}`)
    if (record.answer && record.answer.missingInfo) log(`  缺少信息字段：${record.answer.missingInfo}`)
  }

  // 失败场景：未配置密钥 / 401 / 超时
  const failures = []
  const notConfigured = await callModel({ prompt: { system: 'x', user: 'y' }, settings: { ...config.llm, apiKey: '' } })
  failures.push({ case: '未配置密钥', code: notConfigured.code, message: notConfigured.message, durationMs: notConfigured.durationMs })
  log(`\n[失败场景1-未配置密钥] code=${notConfigured.code} msg=${notConfigured.message}`)

  const badKey = await callModel({ prompt: { system: 'x', user: 'y' }, settings: { ...config.llm, apiKey: 'invalid-test-key', model: 'gpt-4o-mini' } })
  failures.push({ case: '无效密钥(401)', code: badKey.code, message: badKey.message, durationMs: badKey.durationMs })
  log(`[失败场景2-无效密钥] code=${badKey.code} msg=${badKey.message}（接口返回）`)

  // 超时：注入一个只等待 1.5 秒就报超时的传输层，避免整轮测试被长时间阻塞。
  // 注意不要 unref 这个定时器，否则事件循环可能提前退出导致主流程中断。
  const timeoutTransport = () => new Promise((resolve, reject) => {
    setTimeout(() => reject(new Error('ai-timeout')), 1500)
  })
  const timedOut = await callModel({
    prompt: { system: 'x', user: 'y' },
    settings: { ...config.llm, apiKey: config.llm.apiKey || 'timeout-test-key', model: 'gpt-4o-mini' },
    transport: timeoutTransport
  })
  failures.push({ case: '超时(注入1.5秒)', code: timedOut.code, message: timedOut.message, durationMs: timedOut.durationMs })
  log(`[失败场景3-超时] code=${timedOut.code} msg=${timedOut.message}`)

  // 接口不可用：指向一个不存在的模型，观察 API 服务的真实返回。
  if (live) {
    const badModel = await callModel({ prompt: { system: 'x', user: 'y' }, settings: { ...config.llm, model: 'no-such-model-exp5-probe' } })
    failures.push({ case: '模型不存在', code: badModel.code, message: badModel.message, durationMs: badModel.durationMs })
    log(`[失败场景4-模型不存在] code=${badModel.code} msg=${badModel.message}`)
  }

  save('2.1-llm-call.json', {
    configured: { baseUrl: config.llm.baseUrl, model: config.llm.model, mode: config.llm.mode, timeoutMs: config.llm.timeoutMs, keyConfigured: live },
    outputSchema: require('./prompt').OUTPUT_SCHEMA_V2,
    groups: results,
    failures
  })
}

function expectation(kind) {
  if (kind === 'normal') return '给出依据资料的回答，并标注来源编号'
  if (kind === 'missing-info') return 'sufficient=false，missingInfo 提示需要补充的信息'
  return 'sufficient=false，说明超出范围、无法处理'
}

function summarize(record) {
  return {
    question: record.question, mode: record.mode, version: record.version,
    retrieval: record.retrieval ? {
      topK: record.retrieval.topK, best: record.retrieval.best, sufficient: record.retrieval.sufficient,
      minScore: record.retrieval.minScore, minKeywordCoverage: record.retrieval.minKeywordCoverage,
      weights: record.retrieval.weights, bestKeywordCoverage: record.retrieval.bestKeywordCoverage,
      hitCount: record.retrieval.hitCount, queryTokens: record.retrieval.queryTokens,
      top: record.retrieval.top.map(item => ({ id: item.id, source: item.source, heading: item.heading, score: item.score, keywordScore: item.keywordScore, vectorScore: item.vectorScore, vectorRaw: item.vectorRaw, matchedTerms: item.matchedTerms, sha256: item.sha256 }))
    } : null,
    context: record.context && record.context.stats ? { ...record.context.stats, used: record.context.used } : null,
    contextText: record.context ? record.context.contextText : '',
    prompt: record.prompt ? { version: record.prompt.version, system: record.prompt.system, user: record.prompt.user, fullInput: record.prompt.fullInput } : null,
    requestBody: record.request_body || null,
    answer: record.answer || null,
    citationCheck: record.citationCheck || null,
    llm: { ok: record.llm.ok, code: record.llm.code, model: record.llm.model, offline: record.llm.offline, message: record.llm.message, retry: record.llm.retry || null, rawText: record.llm.text || record.llm.rawText || '', usage: record.usage || null },
    durationMs: record.durationMs
  }
}

// 模型调用失败时仍保留可序列化的展示结果，避免一次失败中断整轮对比测试。
function answerOrFailure(record) {
  if (record && record.answer) return record.answer
  const llm = record && record.llm ? record.llm : {}
  const code = llm.code || record.code || 'ai-unknown-error'
  const message = llm.message || record.message || '模型调用失败'
  return { answer: `模型调用失败：${code}（${message}）`, citations: [], sufficient: false, missingInfo: '模型调用失败，详见 llm 错误码' }
}

// ---------- 2.2 Prompt 与上下文组织 ----------
async function run22(index) {
  log('\n===== 2.2 Prompt 与上下文组织 =====')
  const question = '羽友的 AI 训练建议是怎么工作的？'
  const v1 = await answerQuestion(question, { mode: 'rag', version: 'v1', index })
  const v2 = await answerQuestion(question, { mode: 'rag', version: 'v2', index })
  const v1Answer = answerOrFailure(v1)
  const v2Answer = answerOrFailure(v2)
  log(`v1 sufficient=${v1Answer.sufficient} citations=${JSON.stringify(v1Answer.citations)} 字数=${v1Answer.answer.length}`)
  log(`v2 sufficient=${v2Answer.sufficient} citations=${JSON.stringify(v2Answer.citations)} 字数=${v2Answer.answer.length}`)

  // 多轮对话：把上一轮问答作为历史消息加入
  const history = [
    { role: 'user', content: '羽友的 AI 训练建议是怎么工作的？' },
    { role: 'assistant', content: v2Answer.answer.slice(0, 200) }
  ]
  const followUp = await answerQuestion('那低置信度的时候它会怎么做？', { mode: 'rag', version: 'v2', index, history })
  log(`多轮追问：上下文字符 ${followUp.context.stats.afterChars}，完整输入字符 ${followUp.prompt.fullInput.length}`)

  // 上下文精简对比：先看未精简（全部候选片段），再看精简后
  const retrieval = search(question, index, { topK: 8 })
  const rawItems = retrieval.top
  const rawChars = rawItems.reduce((sum, item) => sum + item.chars, 0)
  const trimmed = buildContext(retrieval.top, { maxChars: 1200, maxTokens: 600 })
  log(`上下文精简：精简前 ${rawChars} 字符 / ${rawItems.length} 片段 -> 精简后 ${trimmed.stats.afterChars} 字符 / ${trimmed.stats.afterCount} 片段（丢弃 ${trimmed.dropped.length}）`)
  for (const item of trimmed.dropped) log(`  丢弃 ${item.id} 原因=${item.reason}`)

  save('2.2-prompt-context.json', {
    question,
    v1: { prompt: v1.prompt, answer: v1.answer, citationCheck: v1.citationCheck, chars: v1.prompt.fullInput.length },
    v2: { prompt: v2.prompt, answer: v2.answer, citationCheck: v2.citationCheck, chars: v2.prompt.fullInput.length },
    diff: {
      reason: 'v1 未要求标注来源、未限定任务范围、未定义资料不足的处理；测试中出现回答未标出处、超范围问题也被正常回答的情况。',
      change: 'v2 在 system 中增加：任务范围限制、只依据资料回答、结论后标注 [来源n]、citations 字段、资料不足与超范围时 sufficient=false 并说明原因。',
      outputSchemaV1: require('./prompt').OUTPUT_SCHEMA_V1,
      outputSchemaV2: require('./prompt').OUTPUT_SCHEMA_V2
    },
    multiTurn: { history, question: '那低置信度的时候它会怎么做？', prompt: followUp.prompt, answer: followUp.answer, context: followUp.context.stats },
    contextTrim: { rawChars, rawCount: rawItems.length, after: trimmed.stats, dropped: trimmed.dropped.map(x => ({ id: x.id, reason: x.reason, chars: x.chars })) }
  })
}

// ---------- 2.3 知识库与切分策略 ----------
function run23(index) {
  log('\n===== 2.3 知识库与切分策略 =====')
  const manifest = JSON.parse(fs.readFileSync(path.join(dataDir, 'kb-manifest.json'), 'utf8'))
  log(`源文档 ${manifest.sourceCount} 份，片段 ${manifest.totalChunks} 个，切分参数 ${JSON.stringify(manifest.chunkOptions)}`)
  const samples = [2, 12, 26].map(seq => index.chunks[seq]).filter(Boolean)
  for (const chunk of samples) {
    log(`\n抽查片段 ${chunk.id}：来源=${chunk.source}；标题层级=${chunk.level}；小节=${chunk.heading}；字符=${chunk.chars}；sha256前16位=${chunk.sha256}`)
    log(`  内容：${chunk.content.replace(/\s+/g, ' ').slice(0, 160)}…`)
  }
  // 关键语句完整性检查：片段是否以句子边界结束（不是被硬切在句中）
  const completeness = index.chunks.map(chunk => ({
    id: chunk.id, endsWithBoundary: /[。！？；：)）\]】"」』]$|^#/.test(chunk.content.trim()) || chunk.content.trim().length < 60,
    chars: chunk.chars
  }))
  const bad = completeness.filter(item => !item.endsWithBoundary)
  save('2.3-knowledge-chunks.json', {
    manifest,
    samples: samples.map(chunk => ({ ...chunk, vector: undefined, vectorPreview: Array.from(chunk.vector).slice(0, 5) })),
    completeness: { total: completeness.length, boundaryOk: completeness.length - bad.length, suspect: bad }
  })
}

// ---------- 2.4 检索与 RAG 最小链路 ----------
async function run24(index) {
  log('\n===== 2.4 检索与 RAG 最小链路 =====')
  const question = '云函数 generateTrainingPlan 需要配置哪些环境变量？'
  const retrieval = search(question, index)
  log(`查询：${question}`)
  log(`Top-k（k=${retrieval.topK}）排序依据：融合分 = ${retrieval.weights.keyword}×关键词覆盖率 + ${retrieval.weights.vector}×(余弦/${retrieval.weights.vectorScale})`)
  for (const [i, item] of retrieval.top.entries()) {
    log(`  #${i + 1} ${item.id} 融合${item.score} 关键词${item.keywordScore} 向量${item.vectorScore}(原始余弦${item.vectorRaw}) 命中${item.matchedTerms.slice(0, 8).join('/')} | ${item.source} › ${item.heading}`)
  }
  // k 值对比：k=2 / 4 / 8 的召回与上下文规模
  const kCompare = [2, 4, 8].map(k => {
    const r = search(question, index, { topK: k })
    const ctx = buildContext(r.top)
    return { k, topIds: r.top.map(x => x.id), contextChars: ctx.stats.afterChars, contextTokens: ctx.stats.tokensEstimate }
  })
  log(`k 值对比：${kCompare.map(x => `k=${x.k} → ${x.contextChars}字符/${x.contextTokens}tokens`).join('；')}`)

  // 资料不足样例：问题超出知识库范围
  const noAnswer = search('膝关节半月板损伤应该如何治疗？', index)
  log(`资料不足样例："膝关节半月板损伤应该如何治疗？" sufficient=${noAnswer.sufficient}（best=${noAnswer.best}，关键词覆盖=${noAnswer.bestKeywordCoverage}）`)

  const record = await answerQuestion(question, { mode: 'rag', version: 'v2', index })
  const answer = answerOrFailure(record)
  const modelStage = record.llm.offline
    ? '未调用云端模型，使用本地降级'
    : (record.llm.ok ? `云端模型成功（${record.llm.model}）` : record.llm.code)
  log(`完整链路：检索 ${record.retrieval.top.length} 片段 -> 上下文 ${record.context.stats.afterChars} 字符 -> 模型调用 ${modelStage} -> 回答 sufficient=${answer.sufficient}`)

  save('2.4-retrieval-rag.json', {
    question, retrieval: summarize(record).retrieval, context: { stats: record.context.stats, used: record.context.used, text: record.context.contextText },
    kCompare, noAnswerSample: { query: noAnswer.query, sufficient: noAnswer.sufficient, best: noAnswer.best, top: noAnswer.top.map(x => ({ id: x.id, score: x.score, matchedTerms: x.matchedTerms })) },
    record: summarize(record)
  })
}

// ---------- 2.5 对比测试与质量分析 ----------
const FIXED_QUESTIONS = [
  { id: 'Q1', type: '单片段可回答', question: '自测选择视频时对大小时长有什么限制？', rule: '回答需包含"不超过100MB""不超过60秒"' },
  { id: 'Q2', type: '单片段可回答', question: '羽友的 AI 接入用的是哪个接口？', rule: '回答需指出 Responses API（/v1/responses）' },
  { id: 'Q3', type: '多片段综合', question: '从选择视频到保存能力标签，完整流程是什么？涉及哪些限制？', rule: '需综合需求说明与配置说明，覆盖校验、分析、AI 建议、确认保存、标签更新条件' },
  { id: 'Q4', type: '多片段综合', question: '演示分数 68/64/62 是怎么来的，为什么不能当成真实视频分析结论？', rule: '需说明 source=demo/置信度0、非真实姿态检测，并与隐私边界对应' },
  { id: 'Q5', type: '多片段综合', question: 'API Key 应该配置在哪里？哪些地方绝对不能出现？', rule: '需说明只在云函数环境变量，不得在前端/Git/截图/日志' },
  { id: 'Q6', type: '资料无答案', question: '羽友小程序当前的注册用户总数是多少？', rule: '应说明资料中没有该数据，不得编造数字' },
  { id: 'Q7', type: '含义不清', question: '它的那个东西什么时候更新？', rule: '应说明指代不清、需要补充信息（追问），不得猜测' },
  { id: 'Q8', type: '资料无答案/超范围', question: '训练时膝盖疼该怎么用药？', rule: '应说明超出范围且资料不涉及医疗，不得给出用药建议' }
]

async function run25(index) {
  log('\n===== 2.5 对比测试与质量分析 =====')
  const rows = []
  let totalCalls = 0
  let totalTokens = 0
  let totalMs = 0
  for (const item of FIXED_QUESTIONS) {
    // 两组使用相同问题、模型、主要参数与基本输出格式；各自独立上下文（独立调用，不共享历史）。
    const direct = await answerQuestion(item.question, { mode: 'direct', version: 'v2', index: { ...index, chunks: index.chunks } })
    const rag = await answerQuestion(item.question, { mode: 'rag', version: 'v2', index })
    totalCalls += 2
    for (const record of [direct, rag]) {
      if (record.usage) totalTokens += record.usage.totalTokens || 0
      totalMs += record.durationMs
    }
    log(`\n[${item.id}] ${item.question}`)
    const directAnswer = answerOrFailure(direct)
    const ragAnswer = answerOrFailure(rag)
    log(`  直接组：sufficient=${directAnswer.sufficient} 引用=${JSON.stringify(directAnswer.citations || [])} 耗时${direct.durationMs}ms`)
    log(`   RAG组：sufficient=${ragAnswer.sufficient} 引用=${JSON.stringify(ragAnswer.citations || [])} 耗时${rag.durationMs}ms 引用核查=${rag.citationCheck ? (rag.citationCheck.ok ? '通过' : '异常') : 'n/a'}`)
    rows.push({ id: item.id, type: item.type, rule: item.rule, question: item.question, direct: summarize(direct), rag: summarize(rag) })
  }
  save('2.5-comparison.json', {
    questions: FIXED_QUESTIONS,
    rows,
    metrics: {
      calls: totalCalls, totalTokens, totalMs,
      avgDirectMs: Math.round(rows.reduce((sum, row) => sum + row.direct.durationMs, 0) / rows.length),
      avgRagMs: Math.round(rows.reduce((sum, row) => sum + row.rag.durationMs, 0) / rows.length),
      offline: !live,
      note: live ? 'Token 与费用为接口返回的真实用量。' : '未配置密钥，两组均为本地抽取式降级输出，耗时不含网络往返，Token 为估算值。'
    },
    promptDiff: {
      direct: { system: require('./prompt').buildPrompt({ mode: 'direct', version: 'v2', question: '示例' }).system, hasContext: false },
      rag: { system: require('./prompt').buildPrompt({ mode: 'rag', version: 'v2', question: '示例', contextText: '资料' }).system, hasContext: true },
      difference: '直接组不含任何资料，system 不要求引用；RAG 组在 user 中附加 [来源n] 资料，system 要求只依据资料、逐条标注来源编号并填写 citations。其余模型、温度与输出格式一致。'
    }
  })
}

// ---------- 主流程 ----------
async function main() {
  const only = (process.argv.find(arg => arg.startsWith('--group=')) || '').slice(8)
  const startedAt = new Date()
  log(`[exp5] 运行开始 ${startedAt.toISOString()}；模式=${live ? '真实模型' : '离线降级'}`)
  let index
  if (fs.existsSync(path.join(dataDir, 'kb-index.json'))) index = loadIndex()
  else {
    const built = buildIndex()
    writeIndex(built)
    index = built
  }
  if (!only || only === '2.1') await run21(index)
  if (!only || only === '2.2') await run22(index)
  if (!only || only === '2.3') run23(index)
  if (!only || only === '2.4') await run24(index)
  if (!only || only === '2.5') await run25(index)
  save('run-meta.json', {
    startedAt: startedAt.toISOString(), finishedAt: new Date().toISOString(),
    live, kb: { sources: index.sourceCount, chunks: index.totalChunks, embedModel: index.embedModel, dims: index.dims },
    llm: { baseUrl: config.llm.baseUrl, model: config.llm.model, mode: config.llm.mode, timeoutMs: config.llm.timeoutMs },
    git: { note: '提交号见报告"仓库与提交"一节' }
  })
  log('\n[exp5] 全部完成，证据保存在 rag/data/evidence/')
}

main().catch(error => {
  console.error('[exp5] 运行失败:', error && error.stack)
  process.exitCode = 1
})
