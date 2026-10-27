'use strict'
// 命令行入口：从问题输入到显示回答与出处的完整过程（实验5 2.6）。
// 用法：
//   node rag/ask.js "羽友的 AI 接入用哪个接口？"
//   node rag/ask.js --mode=direct "羽友支持哪些视频格式？"
//   node rag/ask.js --json "问题"     只输出 JSON 记录，便于脚本采集
const { answerQuestion, loadKnowledge } = require('./answer')

function parseArgs(argv) {
  const options = { mode: 'rag', json: false, question: '' }
  for (const item of argv) {
    if (item === '--json') options.json = true
    else if (item.startsWith('--mode=')) options.mode = item.slice(7)
    else if (!options.question) options.question = item
  }
  return options
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (!options.question) {
    console.error('用法：node rag/ask.js [--mode=direct|rag] [--json] "你的问题"')
    process.exitCode = 1
    return
  }
  const record = await answerQuestion(options.question, { mode: options.mode, index: loadKnowledge() })
  if (options.json) {
    console.log(JSON.stringify(record, null, 2))
    return
  }
  console.log(`问题：${record.question}`)
  console.log(`模式：${record.mode}（Prompt ${record.version}）`)
  if (record.retrieval) {
    console.log(`检索：Top-${record.retrieval.topK}，融合权重 关键词${record.retrieval.weights.keyword}/向量${record.retrieval.weights.vector}`)
    for (const [index, item] of record.retrieval.top.entries()) {
      console.log(`  #${index + 1} ${item.id} ${item.source} › ${item.heading} | 融合${item.score} 关键词${item.keywordScore} 向量${item.vectorScore} 命中词${item.matchedTerms.slice(0, 6).join('/')}`)
    }
  }
  if (record.answer) {
    console.log(`\n回答（sufficient=${record.answer.sufficient}）：\n${record.answer.answer}`)
    console.log(`\n引用：${(record.answer.citations || []).join('、') || '无'}`)
    if (record.answer.missingInfo) console.log(`缺少信息：${record.answer.missingInfo}`)
  } else {
    console.log(`\n调用失败：${record.code} ${record.message}`)
  }
  console.log(`\n耗时：${record.durationMs} ms；模型：${record.llm && record.llm.model}；离线降级：${record.llm && record.llm.offline}`)
}

main().catch(error => {
  console.error('[exp5][ask] 运行失败:', error && error.message)
  process.exitCode = 1
})
