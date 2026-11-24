'use strict'
// 实验5 模块自测：验证清洗脱敏、切分、向量、检索阈值、上下文预算、Prompt 版本、结构化校验与失败处理。
// 运行：node --test rag/tests.js
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const config = require('./config')
const { clean, redact, tokenize, estimateTokens } = require('./text')
const { chunkDocument, splitByHeading } = require('./chunk')
const { fnv1a, documentFrequency, vectorize, cosine, normalize } = require('./embed')
const { search } = require('./retrieve')
const { buildContext, similarity } = require('./context')
const { buildPrompt } = require('./prompt')
const { extractJson, validateAnswer, safeAiFailureCode, chooseModel, modelIds, isAllowedHost, offlineAnswer, requestBody } = require('./llm')
const { answerQuestion, checkCitations } = require('./answer')
const { buildIndex } = require('./ingest')

test('T01 脱敏：密钥、手机号、请求号被替换，原文不残留', () => {
  const input = 'key=sk-abcdefgh12345678 手机 13812345678 reqId=8c5ab4c-1791863907'
  const output = redact(input)
  assert.ok(!output.includes('sk-abcdefgh12345678'))
  assert.ok(!output.includes('13812345678'))
  assert.ok(!output.includes('1791863907'))
  assert.ok(output.includes('[已脱敏'))
})

test('T02 清洗：去掉图片与链接地址，保留链接文字', () => {
  const output = clean('见 [微信配置说明](https://example.com/a) 与 ![图](https://example.com/b.png)')
  assert.ok(output.includes('微信配置说明'))
  assert.ok(!output.includes('example.com'))
})

test('T03 分词：中文取双字组合，英文取单词，忽略纯数字', () => {
  const tokens = tokenize('云函数 cloudFn 100')
  assert.ok(tokens.includes('云函'))
  assert.ok(tokens.includes('函数'))
  assert.ok(tokens.includes('cloudfn'))
  assert.ok(!tokens.includes('100'))
})

test('T04 普通段落：按标题分节，长度在聚合目标及完整句子重叠范围内', () => {
  const text = '# 标题\n\n## 小节A\n\n' + '这是一句测试文本。'.repeat(60) + '\n\n## 小节B\n\n短内容但也需要达到最小长度要求才独立成片段。'
  const chunks = chunkDocument({ docId: 'd.md', text }, config.chunk)
  assert.ok(chunks.length >= 2)
  for (const chunk of chunks) assert.ok(chunk.content.length <= config.chunk.maxChars + config.chunk.overlapChars + 1)
  assert.equal(splitByHeading(text).length, 2)
})

test('T05 向量：同义文本余弦高于无关文本，向量已 L2 归一化', () => {
  const docs = ['云函数环境变量 AI_API_KEY 配置说明', '视频格式与大小校验规则', '开源仓库字段映射关系']
  const df = documentFrequency(docs.map(tokenize))
  const vectors = docs.map(text => vectorize(tokenize(text), df, docs.length, 256))
  const query = vectorize(tokenize('环境变量和 API Key 放在哪里配置'), df, docs.length, 256)
  const scores = vectors.map(vector => cosine(query, vector))
  assert.ok(scores[0] > scores[1])
  assert.ok(scores[0] > scores[2])
  let norm = 0
  for (const value of vectors[0]) norm += value * value
  assert.ok(Math.abs(Math.sqrt(norm) - 1) < 1e-9)
})

test('T06 检索：相关问题判定为资料充足，无关问题判定为资料不足', () => {
  const index = buildIndex()
  const hit = search('云函数需要配置哪些环境变量？', index)
  assert.equal(hit.sufficient, true)
  assert.ok(hit.top[0].keywordScore > 0.5)
  const miss = search('膝关节半月板损伤应该如何治疗？', index)
  assert.equal(miss.sufficient, false)
  assert.equal(miss.top[0].matchedTerms.length, 0)
})

test('T07 检索：Top-k 数量与排序依据字段完整', () => {
  const index = buildIndex()
  const result = search('确认保存后重新进入自测页会怎样？', index, { topK: 3 })
  assert.equal(result.top.length, 3)
  for (const item of result.top) {
    assert.equal(typeof item.keywordScore, 'number')
    assert.equal(typeof item.vectorScore, 'number')
    assert.equal(typeof item.score, 'number')
    assert.ok(item.id && item.source && item.heading)
  }
  assert.ok(result.top[0].score >= result.top[1].score)
})

test('T08 上下文：保留同节不同证据，去掉真正重复内容，超预算有记录', () => {
  const items = [
    { id: 'A1', source: 'a.md', heading: 'H', content: '环境变量说明', chars: 6, score: 9 },
    { id: 'A2', source: 'a.md', heading: 'H', content: '视频时长限制', chars: 6, score: 8 },
    { id: 'B1', source: 'b.md', heading: 'K', content: '环境变量说明', chars: 6, score: 7 }
  ]
  const result = buildContext(items, { maxChars: 100, maxTokens: 200 })
  assert.equal(result.used.length, 2)
  assert.ok(result.used.some(item => item.id === 'A2'))
  assert.ok(result.dropped.some(item => item.reason === 'near-duplicate'))
  const tight = buildContext(items, { maxChars: 20, maxTokens: 200 })
  assert.ok(tight.dropped.some(item => item.reason === 'over-budget'))
})

test('T24 切分：完整配置代码块和表格行不被截断，代码内标题不分节', () => {
  const row = '| T02 | 选择非 MP4 文件 | 明确提示错误 | 保留 validation.js | 通过 |'
  const block = '```text\n# 配置注释不是标题\nAI_BASE_URL=https://example.com/v1\nAI_API_KEY=[已脱敏]\nAI_MODEL=auto\n```'
  const text = `# 配置\n\n前言。\n\n${block}\n\n| 编号 | 输入 | 预期 | 处理 | 结果 |\n|---|---|---|---|---|\n${row}\n${row.replace('T02', 'T03')}\n\n后文。`
  const chunks = chunkDocument({ docId: 'd.md', text: clean(text) }, { maxChars: 90, overlapChars: 20, minChars: 10 })
  assert.equal(splitByHeading(clean(text)).length, 1)
  assert.ok(chunks.some(chunk => chunk.content.includes(block)))
  assert.ok(chunks.some(chunk => chunk.content.includes(row)))
  for (const chunk of chunks) {
    const fences = chunk.content.split('\n').filter(line => /^```/.test(line)).length
    assert.equal(fences % 2, 0)
    for (const line of chunk.content.split('\n').filter(line => line.startsWith('|'))) assert.ok(line.endsWith('|'))
  }
})

test('T25 上下文：英文Token预算使用估算值并包括来源标签，零预算不收录', () => {
  const content = 'AI_BASE_URL=https://example.com/v1 AI_MODEL=auto'
  const items = [{ id: 'A', source: 'a.md', heading: 'H', content, chars: content.length, score: 1 }]
  const result = buildContext(items, { maxChars: 1000, maxTokens: 30 })
  assert.equal(result.used.length, 1)
  assert.ok(result.contextText.length > 30)
  assert.equal(result.stats.tokensEstimate, estimateTokens(result.contextText))
  assert.equal(buildContext(items, { maxChars: 0, maxTokens: 100 }).used.length, 0)
  assert.equal(buildContext(items, { maxChars: 100, maxTokens: 0 }).used.length, 0)
})

test('T09 Prompt：任务要求与用户问题分离，v2 含引用与不足规则，v1 不含', () => {
  const v1 = buildPrompt({ mode: 'rag', version: 'v1', question: '问题', contextText: '[来源1] 资料' })
  const v2 = buildPrompt({ mode: 'rag', version: 'v2', question: '问题', contextText: '[来源1] 资料' })
  assert.ok(v2.system.includes('来源'))
  assert.ok(v2.system.includes('sufficient'))
  assert.ok(!v1.system.includes('citations'))
  assert.ok(v2.user.includes('[来源1]'))
  assert.notEqual(v1.system, v2.system)
  const direct = buildPrompt({ mode: 'direct', version: 'v2', question: '问题' })
  assert.ok(!direct.user.includes('资料'))
})

test('T10 Prompt：多轮历史消息按轮数上限加入', () => {
  const history = [
    { role: 'user', content: '第一问' }, { role: 'assistant', content: '第一答' },
    { role: 'user', content: '第二问' }, { role: 'assistant', content: '第二答' },
    { role: 'user', content: '第三问' }
  ]
  const prompt = buildPrompt({ mode: 'direct', version: 'v2', question: '追问', history })
  assert.ok(prompt.user.includes('历史对话'))
  assert.ok(prompt.user.includes('第二问'))
  assert.ok(!prompt.user.includes('第一问'))
})

test('T11 结构化输出校验：缺字段、类型错误、引用越界都能识别', () => {
  assert.equal(validateAnswer({ answer: 'a', sufficient: true }).ok, true)
  assert.ok(validateAnswer({ sufficient: true }).errors.includes('answer-missing'))
  assert.ok(validateAnswer({ answer: 'a', sufficient: 'yes' }).errors.includes('sufficient-not-boolean'))
  const sources = [{ sourceId: '来源1' }]
  assert.ok(validateAnswer({ answer: 'a', sufficient: true, citations: ['来源2'] }, { sources, requireCitations: true }).errors.some(x => x.startsWith('citations-not-in-context')))
  assert.equal(validateAnswer({ answer: 'a', sufficient: true, citations: ['来源1'] }, { sources, requireCitations: true }).ok, true)
})

test('T12 JSON 容错解析：代码块包裹与前后杂文都能解析', () => {
  assert.deepEqual(extractJson('```json\n{"a":1}\n```'), { a: 1 })
  assert.deepEqual(extractJson('好的，结果是 {"a":1} 以上。'), { a: 1 })
  assert.equal(extractJson('完全不是 JSON'), null)
})

test('T13 失败码映射：400/401/402/403/404/429/timeout/网络异常都归入安全错误码', () => {
  assert.equal(safeAiFailureCode(new Error('ai-http-400')), 'ai-http-400')
  assert.equal(safeAiFailureCode(new Error('ai-http-401')), 'ai-http-401')
  assert.equal(safeAiFailureCode(new Error('ai-http-402')), 'ai-http-402')
  assert.equal(safeAiFailureCode(new Error('ai-http-503')), 'ai-http-503')
  assert.equal(safeAiFailureCode(new Error('ai-timeout')), 'ai-timeout')
  assert.equal(safeAiFailureCode(new Error('socket hang up')), 'ai-network-error')
  assert.equal(safeAiFailureCode(new Error('invalid-ai-endpoint')), 'invalid-ai-endpoint')
})

test('T14 主机白名单：非白名单域名与 http 一律拒绝', () => {
  assert.equal(isAllowedHost(config.llm.host), true)
  assert.equal(isAllowedHost('evil.example.com'), false)
})

test('T15 模型选择：过滤 embedding/语音/图片模型，取第一个文本模型', () => {
  const payload = { data: [{ id: 'text-embedding-3' }, { id: 'whisper-1' }, { id: 'gpt-4o-mini' }, { id: 'gpt-4o' }] }
  assert.equal(chooseModel(payload), 'gpt-4o-mini')
  assert.deepEqual(modelIds(payload), ['text-embedding-3', 'whisper-1', 'gpt-4o-mini', 'gpt-4o'])
})

test('T16 请求体：两种协议分别构造，模型与输出格式一致', () => {
  const prompt = { system: 'S', user: 'U' }
  const responses = requestBody(prompt, 'm1', { mode: 'responses' })
  const chat = requestBody(prompt, 'm1', { mode: 'chat' })
  assert.equal(responses.model, chat.model)
  assert.equal(responses.instructions, chat.messages[0].content)
  assert.equal(responses.input, chat.messages[1].content)
  assert.equal(responses.text.format.type, 'json_object')
  assert.equal(chat.response_format.type, 'json_object')
})

test('T17 引用核查：引用存在且与片段有词语支撑才算通过', () => {
  const sources = [{ sourceId: '来源1', content: '云函数环境变量 AI_API_KEY 只放在云端配置' }]
  const good = checkCitations({ answer: '密钥只放云函数环境变量 [来源1]', citations: ['来源1'] }, sources)
  assert.equal(good.ok, true)
  const bad = checkCitations({ answer: '密钥放在前端即可 [来源9]', citations: ['来源9'] }, sources)
  assert.equal(bad.ok, false)
  assert.ok(bad.invalid.includes('来源9'))
})

test('T18 离线降级：无片段时明确返回资料不足，不编造', () => {
  const result = offlineAnswer({ question: '任意问题', sources: [] })
  assert.equal(result.sufficient, false)
  assert.ok(result.answer.includes('资料不足'))
})

test('T19 模型非 JSON：只对结构化响应错误重试一次并记录首次失败', async () => {
  let attempts = 0
  const transport = async () => {
    attempts += 1
    if (attempts === 1) return { choices: [{ message: { content: '暂时没有结构化结果' } }] }
    return {
      choices: [{ message: { content: '{"answer":"重试成功","sufficient":true,"citations":[],"missingInfo":""}' } }],
      usage: { prompt_tokens: 5, completion_tokens: 6, total_tokens: 11 }
    }
  }
  const record = await answerQuestion('问题', {
    mode: 'direct', version: 'v2', index: buildIndex(),
    settings: { ...config.llm, apiKey: 'test-key', baseUrl: 'https://example.com/v1', model: 'test-model', mode: 'chat' },
    transport
  })
  assert.equal(attempts, 2)
  assert.equal(record.answer.sufficient, true)
  assert.equal(record.llm.retry.attempted, true)
})

test('T20 知识库：源文档存在、片段数量与索引一致、无密钥与手机号残留', () => {
  const index = buildIndex()
  assert.ok(index.sourceCount >= 6)
  assert.ok(index.totalChunks >= 20)
  const raw = JSON.stringify(index)
  assert.ok(!/\bsk-[A-Za-z0-9_-]{8,}/.test(raw))
  // 需带非单词边界，避免误判 sha256 十六进制串里的连续数字。
  assert.ok(!/(^|[^\w])(1[3-9]\d{9})([^\w]|$)/.test(raw))
})

test('T21 长度估算：中英文混合估算为正数且随长度增长', () => {
  const short = estimateTokens('短句')
  const long = estimateTokens('这是一个更长的句子，包含 many english words 和更多中文内容。')
  assert.ok(short > 0 && long > short)
})

test('T22 相似度工具：完全相同为 1，完全不同为 0', () => {
  assert.equal(similarity('云函数环境变量', '云函数环境变量'), 1)
  assert.equal(similarity('云函数环境变量', '膝盖半月板'), 0)
})

test('T23 索引文件：已构建的 kb-index.json 与 kb-manifest.json 存在且可读', () => {
  const indexFile = path.join(config.dataDir, 'kb-index.json')
  const manifestFile = path.join(config.dataDir, 'kb-manifest.json')
  assert.ok(fs.existsSync(indexFile))
  assert.ok(fs.existsSync(manifestFile))
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'))
  assert.equal(manifest.embedModel, config.embed.model)
  assert.equal(manifest.totalChunks, buildIndex().totalChunks)
})

test('T26 检索不足：含糊指代追问具体对象，医疗用药说明范围且均不调用模型', async () => {
  const index = buildIndex()
  let calls = 0
  const options = { index, settings: { ...config.llm, apiKey: 'test-key' }, transport: async () => { calls += 1; throw new Error('unexpected-model-call') } }
  const vague = await answerQuestion('它的那个东西什么时候更新？', options)
  assert.equal(vague.answer.sufficient, false)
  assert.ok(vague.answer.answer.includes('指代不清'))
  assert.ok(vague.answer.missingInfo.includes('功能、资料或版本'))
  const medical = await answerQuestion('训练时膝盖疼该怎么用药？', options)
  assert.equal(medical.answer.sufficient, false)
  assert.ok(medical.answer.answer.includes('超出'))
  assert.ok(medical.answer.answer.includes('不能给出用药建议'))
  assert.equal(calls, 0)
})

test('T27 相关检索但上下文预算为空时不调用模型', async () => {
  let calls = 0
  const record = await answerQuestion('云函数需要配置哪些环境变量？', {
    index: buildIndex(), context: { maxChars: 0 },
    settings: { ...config.llm, apiKey: 'test-key' },
    transport: async () => { calls += 1; throw new Error('unexpected-model-call') }
  })
  assert.equal(record.retrieval.sufficient, true)
  assert.equal(record.context.used.length, 0)
  assert.equal(record.llm.code, 'insufficient-context')
  assert.equal(calls, 0)
})

test('T28 空模型响应：保留每次失败的finish_reason和用量，不保存推理内容', async () => {
  let calls = 0
  const record = await answerQuestion('问题', {
    mode: 'direct', index: buildIndex(),
    settings: { ...config.llm, apiKey: 'test-key', baseUrl: 'https://example.com/v1', model: 'test-model', mode: 'chat' },
    transport: async () => {
      calls += 1
      return { choices: [{ finish_reason: 'length', message: { content: '', reasoning_content: 'private-reasoning' } }], usage: { prompt_tokens: 5, completion_tokens: 1200, total_tokens: 1205 } }
    }
  })
  assert.equal(record.ok, false)
  assert.equal(calls, 3)
  assert.equal(record.llm.responseMeta.finishReason, 'length')
  assert.equal(record.llm.responseMeta.usage.totalTokens, 1205)
  assert.equal(record.llm.retry.failures.length, 2)
  assert.equal(record.llm.retry.failures[0].responseMeta.usage.totalTokens, 1205)
  assert.ok(!JSON.stringify(record.llm.responseMeta).includes('private-reasoning'))
})

test('T29 固定接口问法可检索端点，密钥禁入Git事实包含在实际上下文', () => {
  const index = buildIndex()
  const endpoint = search('羽友的 AI 接入用的是哪个接口？', index)
  assert.equal(endpoint.sufficient, true)
  assert.ok(buildContext(endpoint.top).contextText.includes('/v1/responses'))
  const secret = buildContext(search('API Key 应该配置在哪里？哪些地方绝对不能出现？', index).top)
  assert.ok(secret.contextText.includes('不得提交到 Git'))
})
