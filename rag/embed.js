'use strict'
// 本地嵌入模型 local-hashing-tfidf-v1。
// 选择理由：资料片段与用户问题都由同一个本地模型转向量，不把项目文档发往外部，
// 满足"知识库不得向外部模型发送敏感数据"的要求，且结果离线可复现。
// 方法：把文本切成特征（中文双字组合、英文单词），用 FNV-1a 哈希映射到 dims 维（带符号），
// 权重 = (1 + log(tf)) * idf，最后做 L2 归一化；相似度用余弦（即归一化后的点积）。

function fnv1a(str) {
  let hash = 0x811c9dc5
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash
}

function features(tokens) {
  const tf = new Map()
  for (const token of tokens) tf.set(token, (tf.get(token) || 0) + 1)
  return tf
}

// 建索引前统计文档频率（df），用于计算 idf。
function documentFrequency(tokenLists) {
  const df = new Map()
  for (const tokens of tokenLists) {
    for (const token of new Set(tokens)) df.set(token, (df.get(token) || 0) + 1)
  }
  return df
}

function idfOf(token, df, total) {
  const value = df.get(token) || 0
  return Math.log(1 + (total - value + 0.5) / (value + 0.5))
}

function vectorize(tokens, df, total, dims) {
  const vector = new Float64Array(dims)
  for (const [token, count] of features(tokens)) {
    const hash = fnv1a(token)
    const index = hash % dims
    const sign = (hash >>> 31) & 1 ? -1 : 1
    vector[index] += sign * (1 + Math.log(count)) * idfOf(token, df, total)
  }
  return normalize(vector)
}

function normalize(vector) {
  let sum = 0
  for (const value of vector) sum += value * value
  const norm = Math.sqrt(sum)
  if (!norm) return vector
  for (let i = 0; i < vector.length; i += 1) vector[i] /= norm
  return vector
}

// 余弦相似度：两个向量都已归一化，点积即为余弦。
function cosine(a, b) {
  let sum = 0
  for (let i = 0; i < a.length; i += 1) sum += a[i] * b[i]
  return sum
}

function toArray(vector) {
  return Array.from(vector, value => Number(value.toFixed(6)))
}

module.exports = { fnv1a, documentFrequency, vectorize, cosine, normalize, toArray, features }
