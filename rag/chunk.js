'use strict'
// 切分策略：按标题分节；代码块和表格行保持完整，普通段落按句子切分。
// maxChars 是聚合目标；不可拆的代码块/单行表格允许超过目标并记录元数据。

function splitByHeading(text) {
  const sections = []
  let current = { heading: '', level: 0, lines: [] }
  let fence = ''
  const push = () => {
    const body = current.lines.join('\n').trim()
    if (body) sections.push({ heading: current.heading, level: current.level, body })
  }
  for (const line of String(text || '').split('\n')) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)
    if (marker) {
      if (!fence) fence = marker[1][0]
      else if (marker[1][0] === fence) fence = ''
      current.lines.push(line)
      continue
    }
    const match = !fence && /^(#{1,6})\s+(.*)$/.exec(line)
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
  // 英文句点只有在空白/结尾前才是句界，避免拆开 validation.js 或 URL。
  const sentences = paragraph.split(/(?<=[。！？；;])|(?<=[.!?])(?=\s|$)/)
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

function sectionUnits(body, maxChars) {
  const lines = body.split('\n')
  const units = []
  let paragraph = []
  const flushParagraph = () => {
    const value = paragraph.join('\n').trim()
    if (value) for (const content of splitLongParagraph(value, maxChars)) units.push({ content, kind: 'prose' })
    paragraph = []
  }
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const fence = /^\s*(`{3,}|~{3,})/.exec(line)
    if (fence) {
      flushParagraph()
      const block = [line]
      while (++i < lines.length) {
        block.push(lines[i])
        if (new RegExp(`^\\s*${fence[1][0]}{${fence[1].length},}\\s*$`).test(lines[i])) break
      }
      units.push({ content: block.join('\n'), kind: 'code' })
    } else if (/^\s*\|.*\|\s*$/.test(line)) {
      flushParagraph()
      const rows = [line]
      while (i + 1 < lines.length && /^\s*\|.*\|\s*$/.test(lines[i + 1])) rows.push(lines[++i])
      const hasHeader = rows.length > 1 && /^\s*\|[\s:|\-]+\|\s*$/.test(rows[1])
      const header = hasHeader ? rows.slice(0, 2).join('\n') : ''
      let part = header
      for (const row of rows.slice(hasHeader ? 2 : 0)) {
        if (part && part !== header && part.length + row.length + 1 > maxChars) {
          units.push({ content: part, kind: 'table' })
          part = header
        }
        part += (part ? '\n' : '') + row
      }
      if (part) units.push({ content: part, kind: 'table' })
    } else if (!line.trim()) flushParagraph()
    else paragraph.push(line)
  }
  flushParagraph()
  return units
}

// 只重复完整句子；不足以容纳完整句子时不添加重叠，避免把单词或表格行截成前缀。
function completeTail(text, maxChars) {
  if (!maxChars || /(?:^|\n)\s*(?:\||`{3,}|~{3,})/.test(text)) return ''
  const sentences = text.split(/(?<=[。！？；;])|(?<=[.!?])(?=\s|$)/).map(x => x.trim()).filter(Boolean)
  let tail = ''
  for (let i = sentences.length - 1; i >= 0; i -= 1) {
    const candidate = sentences[i] + tail
    if (candidate.length > maxChars) break
    tail = candidate
  }
  return tail
}

function packSection(section, docId, options) {
  const { maxChars, overlapChars } = options
  const chunks = []
  const units = sectionUnits(section.body, maxChars)
  let buffer = ''
  const flush = () => {
    const value = buffer.trim()
    if (value) chunks.push(value)
    buffer = ''
  }
  for (const unit of units) {
    if (buffer && (buffer.length + unit.content.length + 2) > maxChars) flush()
    buffer += (buffer ? '\n\n' : '') + unit.content
  }
  flush()
  // 重叠只取原片段，避免累积复制；代码/表格边界不添加散碎前缀。
  const original = chunks.slice()
  for (let i = 1; i < chunks.length; i += 1) {
    if (/^\s*(?:\||`{3,}|~{3,})/.test(chunks[i])) continue
    const tail = completeTail(original[i - 1], overlapChars)
    if (tail && !chunks[i].startsWith(tail)) chunks[i] = `${tail}\n${chunks[i]}`
  }
  return chunks.map((content, order) => ({
    docId,
    heading: section.heading,
    level: section.level,
    order,
    content,
    atomicOversize: content.length > maxChars + overlapChars + 1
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

module.exports = { splitByHeading, splitLongParagraph, chunkDocument, sectionUnits, completeTail }
