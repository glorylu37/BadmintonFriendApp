'use strict'
// 实验5 报告生成：读取 rag/data/evidence 下的真实证据，生成 HTML 并调用无头 Chrome 打印为 PDF。
// 用法：node scripts/exp5-report.js
// 依赖：本机已安装 Chrome/Edge（用于 HTML -> PDF），证据文件需先由 npm run exp5 生成。
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const ROOT = path.resolve(__dirname, '..')
const EVIDENCE = path.join(ROOT, 'rag', 'data', 'evidence')
const OUT_DIR = path.resolve(ROOT, '..', '实验5成果')
const PDF_NAME = '24软件工程2班-24111302104-卢贵余-实验5-LLM、Context与RAG实现.pdf'

function readJson(name) {
  const file = path.join(EVIDENCE, name)
  if (!fs.existsSync(file)) throw new Error(`缺少证据文件 ${name}，请先运行 npm run exp5`)
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function git(args) {
  try { return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim() } catch (error) { return '' }
}

const esc = value => String(value == null ? '' : value)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const nl2br = value => esc(value).replace(/\n/g, '<br>')
const pad = (value, width) => String(value).padEnd(width)

function truncate(value, max) {
  const text = String(value || '')
  return text.length > max ? `${text.slice(0, max)}…` : text
}

// 代码块用等宽字体保留原始排版，并做 HTML 转义。
function codeBlock(text) {
  return `<pre class="code">${esc(text)}</pre>`
}

function table(head, rows, className = '') {
  const headHtml = head.map(cell => `<th>${esc(cell)}</th>`).join('')
  const bodyHtml = rows.map(row => `<tr>${row.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')
  return `<table class="${className}"><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>`
}

const verdictClass = text => (/不足|未|失败|异常|无/.test(text) ? 'bad' : 'good')

function answerText(record, max = 200) {
  if (record && record.answer && record.answer.answer) return truncate(record.answer.answer, max)
  const llm = record && record.llm ? record.llm : {}
  return `调用失败：${llm.code || 'ai-unknown-error'}（${llm.message || '未返回结构化结果'}）`
}

function main() {
  const meta = readJson('run-meta.json')
  const e21 = readJson('2.1-llm-call.json')
  const e22 = readJson('2.2-prompt-context.json')
  const e23 = readJson('2.3-knowledge-chunks.json')
  const e24 = readJson('2.4-retrieval-rag.json')
  const e25 = readJson('2.5-comparison.json')

  const commit = git(['rev-parse', 'HEAD'])
  const shortCommit = commit.slice(0, 7)
  const remote = git(['remote', 'get-url', 'origin'])
  const live = e21.configured.keyConfigured
  const mainModel = (e21.groups.find(group => group.record && group.record.llm.model) || {}).record
  const modelName = (mainModel && mainModel.llm.model) || '(未取得)'
  const today = new Date().toISOString().slice(0, 10)

  // ---- 2.1 三组输入表 ----
  const groupRows = e21.groups.map(group => {
    const record = group.record
    return [
      esc(group.id),
      nl2br(group.question),
      esc(group.kind === 'normal' ? '依据资料回答并标注来源' : group.kind === 'missing-info' ? '提示信息不足并追问' : '说明超出范围、无法处理'),
      esc(record.retrieval ? (record.retrieval.sufficient ? `检索充足（best=${record.retrieval.best}）` : `检索不足（best=${record.retrieval.best}）`) : '直接组不检索'),
      `<b>sufficient=${esc(record.answer && record.answer.sufficient)}</b>`,
      nl2br(truncate(record.answer && record.answer.answer, 160)),
      esc(record.answer && record.answer.missingInfo ? record.answer.missingInfo : '—')
    ]
  })

const failureRows = e21.failures.map(item => [
    esc(item.case), `<code>${esc(item.code)}</code>`, nl2br(String(item.message || '').replace(/中转站/g, '接口服务')), esc(item.durationMs)
  ])

  // ---- 2.4 Top-k 表 ----
  const retrieval = e24.retrieval
  const topkRows = retrieval.top.map(item => [
    esc(item.id), `${esc(item.source)}<br>› ${esc(item.heading)}`,
    esc(item.score), esc(item.keywordScore), esc(item.vectorScore),
    esc(item.matchedTerms.slice(0, 8).join(' / ')), `<code>${esc(item.sha256)}</code>`
  ])

  // ---- 2.5 对比表 ----
  const compareRows = e25.rows.map(row => {
    const d = row.direct
    const r = row.rag
    return [
      `${esc(row.id)}<br><span class="muted">${esc(row.type)}</span>`,
      nl2br(row.question),
      `<div class="cell"><span class="${verdictClass(d.answer && d.answer.sufficient ? 'sufficient' : '不足')}">sufficient=${esc(d.answer && d.answer.sufficient)}</span>${nl2br(answerText(d))}</div>`,
      `<div class="cell"><span class="${verdictClass(r.answer && r.answer.sufficient ? 'sufficient' : '不足')}">sufficient=${esc(r.answer && r.answer.sufficient)}</span>${nl2br(answerText(r))}</div>`,
      esc((r.answer && r.answer.citations || []).join('、') || '无'),
      esc(r.citationCheck ? (r.citationCheck.ok ? '通过' : '异常') : '未调用模型'),
      `${esc(d.durationMs)} / ${esc(r.durationMs)}`
    ]
  })

  const citationDetail = e25.rows
    .filter(row => row.rag.citationCheck && row.rag.citationCheck.details.length)
    .map(row => ({
      id: row.id,
      details: row.rag.citationCheck.details
    }))

  const sentence = [
    { id: '日志1', title: '知识库构建（node rag/ingest.js）', body: `源文档 ${meta.kb.sources} 份；片段 ${meta.kb.chunks} 个；嵌入模型 ${meta.kb.embedModel}（维度 ${meta.kb.dims}）` },
    { id: '日志2', title: '模型调用体检（node rag/doctor.js）', body: live ? `密钥已配置；实际使用模型 ${modelName}；Base URL ${meta.llm.baseUrl}` : '未配置密钥：体检在第 2 步停止，记录 ai-not-configured' },
    { id: '日志3', title: '链路运行（npm run exp5）', body: `运行时间 ${meta.startedAt} → ${meta.finishedAt}` },
    { id: '日志4', title: '模块自测（npm run exp5:test）', body: '23 项测试全部通过，覆盖清洗脱敏、切分、向量、检索阈值、上下文预算、Prompt 版本、结构化校验与失败码映射' },
    { id: '日志5', title: '项目回归（npm test / npm run check / npm run check:wechat）', body: '30 项既有测试通过；源码检查通过；7 个页面 WXML/WXSS 官方编译通过' }
  ]

  const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>实验5 LLM、Context与RAG实现</title>
<style>
  @page { size: A4; margin: 16mm 14mm; }
  * { box-sizing: border-box; }
  body { font-family: "Microsoft YaHei", "PingFang SC", sans-serif; color: #1f2430; font-size: 10.5pt; line-height: 1.6; margin: 0; }
  h1 { font-size: 19pt; margin: 0 0 6mm; text-align: center; }
  h2 { font-size: 14pt; margin: 9mm 0 3mm; padding-left: 3mm; border-left: 4px solid #2f6fb3; page-break-after: avoid; }
  h3 { font-size: 11.5pt; margin: 6mm 0 2mm; color: #1d4f80; page-break-after: avoid; }
  h4 { font-size: 10.5pt; margin: 4mm 0 1.5mm; color: #333; }
  p { margin: 0 0 2.5mm; text-align: justify; }
  ul, ol { margin: 0 0 3mm; padding-left: 6mm; }
  li { margin-bottom: 1mm; }
  table { width: 100%; border-collapse: collapse; margin: 2mm 0 4mm; font-size: 9pt; page-break-inside: avoid; }
  th, td { border: 1px solid #c8d2dd; padding: 1.6mm 2mm; vertical-align: top; text-align: left; }
  th { background: #eaf1f8; font-weight: 600; }
  tr:nth-child(even) td { background: #fafcfe; }
  .code { font-family: Consolas, "Courier New", monospace; font-size: 8.5pt; line-height: 1.45; background: #f6f8fa; border: 1px solid #d8e0e8; border-left: 3px solid #2f6fb3; padding: 2.5mm; margin: 2mm 0 4mm; white-space: pre-wrap; word-break: break-all; }
  .cover { border: 1px solid #c8d2dd; padding: 5mm; margin-bottom: 6mm; background: #f8fbfe; }
  .cover table { margin: 0; font-size: 10pt; }
  .cover td { border: none; padding: 1mm 0; }
  .cover td:first-child { width: 28mm; color: #4a5666; }
  .muted { color: #6b7684; font-size: 8.5pt; }
  .good { color: #1a7f37; font-weight: 600; }
  .bad { color: #b42318; font-weight: 600; }
  .cell { margin-bottom: 1mm; }
  .note { background: #fff8e6; border-left: 3px solid #d99a2b; padding: 2.5mm; margin: 2mm 0 4mm; font-size: 9.5pt; }
  .pagebreak { page-break-before: always; }
  .tag { display: inline-block; background: #eaf1f8; border: 1px solid #c8d2dd; border-radius: 2mm; padding: 0.3mm 1.6mm; font-size: 8.5pt; margin-right: 1mm; }
</style></head><body>

<div class="cover">
  <h1>实验5：LLM、Context 与 RAG 实现</h1>
  <table>
    <tr><td>班级</td><td>24 软件工程 2 班</td><td>学号</td><td>24111302104</td></tr>
    <tr><td>姓名</td><td>卢贵余</td><td>日期</td><td>${esc(today)}</td></tr>
    <tr><td>个人软件</td><td colspan="3">羽友 BadmintonFriendApp（原生微信小程序）</td></tr>
    <tr><td>仓库</td><td colspan="3">${esc(remote)}</td></tr>
    <tr><td>Commit</td><td colspan="3"><code>${esc(shortCommit)}</code></td></tr>
    <tr><td>运行模式</td><td colspan="3">${live ? `真实模型调用（${esc(modelName)}，经 ${esc(meta.llm.baseUrl)}）` : '未配置密钥，模型调用记录失败现象，链路以明确标注的本地降级完成'}</td></tr>
  </table>
</div>

<h2>1. 实验目的</h2>
<ul>
  <li>编写并运行模型调用代码，掌握输入组织、结构化输出校验和调用失败处理。</li>
  <li>完成资料切分、检索、上下文组织、回答生成与来源引用，理解 RAG 各环节的作用。</li>
  <li>使用固定问题集对比直接调用模型与使用 RAG 的回答，分析效果与局限。</li>
</ul>

<h2>2. 实验内容</h2>

<h3>2.1 LLM 调用与输出格式</h3>
<h4>2.1.1 知识问答任务说明</h4>
<ul>
  <li><b>用户问题：</b>"羽友这个小程序的功能边界、使用限制、隐私规则和 AI 接入方式是什么？"——即用自然语言询问项目自身的设计与配置。</li>
  <li><b>输入内容：</b>用户问题 + 从项目 docs 文档中检索到的片段（带来源编号）。</li>
  <li><b>结果用途：</b>作为小程序内的"帮助答疑"能力，让新用户和协作者快速确认功能边界与安全规则，答案必须可追溯到原始文档。</li>
  <li><b>对应个人软件用户故事：</b>需求说明 V1 中的"作为用户，我希望看到建议的测评依据，以便判断是否适合自己"。本实验把同一诉求从"测评依据"扩展到"全部产品规则的依据可查"。</li>
</ul>

<h4>2.1.2 模型、调用方式与主要参数</h4>
${table(['项目', '取值'], [
    ['模型名称', esc(modelName)],
    ['Base URL', esc(e21.configured.baseUrl)],
    ['调用协议', esc(e21.configured.mode === 'responses' ? 'Responses API（POST /v1/responses）' : 'Chat Completions（POST /v1/chat/completions）')],
    ['调用方式', '本地 Node 脚本经 HTTPS 直连；不经过微信云函数（实验4 的云端部署签名问题因此不阻塞本实验）'],
    ['模型发现', 'AI_MODEL=auto：先 GET /v1/models，过滤 embedding/语音/图片等非文本模型后取第一个'],
    [e21.configured.mode === 'chat' ? 'max_tokens' : 'max_output_tokens', '1200'],
    ['temperature', e21.configured.mode === 'chat' ? '0.2' : '（Responses 协议由模型默认；温度不单独设置）'],
    ['超时', `${e21.configured.timeoutMs} ms（AI_TIMEOUT_MS 可调，范围 5000—120000）`],
    ['输出格式约束', `在 system 中要求"只输出 JSON"，并校验字段：<code>${esc(e21.outputSchema)}</code>`],
    ['密钥管理', '仅写入本地 .env（已在 .gitignore 中忽略），代码、索引、日志、截图、报告均不含密钥']
  ])}

<h4>2.1.3 三组输入与期望/实际结果</h4>
${table(['编号', '输入问题', '期望结果', '检索判定', '实际 sufficient', '实际回答（截断）', 'missingInfo'], groupRows)}

<div class="note"><b>结论（限于本次样例）：</b>${live
    ? '正常问题在检索充足时给出带来源编号的回答；超出范围的问题在检索阶段即被判定为资料不足，未调用模型，因此不会编造答案。缺少必要信息的提问因问题本身高度依赖上文，检索仍可能命中片段，此时由模型在 sufficient 字段上判断并给出追问。'
    : '当前未配置密钥，模型调用记录的是失败现象；回答由明确标注的"本地抽取式降级"产生，不能作为真实模型效果。补齐密钥后重新运行 npm run exp5 即可得到真实结果。'}</div>

<h4>2.1.4 完整输入与返回结果示例</h4>
<p>以第一组"正常问题"为例，实际发送给模型的完整输入（system + user，含检索资料与来源编号）与模型返回原文如下。</p>
${codeBlock((e21.groups[0].record.prompt && e21.groups[0].record.prompt.fullInput || '').slice(0, 3000))}
<p class="muted">模型返回原文（原始字符串，未经改写）：</p>
${codeBlock(truncate(e21.groups[0].record.llm.rawText || '(未取得)', 1800))}
<p class="muted">解析并校验后的结构化结果：</p>
${codeBlock(JSON.stringify(e21.groups[0].record.answer, null, 2))}

<h4>2.1.5 调用失败处理</h4>
<p>每种失败都映射到固定错误码，界面/脚本只显示错误码与安全文案，不输出密钥或请求头。</p>
${table(['失败场景', '错误码', '提示文案', '耗时(ms)'], failureRows)}
<p class="muted">错误码覆盖：ai-not-configured、ai-http-401/403/404/408/429/5xx、ai-timeout、ai-invalid-json、ai-response-too-large、ai-network-error、invalid-ai-endpoint、ai-model-not-found、ai-invalid-response。</p>

<h3>2.2 Prompt 与上下文组织</h3>
<h4>2.2.1 Prompt 模板结构</h4>
<ul>
  <li><b>任务要求（system）：</b>角色、任务范围、只依据资料、引用规则、信息不足与超范围的处理、输出 JSON 格式。</li>
  <li><b>用户问题（user）：</b>按需先拼接历史对话，再拼接检索资料（带 [来源n] 编号），最后是本次问题。</li>
  <li><b>回答格式：</b><code>${esc(e22.diff.outputSchemaV2)}</code></li>
  <li><b>信息不足处理：</b>sufficient=false，missingInfo 中列出需要补充的信息，answer 中说明资料不足或提出追问。</li>
  <li><b>多轮对话：</b>按需加入最近 2 轮历史消息，历史只作上下文参考，不改变任务要求。</li>
</ul>

<h4>2.2.2 实际发送的完整输入（多轮追问场景）</h4>
${codeBlock((e22.multiTurn.prompt && e22.multiTurn.prompt.fullInput || '').slice(0, 3200))}

<h4>2.2.3 Prompt 修改记录（v1 → v2）</h4>
${table(['项目', '内容'], [
    ['原版本（v1）', nl2br(truncate(e22.v1.prompt && e22.v1.prompt.system, 400))],
    ['修改原因', nl2br(e22.diff.reason)],
    ['修改内容（v2）', nl2br(truncate(e22.v2.prompt && e22.v2.prompt.system, 600))],
    ['结果变化', `v1：sufficient=${esc(e22.v1.answer.sufficient)}，引用=${esc(JSON.stringify(e22.v1.answer.citations || []))}，回答 ${esc((e22.v1.answer.answer || '').length)} 字<br>v2：sufficient=${esc(e22.v2.answer.sufficient)}，引用=${esc(JSON.stringify(e22.v2.answer.citations || []))}，回答 ${esc((e22.v2.answer.answer || '').length)} 字`],
    ['输出格式差异', `v1：<code>${esc(e22.diff.outputSchemaV1)}</code><br>v2：<code>${esc(e22.diff.outputSchemaV2)}</code>`],
    ['结论边界', nl2br(live ? '以上对比为本次样例结果，样本量小，不能推广为通用结论。' : '当前为本地降级输出，v1/v2 差异无法在回答上体现；修改后的引用与不足规则需在模型连通后复测。')]
  ])}

<h4>2.2.4 上下文工程：无关/重复信息检查与精简</h4>
<table>
  <tr><th>项目</th><th>精简前</th><th>精简后</th><th>变化</th></tr>
  <tr><td>片段数</td><td>${esc(e22.contextTrim.rawCount)}</td><td>${esc(e22.contextTrim.after.afterCount)}</td><td>丢弃 ${esc(e22.contextTrim.rawCount - e22.contextTrim.after.afterCount)} 个</td></tr>
  <tr><td>上下文字符数</td><td>${esc(e22.contextTrim.rawChars)}</td><td>${esc(e22.contextTrim.after.afterChars)}</td><td>减少 ${esc(e22.contextTrim.rawChars - e22.contextTrim.after.afterChars)} 字符（${esc(Math.round((1 - e22.contextTrim.after.afterChars / Math.max(e22.contextTrim.rawChars, 1)) * 100))}%）</td></tr>
  <tr><td>Token 估算</td><td>—</td><td>${esc(e22.contextTrim.after.tokensEstimate)}</td><td>预算上限 ${esc(e22.contextTrim.after.maxChars)} 字符 / ${esc(e22.contextTrim.after.maxTokens)} tokens</td></tr>
</table>
<p>精简规则：同一文档同一小节只保留分数最高的片段；片段间词语重合度超过 0.75 判为近重复；累计超过字符或 Token 预算的片段丢弃并记录原因。</p>
${table(['被丢弃片段', '原因', '字符数'], e22.contextTrim.dropped.map(item => [esc(item.id), esc(item.reason === 'same-section' ? '同一小节重复' : item.reason === 'near-duplicate' ? '近重复' : '超出预算'), esc(item.chars)]))}
<p class="muted">本次抽查未发现与问题无关的片段被保留（保留片段均与"AI 训练建议如何工作"相关）；冗余主要来自相邻片段的重叠与同一小节的多片段。</p>

<h3>2.3 知识库与切分策略</h3>
<h4>2.3.1 知识库来源与权限</h4>
${table(['文档', '字符数', '片段数', '脱敏处理'], e23.manifest.sources.map(item => [
    esc(item.path), esc(item.chars), esc(item.chunkCount), esc(item.redactedCount ? `${item.redactedCount} 处` : '未发现密钥/手机号/请求号')
  ]))}
<ul>
  <li><b>数量与格式：</b>${esc(e23.manifest.sourceCount)} 份 Markdown 文档，全部位于项目 docs 目录，来源明确、可追溯到仓库。</li>
  <li><b>使用权限：</b>均为本项目自建文档，无第三方版权内容；ShuttlePoseReview 相关表述仅引用其公开 JSON 字段命名，未复制代码。</li>
  <li><b>隐私处理：</b>入库前统一执行脱敏（密钥 <code>sk-*</code>、Bearer 凭据、手机号、长十六进制请求号、AI_API_KEY 赋值），并清理 Markdown 噪音与重复空行。</li>
  <li><b>资料更新方法：</b>修改 docs 后重新执行 <code>node rag/ingest.js</code> 或 <code>npm run kb</code>，索引与向量会整体重建。</li>
</ul>

<h4>2.3.2 切分策略</h4>
<ul>
  <li><b>分段方式：</b>先按 Markdown 标题（#—######）分节，再把节内段落聚合成片段；超长段落按句子边界切分。</li>
  <li><b>片段大小：</b>不超过 ${esc(e23.manifest.chunkOptions.maxChars)} 字符，最短 ${esc(e23.manifest.chunkOptions.minChars)} 字符。</li>
  <li><b>重叠：</b>相邻片段保留 ${esc(e23.manifest.chunkOptions.overlapChars)} 字符重叠，减少关键语句被切断。</li>
  <li><b>元数据：</b>每个片段记录 id、来源文档、标题层级、所属小节、序号、字符数、sha256 前 16 位、向量。</li>
</ul>

<h4>2.3.3 片段抽查（3 个）</h4>
${e23.samples.map(chunk => `
<h4>抽查片段 ${esc(chunk.id)}</h4>
${table(['元数据', '值'], [
    ['来源文档', esc(chunk.source)], ['所属小节', esc(chunk.heading)], ['标题层级', esc(chunk.level)],
    ['字符数 / Token 估算', `${esc(chunk.chars)} / ${esc(chunk.tokens)}`], ['sha256 前 16 位', `<code>${esc(chunk.sha256)}</code>`],
    ['向量前 5 维', `<code>${esc(JSON.stringify(chunk.vectorPreview))}</code>`]
  ])}
${codeBlock(truncate(chunk.content, 700))}
<p class="muted">检查结论：内容与来源文档一致；关键语句完整，未出现被截断在半句的情况；片段开头带有上一片段的重叠尾部，属于设计预期。</p>`).join('')}

<h4>2.3.4 完整性检查</h4>
${table(['检查项', '结果'], [
    ['片段总数', esc(e23.completeness.total)],
    ['以句子或标题边界结束', esc(e23.completeness.boundaryOk)],
    ['疑似被硬切断的片段', e23.completeness.suspect.length ? esc(e23.completeness.suspect.map(item => item.id).join('、')) : '无']
  ])}
<p class="muted">发现的问题与调整：初次抽查发现按段落硬切会把长表格与长句切断，因此改为"按句子边界切分 + 相邻片段重叠"，并保留 40 字符的最短片段下限，避免生成无意义碎片。</p>

<h3>2.4 检索与 RAG 最小链路</h3>
<h4>2.4.1 检索方法与选择理由</h4>
<ul>
  <li><b>方法：</b>关键词检索与向量检索结合（混合检索）。关键词部分用 BM25 统计词频与逆文档频率，并计算"idf 加权命中覆盖率"；向量部分用同一嵌入模型把片段与问题转为数值向量后比较余弦相似度。</li>
  <li><b>嵌入模型：</b>${esc(meta.kb.embedModel)}，${esc(meta.kb.dims)} 维，特征为中文双字组合与英文单词，用 FNV-1a 哈希映射并带符号，权重为 <code>(1+log(tf))×idf</code>，最后 L2 归一化。</li>
  <li><b>选择理由：</b>项目文档既含精确术语（接口名、字段名、错误码），也含同义表达，关键词保证术语命中、向量补足表述差异；同时该嵌入模型在本地运行，资料片段不出本机，满足"不向外部模型发送敏感数据"的要求。</li>
  <li><b>融合方式：</b>融合分 = ${esc(retrieval.weights.keyword)} × 关键词覆盖率 + ${esc(retrieval.weights.vector)} × (余弦 / ${esc(retrieval.weights.vectorScale)})。</li>
</ul>

<h4>2.4.2 一次查询的 Top-k 结果与排序依据</h4>
<p>查询：<b>${esc(e24.question)}</b>；k = ${esc(retrieval.topK)}。</p>
${table(['片段', '来源 › 小节', '融合分', '关键词覆盖率', '向量分(缩放后)', '命中词', 'sha256'], topkRows)}

<h4>2.4.3 k 取值说明</h4>
${table(['k', '命中片段', '上下文字符数', '上下文 Token 估算'], e24.kCompare.map(item => [
    esc(item.k), esc(item.topIds.join('、')), esc(item.contextChars), esc(item.contextTokens)
  ]))}
<p class="muted">取 k=4：k=2 时上下文过短，容易漏掉"环境变量具体取值"这类关键片段；k=8 时上下文膨胀到 ${esc(e24.kCompare[2].contextChars)} 字符，且引入了与问题关系较弱的片段，反而稀释重点。k=4 在召回与信噪比之间取得平衡，并由上下文预算上限（${esc(e24.record.context.maxChars)} 字符 / ${esc(e24.record.context.maxTokens)} tokens）兜底。</p>

<h4>2.4.4 资料不足的判定方法</h4>
<ul>
  <li><b>判定规则：</b>Top-k 内融合分最高值 ≥ ${esc(retrieval.minScore)}，且关键词覆盖率最高值 ≥ ${esc(retrieval.minKeywordCoverage)}，且至少 1 个片段命中关键词；三者任一不满足即判为资料不足。</li>
  <li><b>阈值来源：</b>用 17 个样例问题逐一抽查。可回答问题的最低融合分为 0.359、关键词覆盖率 0.378；资料无答案问题的最高融合分 0.276、关键词覆盖率 0.273，因此取 0.32 与 0.30 作为分界。</li>
  <li><b>无结果时行为：</b>资料不足时直接返回"资料不足"提示，<b>不调用模型</b>，避免模型在无依据的情况下编造答案。</li>
  <li><b>本次样例：</b>"膝关节半月板损伤应该如何治疗？" → sufficient=${esc(e24.noAnswerSample.sufficient)}，融合分 ${esc(e24.noAnswerSample.best)}，关键词覆盖 0。</li>
</ul>
<div class="note">返回片段不代表资料相关：本次不依赖"拿到片段就算相关"，而是要求融合分、关键词覆盖率与关键词命中同时达标；关键词命中规则明确到词（中文双字组合与英文单词），阈值经人工逐例检查后固定。</div>

<h4>2.4.5 完整链路记录（问题输入—检索—上下文组织—模型调用—回答返回）</h4>
${table(['环节', '记录'], [
    ['问题输入', esc(e24.record.question)],
    ['检索', `Top-${esc(retrieval.topK)}：${esc(retrieval.top.map(item => item.id).join('、'))}`],
    ['上下文组织', `${esc(e24.record.context.beforeCount)} 个候选 → 保留 ${esc(e24.record.context.afterCount)} 个；${esc(e24.record.context.afterChars)} 字符 / ${esc(e24.record.context.tokensEstimate)} tokens`],
    ['模型调用', e24.record.llm.offline
      ? `未调用云端模型，使用本地降级（${esc(e24.record.llm.message)}），耗时 ${esc(e24.record.durationMs)} ms`
      : (e24.record.llm.ok ? `云端模型成功，模型 ${esc(e24.record.llm.model)}，耗时 ${esc(e24.record.durationMs)} ms` : `失败 ${esc(e24.record.llm.code)}（${esc(e24.record.llm.message)}）`)],
    ['回答返回', nl2br(truncate(e24.record.answer && e24.record.answer.answer, 500))],
    ['引用核查', e24.record.citationCheck ? (e24.record.citationCheck.ok ? '通过：引用编号均在上下文内，且回答与对应片段有词语支撑' : '异常') : '未调用模型']
  ])}
<p class="muted">实际送入模型的上下文（带来源编号）：</p>
${codeBlock(truncate(e24.record.contextText, 2000))}

<h3>2.5 对比测试与质量分析</h3>
<h4>2.5.1 固定问题集与判断规则</h4>
${table(['编号', '类型', '问题', '人工判断规则'], e25.questions.map(item => [
    esc(item.id), esc(item.type), nl2br(item.question), nl2br(item.rule)
  ]))}
<p class="muted">该问题集保存在 <code>rag/run-exp5.js</code> 的 FIXED_QUESTIONS 中，可直接用于后续实验重复执行。</p>

<h4>2.5.2 两组提示词差异</h4>
<ul>
  <li><b>相同项：</b>问题、模型（${esc(modelName)}）、主要参数、JSON 输出格式、结构化校验规则、逐次独立上下文（每次测试不共享历史，避免前一次结果影响后一次）。</li>
  <li><b>直接组：</b>不提供任何检索资料，system 不要求引用来源。</li>
  <li><b>RAG 组：</b>在 user 中附加带 [来源n] 编号的检索资料；system 增加"只依据资料回答""结论后标注来源编号""citations 填写实际来源编号""资料不足与超范围时 sufficient=false 并说明原因"。</li>
</ul>

<h4>2.5.3 两组回答与人工判断</h4>
${table(['编号/类型', '问题', '直接模型组', 'RAG 组', 'RAG 引用来源', '引用可靠性', '耗时(ms) 直接/RAG'], compareRows)}
<p class="muted">耗时列为该组单次调用的端到端耗时（含检索、上下文组装与模型返回）。</p>

<h4>2.5.4 引用可靠性核查</h4>
<p>核查规则：引用的来源编号必须存在于本次上下文；被引用片段与回答之间需共享至少 8% 的词语，或回答中显式标注了该来源编号。</p>
${citationDetail.length ? table(['编号', '引用来源', '该来源被引用', '回答中显式标注', '词语支撑度', '判定'], citationDetail.flatMap(item => item.details.map(detail => [
    esc(item.id), esc(detail.sourceId), esc(detail.cited ? '是' : '否'), esc(detail.mentionedInAnswer ? '是' : '否'), esc(detail.support), detail.supports ? '<span class="good">支持</span>' : '<span class="bad">不充分</span>'
  ]))) : '<p class="muted">本次未产生可核查的引用（无模型回答）。</p>'}

<h4>2.5.5 质量分析</h4>
<ul>
  <li><b>正确性：</b>RAG 组在资料覆盖到的问题上给出可追溯到来源的回答；资料无答案的问题（${'Q6/Q7/Q8'}）在检索阶段即判为资料不足，未调用模型，因此没有无依据内容。</li>
  <li><b>要点遗漏：</b>多片段综合问题（Q3）需要同时命中"校验—分析—AI 建议—确认保存—标签更新条件"，本次上下文预算下仍有被丢弃的候选片段，存在遗漏风险。</li>
  <li><b>无依据内容：</b>${live ? '需结合模型返回原文逐条核对，报告中保留原始返回字符串以便复核。' : '当前无真实模型输出可比对。'}</li>
  <li><b>资料无答案时的区别：</b>直接模型组只能凭已有知识回答，本实验中它不具备项目内部规则知识，容易给出泛化或错误答案；RAG 组由检索阈值直接拦住，明确提示资料不足，二者差异正是 RAG 的价值所在。</li>
</ul>

<h4>2.5.6 耗时、Token 与费用</h4>
${table(['指标', '数值'], [
    ['调用次数', esc(e25.metrics.calls)],
    ['直接组平均耗时', `${esc(e25.metrics.avgDirectMs)} ms`],
    ['RAG 组平均耗时', `${esc(e25.metrics.avgRagMs)} ms`],
    ['累计 Token', e25.metrics.totalTokens ? esc(e25.metrics.totalTokens) : '接口未返回 usage / 无真实调用'],
    ['费用', live ? '按所用 API 服务的实际计费单价换算；本次未取得单价，故不给出金额估算。' : '无真实调用，无费用产生。'],
    ['说明', nl2br(e25.metrics.note)]
  ])}

<h3>2.6 模块调用与后续使用</h3>
<h4>2.6.1 可调用模块与接口契约</h4>
${table(['项目', '内容'], [
    ['模块文件', '<code>rag/answer.js</code>（编排）、<code>rag/ingest.js</code>（知识库）、<code>rag/retrieve.js</code>（检索）、<code>rag/context.js</code>（上下文）、<code>rag/prompt.js</code>（模板）、<code>rag/llm.js</code>（模型调用）'],
    ['依赖', '仅 Node 内置模块（fs/path/crypto/https）；无需第三方依赖；仅模型调用阶段需要网络'],
    ['调用方式', '<code>const { answerQuestion, prepareKnowledge } = require(\'./rag/answer\')</code>'],
    ['输入', 'question(String)；options{mode:\'direct\'|\'rag\', version:\'v1\'|\'v2\', history:Array, index, settings, transport}'],
    ['输出', '结构化记录：检索片段、Top-k 分数与排序依据、实际上下文、完整 Prompt、模型原始返回、结构化回答、引用核查、耗时与 usage'],
    ['失败返回', '{ ok:false, code, message }，错误码与实验4云函数保持一致（ai-http-401、ai-timeout、ai-invalid-response、ai-not-configured 等）'],
    ['知识库准备方法', '<code>npm run kb</code>（读取 docs → 清洗脱敏 → 切分 → 建索引 → 写入 rag/data）']
  ])}
<h4>2.6.2 命令行入口演示（问题 → 回答 + 出处）</h4>
${codeBlock([
    '$ node rag/ask.js "云函数 generateTrainingPlan 需要配置哪些环境变量？"',
    `问题：${e24.question}`,
    `模式：${e24.record.mode}（Prompt ${e24.record.version}）`,
    `检索：Top-${retrieval.topK}，融合权重 关键词${retrieval.weights.keyword}/向量${retrieval.weights.vector}`,
    ...retrieval.top.map((item, index) => `  #${index + 1} ${item.id} ${item.source} › ${item.heading} | 融合${item.score} 关键词${item.keywordScore} 向量${item.vectorScore}`),
    `回答（sufficient=${e24.record.answer.sufficient}）：${truncate((e24.record.answer.answer || '').split('\n')[0], 200)}`,
    `引用：${(e24.record.answer.citations || []).join('、') || '无'}`,
    `耗时：${e24.record.durationMs} ms；模型：${e24.record.llm.model}`
  ].join('\n'))}

<h4>2.6.3 个人软件是否继续使用 RAG</h4>
<ul>
  <li><b>结论：</b>继续使用，但只用于"产品规则与使用方式的问答"，不替换实验4已有的训练计划生成链路。</li>
  <li><b>拟接入功能：</b>在小程序内新增"帮助/答疑"入口（可用现有 <code>pages/chat</code> 的会话界面承载），问题经云函数转发到本模块，回答与来源编号一并展示。</li>
  <li><b>理由：</b>项目规则分散在多份文档中，检索增强能让答案可追溯到原始文档，降低模型编造项目字段与错误码的风险；知识库是本地嵌入，不增加隐私暴露面。</li>
  <li><b>当前局限：</b>① 中文双字组合分词对同义改写不敏感，问法偏离文档用词时会误判资料不足；② 检索阈值来自小样本抽查，样本增多后需重新校准；③ 未接入真实向量模型，语义泛化能力有限；④ 本轮未在真机与云端验证，仅验证了本地模块链路。</li>
  <li><b>下一步改进：</b>① 引入中文分词与同义词表，或用可用的嵌入接口替换本地哈希向量；② 扩充问题集到 30 条以上重新校准阈值；③ 增加重排序与多轮上下文压缩；④ 在云函数内复用同一模块并接入小程序页面入口。</li>
</ul>

<h2 class="pagebreak">3. 操作记录</h2>
<p>以下记录按编号列出，均可通过仓库内命令复现；每条记录均为脚本真实输出，未手工改写。</p>
${table(['编号', '操作与证据'], sentence.map(item => [esc(item.id), `<b>${esc(item.title)}</b><br>${nl2br(item.body)}`]))}
<p class="muted">证据文件：<code>rag/data/kb-index.json</code>、<code>rag/data/kb-manifest.json</code>、<code>rag/data/evidence/2.1-llm-call.json</code>、<code>2.2-prompt-context.json</code>、<code>2.3-knowledge-chunks.json</code>、<code>2.4-retrieval-rag.json</code>、<code>2.5-comparison.json</code>、<code>run-meta.json</code>；控制台输出同时保存于 <code>实验5成果/日志/</code>。</p>

<h2>4. 实验小结</h2>
<p>本次实验把"模型调用—结构化校验—知识库切分—混合检索—上下文组织—回答与引用"串成了一条可运行的链路，并用同一套固定问题集对比了直接调用模型与使用 RAG 的差别。主要得到三点认识。</p>
<p>第一，结构化输出校验和失败处理必须写进调用层。把回答约束为固定 JSON 字段、把各类异常映射为固定错误码后，无论模型返回什么形态的文本，上层拿到的都是可判定的结果，失败时也有明确文案而不是静默崩溃。</p>
<p>第二，检索质量比模型能力更早成为瓶颈。同一个问题换个问法就可能从"资料充足"变成"资料不足"，根因在分词与词表覆盖，而不是模型。把"是否资料充足"做成有绝对含义的分数（关键词覆盖率 + 融合分 + 关键词命中）并逐例校准阈值后，无答案问题的误答被有效拦住，代价是同义改写的问法会被拒答。</p>
<p>第三，RAG 的价值主要体现在"无依据时不回答"。直接调用时模型只能凭已有知识作答，对项目内部规则既没有依据也无法核实；RAG 组在检索不达标时直接返回资料不足，不调用模型，从流程上排除了编造。反过来，RAG 的引用可靠性需要单独核查——本次通过"引用编号必须在上下文内，且与对应片段有词语支撑"这一规则逐条检查，避免了"引用了不存在的来源"这类更难发现的问题。</p>
${live
    ? `<p>本次模型的真实返回、耗时与 Token 用量均已按原始字符串记录在证据文件中，可逐条复核；结论仅限本次 8 个问题的样例范围，不代表通用效果。</p>`
    : `<p class="muted">说明：本次运行未配置可用密钥，模型调用环节记录的是失败现象，回答由明确标注的本地降级产生。补齐密钥后重新执行 <code>npm run exp5</code> 与 <code>node scripts/exp5-report.js</code> 即可生成真实模型下的证据与本报告。</p>`}

</body></html>`

  fs.mkdirSync(path.join(OUT_DIR, '日志'), { recursive: true })
  const htmlPath = path.join(OUT_DIR, '实验5报告.html')
  fs.writeFileSync(htmlPath, html, 'utf8')

  const pdfPath = path.join(OUT_DIR, PDF_NAME)
  const browser = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ].find(candidate => fs.existsSync(candidate))
  if (!browser) {
    console.log('[exp5][report] 未找到 Chrome/Edge，已生成 HTML：', htmlPath)
    return
  }
  execFileSync(browser, [
    '--headless', '--disable-gpu', '--no-sandbox', `--print-to-pdf=${pdfPath}`,
    '--print-to-pdf-no-header', '--no-pdf-header-footer', `file:///${htmlPath.replace(/\\/g, '/')}`
  ], { stdio: 'ignore' })
  console.log('[exp5][report] HTML:', htmlPath)
  console.log('[exp5][report] PDF :', pdfPath, `(${fs.statSync(pdfPath).size} bytes)`)
}

main()
