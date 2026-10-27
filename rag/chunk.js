'use strict'
// 切分策略：先按 markdown 标题分节，再把节内段落聚合成不超过 maxChars 的片段；
// 超长段落按句子边界硬切；相邻片段保留 overlapChars 重叠，减少关键语句被截断。

function splitByHeading(text) {
  const sections = []
  let current = { heading: '', level: 0, lines: [] }
  const push = () => {
    const body = current.lines.join('\n').trim()
    if (body) sections.push({ heading: current.heading, level: current.level, body })
  }
  for (const line of String(text || '').split('\n')) {
    const match = /^(#{1,6})\s+(.*)$/.exec(line)
    if (match) {
      push()
      current = { heading: match[2].trim(), level: match[1].length, lines: [] }
      continue
    }
    current.lines.push(line)
  }
  push()
  return sections
}

function splitLongParagraph(paragraph, maxChars) {
  if (paragraph.length <= maxChars) return [paragraph]
  const sentences = paragraph.split(/(?<=[。！？；;.!?])/)
  const parts = []
  let buffer = ''
  for (const sentence of sentences) {
    if (buffer && (buffer + sentence).length > maxChars) { parts.push(buffer); buffer = '' }
    if (sentence.length > maxChars) {
      if (buffer) { parts.push(buffer); buffer = '' }
      for (let i = 0; i < sentence.length; i += maxChars) parts.push(sentence.slice(i, i + maxChars))
      continue
    }
    buffer += sentence
  }
  if (buffer) parts.push(buffer)
  return parts
}

function packSection(section, docId, options) {
  const { maxChars, overlapChars, minChars } = options
  const chunks = []
  const paragraphs = section.body.split(/\n{2,}/).map(x => x.trim()).filter(Boolean)
  // 表格行作为一个整体段落，避免行内被拆散。
  const units = []
  for (const paragraph of paragraphs) {
    for (const part of splitLongParagraph(paragraph, maxChars)) units.push(part)
  }
  let buffer = ''
  const flush = () => {
    const value = buffer.trim()
    if (value.length >= minChars) chunks.push(value)
    else if (value && chunks.length) chunks[chunks.length - 1] += `\n${value}`
    else if (value) chunks.push(value)
    buffer = ''
  }
  for (const unit of units) {
    if (buffer && (buffer.length + unit.length + 1) > maxChars) flush()
    buffer += (buffer ? '\n' : '') + unit
  }
  flush()
  // 相邻片段重叠：把上一片段末尾 overlapChars 字符拼到下一片段开头。
  for (let i = 1; i < chunks.length; i += 1) {
    const tail = chunks[i - 1].slice(-overlapChars)
    if (!chunks[i].startsWith(tail)) chunks[i] = `${tail}\n${chunks[i]}`
  }
  return chunks.map((content, order) => ({
    docId,
    heading: section.heading,
    level: section.level,
    order,
    content
  }))
}

// 输入：{docId, text}；输出：片段数组，含来源与位置元数据。
function chunkDocument(doc, options) {
  const chunks = []
  for (const section of splitByHeading(doc.text)) {
    for (const chunk of packSection(section, doc.docId, options)) chunks.push(chunk)
  }
  return chunks.map((chunk, index) => ({ ...chunk, seq: index }))
}

module.exports = { splitByHeading, splitLongParagraph, chunkDocument }
