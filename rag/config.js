'use strict'
// 实验5 RAG 模块配置。
// 只从本地 .env 读取密钥；密钥不写入代码、索引、日志或报告。
const path = require('node:path')

try {
  process.loadEnvFile(path.join(__dirname, '..', '.env'))
} catch (error) {
  // 没有 .env 时使用默认值，脚本会走"未配置"分支并给出明确错误码。
}

const ROOT = path.resolve(__dirname, '..')

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max)
}

const llmConfig = {
  baseUrl: String(process.env.AI_BASE_URL || 'https://zrocode.cc/v1').replace(/\/$/, ''),
  apiKey: String(process.env.AI_API_KEY || ''),
  model: String(process.env.AI_MODEL || 'auto'),
  // zrocode 用 Responses API；其他 OpenAI 兼容服务（DeepSeek、硅基流动等）用 Chat Completions。
  mode: /^chat/i.test(String(process.env.AI_API_MODE || '')) ? 'chat' : 'responses',
  // 主机白名单：默认只允许 zrocode；换供应商时在 .env 里显式列出，避免被改成任意代理。
  allowedHosts: String(process.env.AI_ALLOWED_HOSTS || 'zrocode.cc').split(',').map(x => x.trim().toLowerCase()).filter(Boolean),
  timeoutMs: clamp(Number(process.env.AI_TIMEOUT_MS) || 45000, 5000, 120000)
}
llmConfig.host = llmConfig.allowedHosts[0]
llmConfig.endpointMode = /chat\/?completions$/i.test(llmConfig.baseUrl) ? 'chat' : llmConfig.mode

module.exports = {
  root: ROOT,
  docsDir: path.join(ROOT, 'docs'),
  // 知识库来源：只使用项目 docs 内现有文档，来源明确、不含密钥。
  sources: [
    'docs/requirements-v1.md',
    'docs/wechat-setup.md',
    'docs/wechat-ai-integration.md',
    'docs/opensource-integration.md',
    'docs/exp4-test-matrix.md',
    'docs/migration-test-matrix.md'
  ],
  dataDir: path.join(__dirname, 'data'),
  // 切分：先按标题分节，再按段落聚合成不超过 maxChars 的片段，相邻片段保留 overlapChars 重叠。
  chunk: { maxChars: 400, overlapChars: 60, minChars: 40 },
  // 本地嵌入模型：字符 n-gram 哈希 + TF-IDF 加权，L2 归一化后比较余弦相似度。
  embed: { model: 'local-hashing-tfidf-v1', dims: 512, gram: 2 },
  // 混合检索：关键词(idf 覆盖率) 与 向量(余弦) 加权融合。
  // 阈值由 2.4 的样例抽查确定：可回答问题最低 0.359 / 关键词覆盖 0.378，
  // 无答案问题最高 0.276 / 关键词覆盖 0.273，故取 0.32 与 0.30 作为分界。
  retrieve: {
    topK: 4,
    keywordWeight: 0.5,
    vectorWeight: 0.5,
    vectorScale: 0.3,
    minScore: 0.32,
    minKeywordCoverage: 0.3
  },
  // 上下文工程：送入模型前的预算上限。
  context: { maxChars: 2400, maxTokens: 1200 },
  prompt: { ragVersion: 'v2', directVersion: 'v2', v1Version: 'v1' },
  llm: llmConfig
}
