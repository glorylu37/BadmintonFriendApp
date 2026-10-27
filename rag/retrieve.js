'use strict'
// 混合检索：关键词检索(BM25 与 idf 覆盖率) + 向量检索(余弦) 加权融合。
// 选择理由：项目文档里既有精确术语（接口名、字段名、错误码），也有同义表达；
// 关键词部分保证术语精确命中，向量部分补足表述差异，两者结合优于单独使用。
//
// 关于"排序依据"与阈值：裸余弦在本语料上普遍落在 0.05—0.20，最大值归一化会让最高分恒为 1
// 从而失去绝对含义，因此这里把余弦按 vectorScale 缩放、把关键词覆盖率先限制在
// "问题中确实出现在语料词汇表里的词"上，再取加权和。阈值由 2.3/2.4 的样例抽查确定。
const { tokenize } = require('./text')
const { vectorize, cosine } = require('./embed')
const config = require('./config')

const K1 = 1.2
const B = 0.75

function bm25(queryTokens, chunks, dfMap, total, avgLen) {
  const queryTerms = new Map()
  for (const token of queryTokens) queryTerms.set(token, (queryTerms.get(token) || 0) + 1)
  return chunks.map(chunk => {
    const tokens = chunk._tokens || (chunk._tokens = tokenize(chunk.content))
    const tf = new Map()
    for (const token of tokens) tf.set(token, (tf.get(token) || 0) + 1)
    const matched = []
    let score = 0
    for (const [term, weight] of queryTerms) {
      const count = tf.get(term)
      if (!count) continue
      const df = dfMap.get(term) || 0
      const idf = Math.log(1 + (total - df + 0.5) / (df + 0.5))
      score += weight * idf * (count * (K1 + 1)) / (count + K1 * (1 - B + B * (tokens.length / avgLen)))
      matched.push(term)
    }
    return { keywordRaw: score, matchedTerms: matched }
  })
}

function idfOf(term, dfMap, total) {
  const df = dfMap.get(term) || 0
  return Math.log(1 + (total - df + 0.5) / (df + 0.5))
}

// 关键词覆盖率 = 命中词 idf 之和 / 问题中全部词的 idf 之和。
// 两个关键细节（都由 2.3/2.4 的样例抽查确定）：
// 1) 分母覆盖问题里的所有词，包括资料中不存在的词——问题里越多的词在资料里找不到，命中率越低；
// 2) 单个词的 idf 设上限 IDF_CAP，否则资料中不存在的词 idf 极高，
//    会让正常问题的覆盖率被压到接近 0，也会让单个常见词命中就撑起高分。
const IDF_CAP = 2.5
function keywordVocabulary(queryTokens, dfMap, total) {
  const idf = new Map()
  let sum = 0
  for (const term of new Set(queryTokens)) {
    const value = Math.min(idfOf(term, dfMap, total), IDF_CAP)
    idf.set(term, value)
    sum += value
  }
  return { idf, sum }
}

function clamp01(value) {
  return Math.max(0, Math.min(1, value))
}

// 返回按融合分数排序的候选片段，并给出排序依据（关键词覆盖、向量分、命中词）。
function search(query, index, options = {}) {
  const { topK, minScore, keywordWeight, vectorWeight, vectorScale, minKeywordCoverage } = { ...config.retrieve, ...options }
  const chunks = index.chunks
  const total = chunks.length
  const dfMap = index.dfMap || new Map()
  const lengths = chunks.map(chunk => (chunk._tokens || (chunk._tokens = tokenize(chunk.content))).length)
  const avgLen = lengths.reduce((sum, value) => sum + value, 0) / (total || 1)
  const queryTokens = tokenize(query)

  const keyword = bm25(queryTokens, chunks, dfMap, total, avgLen)
  const queryVector = vectorize(queryTokens, dfMap, total, index.dims)
  const vocab = keywordVocabulary(queryTokens, dfMap, total)

  const ranked = chunks.map((chunk, i) => {
    let hitIdf = 0
    for (const term of new Set(keyword[i].matchedTerms)) hitIdf += (vocab.idf.get(term) || 0)
    const coverage = vocab.sum ? clamp01(hitIdf / vocab.sum) : 0
    const vectorRaw = clamp01(cosine(queryVector, chunk.vector))
    return {
      id: chunk.id, source: chunk.source, title: chunk.title, heading: chunk.heading,
      seq: chunk.seq, chars: chunk.chars, content: chunk.content, sha256: chunk.sha256,
      keywordScore: Number(coverage.toFixed(4)),
      keywordRaw: Number(keyword[i].keywordRaw.toFixed(4)),
      vectorScore: Number(clamp01(vectorRaw / vectorScale).toFixed(4)),
      vectorRaw: Number(vectorRaw.toFixed(4)),
      matchedTerms: keyword[i].matchedTerms,
      score: 0
    }
  })
  for (const item of ranked) item.score = Number((keywordWeight * item.keywordScore + vectorWeight * item.vectorScore).toFixed(4))
  ranked.sort((a, b) => b.score - a.score || a.seq - b.seq)

  const top = ranked.slice(0, topK)
  const best = top[0] ? top[0].score : 0
  // 是否有片段确实命中关键词：按整组 Top-k 判断，而不是只看排名第一的片段。
  const bestKeywordCoverage = top.reduce((max, item) => Math.max(max, item.keywordScore), 0)
  const hitCount = top.filter(item => item.matchedTerms.length > 0).length
  return {
    query,
    queryTokens: [...new Set(queryTokens)].filter(token => dfMap.has(token)),
    topK,
    minScore,
    minKeywordCoverage,
    weights: { keyword: keywordWeight, vector: vectorWeight, vectorScale },
    best,
    bestKeywordCoverage: Number(bestKeywordCoverage.toFixed(4)),
    hitCount,
    // 资料不足判定：融合分数低于经样例检查的阈值，或整组候选的关键词覆盖都过低，或没有片段命中关键词。
    sufficient: Boolean(top.length) && best >= minScore && bestKeywordCoverage >= minKeywordCoverage && hitCount > 0,
    candidates: ranked,
    top
  }
}

module.exports = { search, bm25, keywordVocabulary, idfOf, clamp01 }
