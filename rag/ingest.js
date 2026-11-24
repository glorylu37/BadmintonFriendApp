'use strict'
// 知识库准备：读取 docs 源文档 -> 清洗脱敏 -> 切分 -> 计算 df/向量 -> 写出索引。
// 命令行用法：node rag/ingest.js
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const config = require('./config')
const { clean, tokenize, estimateTokens } = require('./text')
const { chunkDocument } = require('./chunk')
const { documentFrequency, vectorize, toArray } = require('./embed')

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex')
}

// 读取并清洗源文档；报告被脱敏的敏感片段数量，便于在实验报告里记录隐私处理。
function loadSources(sources = config.sources) {
  const docs = []
  for (const relative of sources) {
    const absolute = path.join(config.root, relative)
    const raw = fs.readFileSync(absolute, 'utf8')
    const redacted = clean(raw)
    const redactedCount = (raw.match(/\bsk-[A-Za-z0-9_-]{8,}/g) || []).length
      + (raw.match(/\b1[3-9]\d{9}\b/g) || []).length
      + (raw.match(/\b[0-9a-f]{7,}-[0-9a-f]{6,}\b/gi) || []).length
    const titleMatch = /^#\s+(.+)$/m.exec(raw)
    docs.push({
      docId: relative,
      path: relative,
      title: (titleMatch ? titleMatch[1].trim() : '') || path.basename(relative),
      text: redacted,
      rawChars: raw.length,
      chars: redacted.length,
      redactedCount,
      sha256: sha256(redacted)
    })
  }
  return docs
}

function buildIndex({ sources = config.sources } = {}) {
  const docs = loadSources(sources)
  const chunkOptions = config.chunk
  const chunks = []
  const sourceStats = []
  for (const doc of docs) {
    const docChunks = chunkDocument(doc, chunkOptions)
    sourceStats.push({
      docId: doc.docId, path: doc.path, title: doc.title,
      rawChars: doc.rawChars, chars: doc.chars, redactedCount: doc.redactedCount,
      chunkCount: docChunks.length, sha256: doc.sha256
    })
    for (const chunk of docChunks) chunks.push({ ...chunk, source: doc.docId, title: doc.title })
  }
  const tokenLists = chunks.map(chunk => tokenize(chunk.content))
  const df = documentFrequency(tokenLists)
  const total = chunks.length
  const records = chunks.map((chunk, index) => ({
    id: `S${String(index + 1).padStart(3, '0')}`,
    docId: chunk.docId,
    source: chunk.source,
    title: chunk.title,
    heading: chunk.heading,
    level: chunk.level,
    order: chunk.order,
    seq: chunk.seq,
    chars: chunk.content.length,
    tokens: estimateTokens(chunk.content),
    sha256: sha256(chunk.content).slice(0, 16),
    content: chunk.content,
    atomicOversize: chunk.atomicOversize,
    vector: toArray(vectorize(tokenLists[index], df, total, config.embed.dims))
  }))
  return {
    builtAt: new Date().toISOString(),
    embedModel: config.embed.model,
    dims: config.embed.dims,
    gram: config.embed.gram,
    chunkOptions,
    sourceCount: docs.length,
    sources: sourceStats,
    totalChunks: total,
    df: Object.fromEntries(df),
    // 检索函数需要 Map 形态的 df；同时保留 JSON 友好的 df 对象，便于写入索引文件。
    dfMap: df,
    chunks: records
  }
}

function writeIndex(index, dataDir = config.dataDir) {
  fs.mkdirSync(dataDir, { recursive: true })
  // dfMap 是运行时用的 Map，落盘时用 JSON 友好的 df 对象即可。
  const { dfMap, ...persisted } = index
  fs.writeFileSync(path.join(dataDir, 'kb-index.json'), JSON.stringify(persisted))
  const manifest = {
    builtAt: index.builtAt,
    embedModel: index.embedModel,
    dims: index.dims,
    chunkOptions: index.chunkOptions,
    sourceCount: index.sourceCount,
    totalChunks: index.totalChunks,
    sources: index.sources
  }
  fs.writeFileSync(path.join(dataDir, 'kb-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  return manifest
}

function loadIndex(dataDir = config.dataDir) {
  const file = path.join(dataDir, 'kb-index.json')
  if (!fs.existsSync(file)) throw new Error('kb-index-missing')
  const index = JSON.parse(fs.readFileSync(file, 'utf8'))
  index.dfMap = new Map(Object.entries(index.df || {}))
  for (const chunk of index.chunks) chunk.vector = Float64Array.from(chunk.vector)
  return index
}

if (require.main === module) {
  const index = buildIndex()
  const manifest = writeIndex(index)
  console.log('[exp5][ingest] 源文档数量:', manifest.sourceCount)
  console.log('[exp5][ingest] 片段总数:', manifest.totalChunks)
  console.log('[exp5][ingest] 嵌入模型:', manifest.embedModel, '维度:', manifest.dims)
  for (const item of manifest.sources) {
    console.log(`[exp5][ingest] ${item.path} -> 片段 ${item.chunkCount}，脱敏 ${item.redactedCount} 处`)
  }
}

module.exports = { buildIndex, writeIndex, loadIndex, loadSources, sha256 }
