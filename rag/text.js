'use strict'
// 文本清洗、脱敏、分词与长度估算。所有函数均为纯函数，便于测试与复现。

const HAN = /[\u4e00-\u9fff]/
const ASCII_WORD = /[a-z0-9][a-z0-9_./-]*/g

// 清理 markdown 噪音，保留标题层级标记（用于切片元数据）。
function stripMarkdown(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, '')                        // HTML 注释
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')                    // 图片
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')                 // 链接 -> 仅保留文字
    .replace(/^```[a-zA-Z]*\s*$/gm, '')                      // 代码围栏标记
    .replace(/^\s*>\s?/gm, '')                               // 引用标记
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

// 脱敏：密钥、token、手机号、长十六进制请求号一律替换为占位符。
// 用于满足"不得向外部模型发送敏感数据"的要求。
function redact(text) {
  return String(text || '')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, '[已脱敏密钥]')
    .replace(/\bBearer\s+[A-Za-z0-9._-]{8,}/gi, 'Bearer [已脱敏凭据]')
    .replace(/\b1[3-9]\d{9}\b/g, '[已脱敏手机号]')
    .replace(/\b[0-9a-f]{7,}-[0-9a-f]{6,}\b/gi, '[已脱敏请求号]')
    .replace(/(AI_API_KEY|AppSecret|secret|token)(\s*[=:]\s*)\S+/gi, '$1$2[已脱敏]')
}

// 合并清洗与脱敏，得到入库文本。
function clean(text) {
  return redact(stripMarkdown(text))
}

// 中文虚词（功能字）。双字组里只要含这些字，多半是跨词边界拼出来的噪声（例如"友的""口和"），
// 保留它们会稀释关键词覆盖率，因此分词时直接丢弃。注意这里刻意不含"时""用""大""小"等
// 会出现在"时长""使用""大小"等实词中的字。
const STOP_CHARS = new Set([...'的了是在有和与就都也还又很太我你他她它们个这那哪什么怎呢吗吧啊呀着过但而或及等则于由以并且请让使之其把被从对为会能要该可想说问些'])

// 分词：中文取相邻双字组合（跳过含虚词的字组），英文取小写单词。
function tokenize(text) {
  const value = String(text || '').toLowerCase()
  const tokens = []
  const chars = []
  const flush = () => {
    for (let i = 0; i < chars.length - 1; i += 1) {
      if (!STOP_CHARS.has(chars[i]) && !STOP_CHARS.has(chars[i + 1])) tokens.push(chars[i] + chars[i + 1])
    }
    if (chars.length === 1 && !STOP_CHARS.has(chars[0])) tokens.push(chars[0])
    chars.length = 0
  }
  for (const ch of value) {
    if (HAN.test(ch)) { chars.push(ch); continue }
    flush()
  }
  flush()
  for (const match of value.matchAll(ASCII_WORD)) {
    const word = match[0].replace(/[./]+$/, '')
    if (word.length >= 2 && !/^\d+$/.test(word)) tokens.push(word)
  }
  return tokens
}

// Token 数估算：中文按 1 字 1 token，英文按 4 字符 1 token 近似。
function estimateTokens(text) {
  const value = String(text || '')
  let han = 0
  let other = 0
  for (const ch of value) (HAN.test(ch) ? han += 1 : other += 1)
  return han + Math.ceil(other / 4)
}

// 估算费用（人民币元）。默认按本次实测的计费单价填写，可被调用方覆盖。
function estimateCostCny(promptTokens, completionTokens, price = { input: 0, output: 0 }) {
  return (promptTokens / 1000) * price.input + (completionTokens / 1000) * price.output
}

module.exports = { stripMarkdown, redact, clean, tokenize, estimateTokens, estimateCostCny }
