'use strict'
// 上下文组织：把检索片段去重、精简并按预算拼成可送入模型的上下文。
// 记录精简前后的字符数与 Token 估算，便于实验报告的"上下文工程"对比。
const { tokenize, estimateTokens } = require('./text')
const config = require('./config')

function similarity(a, b) {
  const setA = new Set(tokenize(a))
  const setB = new Set(tokenize(b))
  if (!setA.size || !setB.size) return 0
  let hit = 0
  for (const token of setA) if (setB.has(token)) hit += 1
  return hit / new Set([...setA, ...setB]).size
}

function sameSource(a, b) {
  return a.source === b.source && a.heading === b.heading
}

// 去重规则：同一文档同一标题下只保留分数最高的片段；跨片段相似度超过 0.75 的丢弃。
function dedupe(items, threshold = 0.75) {
  const kept = []
  const dropped = []
  for (const item of items) {
    const duplicate = kept.find(exist => sameSource(exist, item) || similarity(exist.content, item.content) > threshold)
    if (duplicate) dropped.push({ ...item, reason: sameSource(duplicate, item) ? 'same-section' : 'near-duplicate' })
    else kept.push(item)
  }
  return { kept, dropped }
}

// 输入：检索结果 top 片段；输出：上下文文本、来源编号、精简统计。
function buildContext(items, options = {}) {
  const maxChars = options.maxChars || config.context.maxChars
  const maxTokens = options.maxTokens || config.context.maxTokens
  const candidates = items.filter(item => item.score > 0)
  const { kept, dropped } = dedupe(candidates)
  const used = []
  const overflow = []
  let chars = 0
  let tokens = 0
  for (const item of kept) {
    const cost = item.chars + 40
    if (chars + cost > maxChars || tokens + item.chars > maxTokens) { overflow.push({ ...item, reason: 'over-budget' }); continue }
    chars += cost
    tokens += estimateTokens(item.content)
    used.push(item)
  }
  const lines = used.map((item, index) => `[来源${index + 1}] ${item.source} › ${item.heading}\n${item.content}`)
  const contextText = lines.join('\n\n')
  return {
    contextText,
    used: used.map((item, index) => ({
      sourceId: `来源${index + 1}`, id: item.id, source: item.source, heading: item.heading,
      sha256: item.sha256, score: item.score, chars: item.chars, content: item.content
    })),
    dropped: [...dropped, ...overflow],
    stats: {
      beforeChars: candidates.reduce((sum, item) => sum + item.chars, 0),
      afterChars: contextText.length,
      beforeCount: candidates.length,
      afterCount: used.length,
      tokensEstimate: tokens,
      maxChars,
      maxTokens
    },
    isSufficient: used.length > 0
  }
}

module.exports = { buildContext, dedupe, similarity }
