'use strict'
// 实验5补充核验：保留历史证据，重建索引，抽查结构边界，再用独立上下文实测。
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const config = require('./config')
const { buildIndex, writeIndex, loadSources } = require('./ingest')
const { search } = require('./retrieve')
const { buildContext } = require('./context')
const { buildPrompt } = require('./prompt')
const { callModel } = require('./llm')
const { answerQuestion, checkCitations } = require('./answer')
const { estimateTokens } = require('./text')

const output = path.resolve(config.root, '..', '实验5成果', '补充核验_20261124')
fs.mkdirSync(output, { recursive: true })
const save = (name, value) => fs.writeFileSync(path.join(output, name), `${JSON.stringify(value, null, 2)}\n`)
const hash = filename => crypto.createHash('sha256').update(fs.readFileSync(filename)).digest('hex')
const oldEvidence = () => Object.fromEntries(fs.readdirSync(path.join(config.dataDir, 'evidence')).sort().map(name => [name, hash(path.join(config.dataDir, 'evidence', name))]))

function structureReview(index) {
  const tableRows = []
  const codeBlocks = []
  for (const doc of loadSources()) {
    const chunks = index.chunks.filter(chunk => chunk.source === doc.docId)
    for (const row of doc.text.split('\n').filter(line => /^\s*\|.*\|\s*$/.test(line))) {
      tableRows.push({ source: doc.docId, row, foundIn: chunks.filter(chunk => chunk.content.includes(row)).map(chunk => chunk.id) })
    }
    for (const match of doc.text.matchAll(/^```[^\n]*\n[\s\S]*?^```\s*$/gm)) {
      codeBlocks.push({ source: doc.docId, content: match[0].trim(), foundIn: chunks.filter(chunk => chunk.content.includes(match[0].trim())).map(chunk => chunk.id) })
    }
  }
  const fenceErrors = index.chunks.filter(chunk => chunk.content.split('\n').filter(line => /^\s*```/.test(line)).length % 2)
  const samples = [
    index.chunks.find(chunk => chunk.source === 'docs/requirements-v1.md' && chunk.content.includes('waylean/ShuttlePoseReview')),
    index.chunks.find(chunk => chunk.source === 'docs/wechat-setup.md' && chunk.content.includes('AI_BASE_URL=') && chunk.content.includes('AI_MODEL=auto')),
    index.chunks.find(chunk => chunk.source === 'docs/exp4-test-matrix.md' && chunk.content.includes('| T02 |'))
  ].map(chunk => ({ id: chunk.id, source: chunk.source, heading: chunk.heading, chars: chunk.chars, tokens: chunk.tokens, sha256: chunk.sha256, content: chunk.content }))
  return {
    checkedAt: new Date().toISOString(), sourceCount: index.sourceCount, totalChunks: index.totalChunks,
    tableRows: { checked: tableRows.length, intact: tableRows.filter(row => row.foundIn.length).length, details: tableRows },
    codeBlocks: { checked: codeBlocks.length, intact: codeBlocks.filter(block => block.foundIn.length).length, details: codeBlocks },
    fenceErrors: fenceErrors.map(chunk => chunk.id),
    oversizedAtomicChunks: index.chunks.filter(chunk => chunk.atomicOversize).map(chunk => ({ id: chunk.id, chars: chunk.chars })),
    samples,
    note: '原文环境变量四项/三项笔误由本次维护修订为三项；其他历史描述保留。完整表格行和代码块允许超过400字符聚合目标。'
  }
}

async function main() {
  const evidenceBefore = oldEvidence()
  save('00-history-evidence-sha256.json', evidenceBefore)
  const backup = path.join(output, '历史索引备份')
  if (!fs.existsSync(backup)) {
    fs.mkdirSync(backup)
    for (const name of ['kb-index.json', 'kb-manifest.json']) fs.copyFileSync(path.join(config.dataDir, name), path.join(backup, name))
  }
  const index = buildIndex()
  const manifest = writeIndex(index)
  writeIndex(index, path.join(output, '重建索引'))
  save('01-index-manifest.json', manifest)
  const review = structureReview(index)
  save('02-chunk-review.json', review)
  if (review.tableRows.checked !== review.tableRows.intact || review.codeBlocks.checked !== review.codeBlocks.intact || review.fenceErrors.length) throw new Error('structure-review-failed')
  console.log(`[supplement] 索引重建：${index.sourceCount}文档/${index.totalChunks}片段；表格行${review.tableRows.intact}/${review.tableRows.checked}、代码块${review.codeBlocks.intact}/${review.codeBlocks.checked}完整`)

  if (!config.llm.apiKey) throw new Error('ai-not-configured')
  const settings = { ...config.llm }
  console.log(`[supplement] 模型=${settings.model}；协议=${settings.mode}；密钥不输出`)
  const fixed = JSON.parse(fs.readFileSync(path.join(config.dataDir, 'evidence', '2.5-comparison.json'), 'utf8'))
  const results = []
  for (const item of fixed.questions) {
    const result = await answerQuestion(item.question, { index, settings, history: [], retryInvalidResponse: false })
    results.push({ id: item.id, question: item.question, originalRule: item.rule, ...result })
    save('03-rag-fixed-retest.json', { createdAt: new Date().toISOString(), model: settings.model, parameters: { temperature: 0.2, maxTokens: 1200, independentHistory: true }, results })
    console.log(`[supplement] ${item.id}: ok=${result.ok}；sufficient=${result.answer && result.answer.sufficient}；code=${result.code || result.llm.code || 'ok'}；${result.durationMs}ms`)
  }

  // 同一问题、同一Top-8候选、同一模型/参数；仅改变上下文去重和预算。
  const question = '自测选择视频时对大小时长有什么限制？'
  const retrieval = search(question, index, { topK: 8 })
  const candidates = retrieval.top.filter(item => item.score > 0)
  const beforeUsed = candidates.map((item, i) => ({ ...item, sourceId: `来源${i + 1}` }))
  const beforeContext = beforeUsed.map(item => `[${item.sourceId}] ${item.source} › ${item.heading}\n${item.content}`).join('\n\n')
  const after = buildContext(candidates, { maxChars: 1200, maxTokens: 600 })
  const pair = []
  for (const [label, contextText, sources] of [['before', beforeContext, beforeUsed], ['after', after.contextText, after.used]]) {
    const prompt = buildPrompt({ mode: 'rag', version: 'v2', question, contextText, history: [] })
    const llm = await callModel({ prompt, settings, requireCitations: true, sources })
    pair.push({ label, contextChars: contextText.length, contextTokensEstimate: estimateTokens(contextText), inputChars: prompt.fullInput.length, inputTokensEstimate: estimateTokens(prompt.fullInput), outputChars: llm.data ? llm.data.answer.length : 0, prompt, sources, llm, citationCheck: llm.data ? checkCitations(llm.data, sources) : null })
    console.log(`[supplement] 精简${label}：inputChars=${prompt.fullInput.length}；ok=${llm.ok}；${llm.durationMs}ms`)
    save('04-context-before-after.json', { createdAt: new Date().toISOString(), question, controlledConditions: { model: settings.model, mode: settings.mode, temperature: 0.2, maxTokens: 1200, independentContext: true, candidateIds: candidates.map(item => item.id), changedVariable: '上下文重复片段及字符/Token预算' }, afterStats: after.stats, dropped: after.dropped, pair, qualityJudgment: '待人工逐条对照JSON回答与来源，不能只用引用编号有效代替正确性。' })
  }
  const evidenceAfter = oldEvidence()
  const unchanged = JSON.stringify(evidenceBefore) === JSON.stringify(evidenceAfter)
  save('05-history-preservation.json', { evidenceBefore, evidenceAfter, unchanged })
  if (!unchanged) throw new Error('historical-evidence-changed')
  console.log(`[supplement] 历史evidence哈希保持不变=${unchanged}`)
}

if (require.main === module) main().catch(error => { console.error('[supplement] 失败:', error.message); process.exitCode = 1 })
