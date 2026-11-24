'use strict'
// RAG 最小链路编排模块（实验5 2.6 的"可调用模块"）。
//
// 依赖：仅 Node 内置模块 + 本目录内 module；需要网络时访问配置的 OpenAI 兼容 API。
// 调用方式：const { answerQuestion, prepareKnowledge } = require('./rag/answer')
// 输入：question(string)、options{mode:'direct'|'rag', version:'v1'|'v2', history, index, settings, transport}
// 输出：结构化记录，含检索片段、实际上下文、完整输入、最终回答、引用核查与耗时。
// 失败返回：{ ok:false, code, message }，code 与实验4云函数保持一致的错误码集合。
const config = require('./config')
const { search } = require('./retrieve')
const { buildContext } = require('./context')
const { buildPrompt } = require('./prompt')
const { tokenize, estimateTokens } = require('./text')
const { callModel, offlineAnswer, validateAnswer } = require('./llm')
const { buildIndex, writeIndex, loadIndex } = require('./ingest')

// 知识库准备方法：读取 docs 源文档 -> 清洗脱敏 -> 切分 -> 建索引 -> 写入 rag/data。
function prepareKnowledge(options) {
  const index = buildIndex(options)
  const manifest = writeIndex(index)
  return { index, manifest }
}

function loadKnowledge() {
  return loadIndex()
}

// 引用核查：引用编号必须存在于上下文；并检查回答是否与该片段有词语支撑关系。
function checkCitations(answer, sources) {
  const text = String(answer.answer || '')
  const answerTokens = new Set(tokenize(text))
  const cited = Array.isArray(answer.citations) ? answer.citations.map(String) : []
  const details = sources.map(source => {
    const sourceTokens = new Set(tokenize(source.content || ''))
    let hit = 0
    for (const token of sourceTokens) if (answerTokens.has(token)) hit += 1
    const support = sourceTokens.size ? Number((hit / sourceTokens.size).toFixed(3)) : 0
    return {
      sourceId: source.sourceId,
      cited: cited.includes(source.sourceId),
      mentionedInAnswer: text.includes(source.sourceId),
      support,
      // 支撑判断：回答与片段共享至少 8% 的词语，或回答显式标注了该来源编号。
      supports: text.includes(source.sourceId) || support >= 0.08
    }
  })
  const invalid = cited.filter(id => !sources.some(source => source.sourceId === id))
  return { ok: invalid.length === 0 && details.filter(d => d.cited).every(d => d.supports), invalid, details, cited }
}

function insufficientAnswer(question) {
  const text = String(question || '')
  if (/(?:用药|吃药|药物|药剂|药品|止痛药|诊断|治疗|膝盖疼|疼痛)/.test(text)) {
    return {
      answer: '此问题涉及医疗诊断或用药，超出羽友小程序问答范围；知识库不提供医学依据，因此不能给出用药建议。',
      citations: [], sufficient: false,
      missingInfo: '如需了解羽友的功能、使用方式或 AI 接入，请提出相关问题'
    }
  }
  if (/(?:它的|他的|她的|那个东西|这个东西|什么时候更新|何时更新)/.test(text)
    && !/(?:功能|版本|资料|知识库|页面|云函数|规则|报告)/.test(text)) {
    return {
      answer: '资料不足：问题中的指代不清，无法确定你问的是哪个功能或资料。',
      citations: [], sufficient: false,
      missingInfo: '请说明具体的功能、资料或版本，以及你想了解的更新时间'
    }
  }
  return {
    answer: '资料不足：知识库中没有检索到足以回答该问题的片段，未调用模型，也不编造答案。',
    citations: [], sufficient: false,
    missingInfo: '请提供更具体的问题，或补充相关资料后再试'
  }
}

async function answerQuestion(question, options = {}) {
  const started = Date.now()
  const mode = options.mode === 'direct' ? 'direct' : 'rag'
  const version = options.version || (mode === 'rag' ? config.prompt.ragVersion : config.prompt.directVersion)
  const settings = options.settings || config.llm
  const index = options.index || loadKnowledge()
  const history = options.history || []
  const record = { mode, version, question, history, startedAt: new Date().toISOString() }

  // 1) 检索（直接调用组跳过这一步，两组保持其他条件一致）
  let retrieval = null
  let contextBuild = { contextText: '', used: [], dropped: [], stats: null, isSufficient: false }
  if (mode === 'rag') {
    retrieval = search(question, index, options.retrieve)
    contextBuild = buildContext(retrieval.top, options.context)
    // 检索结果不足（无候选，或融合分数低于阈值、关键词覆盖过低）时直接返回资料不足提示，不调用模型。
    if (!retrieval.sufficient || !contextBuild.isSufficient) {
      record.retrieval = retrieval
      record.context = contextBuild
      record.answer = insufficientAnswer(question)
      record.llm = { ok: false, code: 'insufficient-context', message: contextBuild.isSufficient
        ? `检索不足（best=${retrieval.best}, 关键词覆盖=${retrieval.bestKeywordCoverage}, 阈值 score≥${retrieval.minScore} 且覆盖≥${retrieval.minKeywordCoverage}）`
        : '上下文预算内没有可用来源，未调用模型。', offline: false }
      record.durationMs = Date.now() - started
      return { ok: true, ...record }
    }
  }

  // 2) 组装 Prompt（区分任务要求与用户问题，加入资料与来源，按需加入历史）
  const prompt = buildPrompt({ mode, version, question, contextText: contextBuild.contextText, history })
  record.retrieval = retrieval
  record.context = contextBuild
  record.prompt = prompt

  // 3) 调用模型；未配置密钥时使用明确标注的本地降级，保证链路可演示
  const sources = contextBuild.used
  const requireCitations = mode === 'rag' && version === 'v2'
  let llm
  if (!settings.apiKey) {
    const data = offlineAnswer({ question, sources })
    const check = validateAnswer(data, { sources, requireCitations })
    llm = { ok: check.ok, code: check.ok ? null : 'ai-invalid-response', message: check.ok ? '本地抽取式降级输出（非模型生成）' : check.errors.join(';'), offline: true, model: 'offline-extractive', data, usage: null, durationMs: 0 }
  } else {
    let result = await callModel({ prompt, settings, transport: options.transport, requireCitations, sources })
    // 部分模型偶尔会返回空内容或非 JSON；只对这一类可恢复格式错误最多重试两次，避免重复发送超时或鉴权请求。
    const retryFailures = []
    for (let attempt = 0; !result.ok && result.code === 'ai-invalid-response'
      && options.retryInvalidResponse !== false && attempt < 2; attempt += 1) {
      retryFailures.push({ code: result.code, message: result.message, responseMeta: result.responseMeta || null })
      result = await callModel({ prompt, settings, transport: options.transport, requireCitations, sources })
    }
    if (retryFailures.length) result = { ...result, retry: { attempted: true, attempts: retryFailures.length, failures: retryFailures } }
    llm = { offline: false, ...result }
  }
  record.llm = llm
  record.request_body = llm.request || null
  record.usage = llm.usage || null
  record.answer = llm.data || null
  record.citationCheck = llm.data ? checkCitations(llm.data, sources) : null
  record.durationMs = Date.now() - started

  if (!llm.ok && !llm.data) return { ok: false, code: llm.code, message: llm.message, ...record }
  return { ok: true, ...record }
}

module.exports = { answerQuestion, prepareKnowledge, loadKnowledge, checkCitations, insufficientAnswer }
