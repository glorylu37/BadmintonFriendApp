'use strict'

// 实验6报告生成：读取本轮JSON证据和日志，生成HTML，再由Chrome/Edge打印为PDF。
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const ROOT = path.resolve(__dirname, '..')
const OUT_DIR = path.resolve(ROOT, '..', '实验6成果')
const EVIDENCE = path.join(OUT_DIR, '运行证据')
const LOG_DIR = path.join(OUT_DIR, '日志')
const PDF_NAME = '24软件工程2班-24111302104-卢贵余-实验6-工具调用、Agent与Harness实现.pdf'

function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(path.join(EVIDENCE, file), 'utf8')) } catch (error) { return fallback }
}
function readText(file) {
  try { return fs.readFileSync(path.join(LOG_DIR, file), 'utf8') } catch (error) { return '' }
}
function git(args) {
  try { return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim() } catch (error) { return '' }
}
function esc(value) {
  return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
function nl2br(value) { return esc(value).replace(/\r?\n/g, '<br>') }
function code(value) { return `<pre class="code">${esc(value)}</pre>` }
function table(headers, rows) {
  return `<table><thead><tr>${headers.map(item => `<th>${esc(item)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table>`
}
function statusClass(value) { return /通过|完成|成功|同意/.test(String(value)) ? 'good' : /失败|拒绝|停止|异常|未/.test(String(value)) ? 'bad' : '' }
function excerpt(value, max = 2200) { const text = String(value || ''); return text.length > max ? `${text.slice(0, max)}…` : text }
function latestJsonlRun(value) {
  const text = String(value || '')
  const marker = '"kind":"run-started"'
  const markerIndex = text.lastIndexOf(marker)
  if (markerIndex < 0) return text
  const lineStart = text.lastIndexOf('\n', markerIndex) + 1
  return text.slice(lineStart)
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true })
  const probe = readJson('direct-tool-probe.json', { cases: [] })
  const latest = readJson('latest-run.json', null)
  const liveId = latest && latest.taskId || 'exp6-live-normal'
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(liveId)) throw new Error('最近任务编号不合法')
  const live = readJson(`${liveId}-result.json`, null)
  const liveLog = latestJsonlRun((() => {
    try { return fs.readFileSync(path.join(EVIDENCE, `${liveId}.jsonl`), 'utf8') } catch (error) { return '' }
  })())
  const testLog = readText('03-agent-tests.log')
  const nativeLog = readText('04-native-tests.log')
  const checkLog = readText('05-native-check.log')
  const wechatLog = readText('06-wechat-check.log')
  const sourcePaths = ['agent', 'scripts/exp6-pipeline.js']
  const commit = git(['log', '-1', '--format=%H', '--', ...sourcePaths])
  const dirty = Boolean(git(['status', '--porcelain', '--', ...sourcePaths]))
  const remote = git(['remote', 'get-url', 'origin'])
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date())
  const testCount = (testLog.match(/ℹ tests (\d+)/) || [])[1] || '未取得'
  const passCount = (testLog.match(/ℹ pass (\d+)/) || [])[1] || '未取得'
  const nativeCount = (nativeLog.match(/ℹ tests (\d+)/) || [])[1] || '未取得'
  const nativePass = (nativeLog.match(/ℹ pass (\d+)/) || [])[1] || '未取得'
  const modelConfigured = Boolean(require('../rag/config').llm.apiKey)
  const liveSummary = live && live.summary ? live.summary : null
  const liveState = live ? `${live.status} / ${live.reason}` : '未生成'
  const events = liveLog.split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
  if (!live || live.status !== 'completed' || live.taskId !== liveId || !events.length || events.at(-1).status !== 'completed' || events.some(event => event.taskId !== liveId)) throw new Error('当前真实模型运行未完成或证据不一致，不能生成完成报告')
  const runAt = new Date(events[0].at)
  if (events[0].kind !== 'run-started' || !Number.isFinite(runAt.getTime())) throw new Error('真实运行的开始时间缺失')
  const runTime = new Intl.DateTimeFormat('sv-SE', {
    dateStyle: 'short', timeStyle: 'medium', timeZone: 'Asia/Shanghai'
  }).format(runAt)
  if (String(passCount) !== String(testCount) || testCount === '未取得' || String(nativePass) !== String(nativeCount) || nativeCount === '未取得') throw new Error('测试证据缺失或并非全部通过')
  if (![testLog, nativeLog, checkLog, wechatLog].every(log => /退出码 0/.test(log))) throw new Error('检查日志未证明成功，不能生成完成报告')
  const logSummary = events.filter(event => !['model-request', 'model-response'].includes(event.kind)).map(event => {
    if (event.kind === 'tool-result') {
      const result = event.result
      return JSON.stringify({ at: event.at, kind: event.kind, tool: event.tool, ok: result.ok, count: result.count, summary: result.summary && { recordCount: result.summary.recordCount, averages: result.summary.averages, weakestMetric: result.summary.weakestMetric }, summaryId: result.summaryId })
    }
    return JSON.stringify(event)
  }).join('\n')
  const testSummary = [...testLog.split(/\r?\n/).slice(0, 3), '', ...testLog.split(/\r?\n/).filter(line => /^ℹ /.test(line))].join('\n')
  const probeRows = (probe.cases || []).map(item => {
    const result = item.result || {}
    const summary = result.records
      ? `count=${result.count}；evidence=${(result.evidenceIds || []).join('、')}`
      : result.summary
        ? `summaryId=${result.summary.summaryId}；records=${result.summary.recordCount}；weakest=${result.summary.weakestMetric.label}；overall=${result.summary.averages.overall}`
        : result.message || result.code || ''
    return [esc(item.id), code(JSON.stringify(item.input)), `<span class="${statusClass(result.ok ? '通过' : '拒绝')}">${esc(result.ok ? 'ok' : result.code)}</span>`, esc(summary)]
  })
  const testRows = Array.from(testLog.matchAll(/^([✔✖]) (T\d+) (.+?) \([\d.]+m?s\)$/gm), match => [esc(match[2]), esc(match[3]), `<span class="${match[1] === '✔' ? 'good' : 'bad'}">${match[1] === '✔' ? '通过' : '失败'}</span>`, `测试日志3：${esc(match[2])}断言`])
  if (testRows.length !== Number(testCount)) throw new Error('逐项测试记录与测试总数不一致')
  const scenarioRows = [
    ['正常完成', 'R001-R004；同意保存', '读取→统计→保存→校验', `${live.status}；${live.steps}步；综合${liveSummary.averages.overall}；saved=${live.state.saved}`, '真实任务JSONL；T01/T03/T05'],
    ['参数错误', 'other-user、R999、重复ID、02-30、额外字段、run_shell', '拒绝越权或非法参数', '返回access-denied、invalid-arguments或not-allowed；未执行非法操作', 'P02/P04；T02/T04/T10/T12'],
    ['工具异常', '首次读取时模拟处理器抛错', '回传错误并允许有限恢复', 'tool-exception已回传；再次读取后完成', 'T07断言历史消息'],
    ['步数/总时限', 'maxSteps=2；未返回模型总时限20ms', '程序主动停止', 'step-limit与time-limit；不会等到200ms单次模型时限', 'T08/T14'],
    ['确认拒绝/超时', 'confirm=false；60ms后同意但等待上限5ms', '不保存；迟到同意失效', '拒绝返回统计；迟到后目录仍无摘要文件', 'T06/T13'],
    ['结果校验', '综合分999、记录数99、缺失证据或重读后用旧统计', '拒绝错误或过期最终结果', '校验返回false或result-invalid', 'T09/T11/T17'],
    ['有限重试', '第二轮返回非法JSON结构；或连续两次结构错误', '反馈错误；全任务最多重试1次', '第二轮可恢复；连续错误共调用2次后failed', 'T15'],
    ['写超时/模型异常', '写工具不返回；模型抛出异常', '停止任务，写操作不可盲目重试', 'tool-timeout且只调用1次；模型异常返回failed', 'T18/T19'],
    ['日志脱敏', '嵌套统计、apiKey、绝对路径', '保留数值与指标，遮挡凭据路径', 'overall=71.08；key=recovery；凭据及路径被替换', 'T16']
  ].map(row => row.map(esc))

  const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>实验6 工具调用、Agent与Harness实现</title>
<style>
@page{size:A4;margin:15mm 14mm}*{box-sizing:border-box}body{font-family:"Microsoft YaHei","PingFang SC",sans-serif;color:#1f2937;font-size:10.2pt;line-height:1.58;margin:0}h1{font-size:19pt;text-align:center;margin:0 0 6mm}h2{font-size:14pt;color:#1d4f80;border-left:4px solid #2f6fb3;padding-left:3mm;margin:8mm 0 3mm;page-break-after:avoid}h3{font-size:11.5pt;color:#1d4f80;margin:5mm 0 2mm;page-break-after:avoid}p{margin:0 0 2.5mm;text-align:justify}ul,ol{margin:0 0 3mm;padding-left:6mm}li{margin-bottom:1mm}table{width:100%;border-collapse:collapse;margin:2mm 0 4mm;font-size:8.8pt;page-break-inside:avoid}th,td{border:1px solid #c8d2dd;padding:1.5mm 1.8mm;vertical-align:top;text-align:left}th{background:#eaf1f8;font-weight:600}tr:nth-child(even) td{background:#fafcfe}.cover{border:1px solid #c8d2dd;background:#f8fbfe;padding:5mm;margin-bottom:5mm}.cover table{margin:0;font-size:9.6pt}.cover td{border:0;background:transparent;padding:1mm}.cover td:first-child{width:28mm;color:#536170}.code{font-family:Consolas,"Courier New",monospace;font-size:8pt;line-height:1.42;background:#f6f8fa;border:1px solid #d8e0e8;border-left:3px solid #2f6fb3;padding:2.5mm;margin:1.5mm 0 3mm;white-space:pre-wrap;word-break:break-word}.note{background:#fff8e6;border-left:3px solid #d99a2b;padding:2.5mm;margin:2mm 0 4mm}.good{color:#1a7f37;font-weight:600}.bad{color:#b42318;font-weight:600}.muted{color:#6b7684;font-size:8.6pt}.pagebreak{page-break-before:always}.flow{display:flex;align-items:stretch;gap:2mm;margin:4mm 0 5mm}.flow .box{flex:1;border:1px solid #8fb0cc;background:#f5faff;padding:3mm;text-align:center;font-size:9pt}.flow .arrow{align-self:center;color:#2f6fb3;font-size:15pt}.small{font-size:8.5pt}
table{page-break-inside:auto}tr{page-break-inside:avoid}thead{display:table-header-group}.flow-return{text-align:center;color:#1d4f80;background:#f5faff;border:1px solid #8fb0cc;padding:2mm}
.code{page-break-inside:avoid}td:first-child{white-space:nowrap}p,li{orphans:2;widows:2}
</style></head><body>
<div class="cover"><h1>实验6：工具调用、Agent 与 Harness 实现</h1>${table(['班级','学号','姓名','报告更新日期'], [['24软件工程2班','24111302104','卢贵余',today]])}<table>${[
    ['个人软件','羽友 BadmintonFriendApp（原生微信小程序）'],
    ['仓库', remote || 'https://github.com/glorylu37/BadmintonFriendApp'],
    ['Commit', `${commit.slice(0, 7) || '未取得'}${dirty ? ' + 本地未提交修复' : ''}`],
    ['本轮任务', liveId],
    ['运行状态', liveState],
    ['模型配置', modelConfigured ? '本地密钥已配置（密钥内容未记录）' : '未配置，真实模型流程未完成']
  ].map(row => `<tr><td>${esc(row[0])}</td><td colspan="3">${esc(row[1])}</td></tr>`).join('')}</table></div>

<h2>1. 实验目的</h2><ul><li>定义受约束的工具接口，验证参数、权限边界、错误信息和结果反馈。</li><li>实现由模型决定下一步工具调用的单Agent循环，并由程序执行停止、确认和结果检查。</li><li>实现运行时Harness，保留上下文、调用记录、工具结果和可复核日志。</li></ul>

<h2>2. 实验内容</h2><h3>2.1 任务选择与边界</h3><p>本实验选择“训练记录统计”作为小范围、可检查任务。输入是项目内的四条脱敏样例评估记录；目标是读取记录、计算三项指标的平均分和首末变化、找出最低指标、生成带证据编号的训练建议，并在用户明确同意后保存实验摘要。</p><table><thead><tr><th>项目</th><th>约定</th></tr></thead><tbody><tr><td>可用数据</td><td>R001-R004；只含日期、来源、置信度和三项分数，不含姓名、手机号、视频路径或密钥。</td></tr><tr><td>自动允许</td><td>读取演示账号、统计已读取记录、返回最终分析。</td></tr><tr><td>必须确认</td><td>保存统计摘要JSON；确认内容和影响在工具执行前展示。</td></tr><tr><td>明确禁止</td><td>访问任意目录、执行Shell/任意函数、读取真实账号、修改羽友业务数据。</td></tr><tr><td>成功标准</td><td>最终结果包含记录数、平均分、变化、最弱指标和真实证据编号；保存操作有明确同意记录。</td></tr></tbody></table>
<p>程序预设的是工具白名单、Schema、权限、超时、步数、总时限和最终字段检查；模型决定下一次调用及其参数、是否请求保存以及何时结束。提示词要求先读取再统计，程序状态检查防止使用未读取记录。</p><p><b>输入与预期：</b>目标为“统计最近训练记录并在同意后保存”，四条样例预期平均分为74.5、71.25、67.5，综合71.08；首末变化14、14、11，综合13；最弱项为回位恢复；证据为R001-R004。</p>

<h3>2.2 工具接口与参数约束</h3>${table(['工具','输入Schema','返回与错误','副作用/限制'], [
  ['read_training_records','accountId 必填，字符串 demo-user<br>limit 可选，1-30 的整数<br>from、to 可选，YYYY-MM-DD 字符串','records、count、evidenceIds；tool-invalid-arguments、tool-access-denied、tool-no-data','只读固定样例文件；最长2秒；可重复调用不产生修改'],
  ['calculate_training_summary','recordIds 必填，为 1-30 个不重复字符串的数组，元素须来自最近一次读取结果','summaryId、recordCount、averages、change、weakestMetric、evidenceIds；tool-invalid-arguments、tool-state-not-ready','只读内存状态；最长2秒；重复调用结果稳定'],
  ['save_training_summary','summaryId 必填，12 位十六进制字符串<br>format 必填，字符串 json','path、bytes；confirmation-required、confirmation-declined、confirmation-timeout、duplicate-save','需确认；确认最长30秒，执行等待2秒；同任务同摘要不重复写入']
])}
<p>工具分发通过名称白名单查找处理器，不能把模型返回的名称当作JavaScript函数名执行。所有参数在处理器内再次验证，输出路径使用目录内的路径解析检查。</p>

<h3>2.3 Agent循环与状态</h3><div class="flow"><div class="box">接收目标<br>建立taskId<br>保存上下文</div><div class="arrow">→</div><div class="box">模型输出JSON<br>tool_call或final</div><div class="arrow">→</div><div class="box">程序检查<br>参数/权限/停止<br>保存前人工确认</div><div class="arrow">→</div><div class="box">执行工具<br>记录结果/错误</div><div class="arrow">→</div><div class="box">回传工具结果<br>加入后续上下文</div></div><p class="flow-return">工具结果 → 后续上下文 → 返回“模型输出JSON”继续循环；final → 比对程序统计和证据 → 通过后结束，失败则有限修正。</p><p>每个模型决策轮次计为一步，最多6步；格式修正重试不另计步，全任务最多1次并受总时限约束。模型单次等待45秒、工具执行等待2秒、人工确认单独30秒、总运行60秒。每次等待取单次预算与剩余总时限的较小值。最终统计字段须与程序工具计算值相等，证据须完整、不重复。</p>

<h3>2.4 Harness设计与实现</h3><table><thead><tr><th>职责</th><th>实现位置</th><th>关键控制</th></tr></thead><tbody><tr><td>任务输入和上下文</td><td><code>agent/harness.js</code></td><td>goal、history、records、summary、saved状态</td></tr><tr><td>模型调用</td><td><code>agent/model.js</code></td><td>复用实验5的HTTPS白名单、模型发现和错误码；只接受约定JSON</td></tr><tr><td>工具分发</td><td><code>agent/tools.js</code></td><td>白名单、Schema、固定数据文件和安全输出目录</td></tr><tr><td>停止与重试</td><td><code>agent/harness.js</code></td><td>步数、模型/工具超时、总时限、结构错误重试</td></tr><tr><td>日志</td><td><code>实验6成果/运行证据/*.jsonl</code></td><td>taskId、时间、工具摘要、错误码、步数、耗时；敏感字段脱敏</td></tr></tbody></table>

<h3 class="pagebreak">2.5 失败处理与可观测性</h3><ul><li>参数错误和未知工具：拒绝执行，把错误码回传模型。</li><li>工具异常：记录 <code>tool-exception</code>，允许模型在剩余步数内修正。T07实际模拟处理器抛错，并断言错误已回传。</li><li>超时：HTTPS停止本地等待不能撤销服务端推理；同步文件操作不能强制抢占。写工具超时会停止任务，不再向模型开放重试。</li><li>确认拒绝或超时：不保存。保存前再次检查取消信号，迟到的同意不会写入；日志记录确认请求和决定。</li><li>日志保留脱敏样例、统计值与工具结果；遮挡密钥、鉴权值及绝对本地路径。重新读取后旧统计失效。</li></ul><p><b>确认方式：</b><code>npm run exp6:live</code>默认在执行前展示影响并询问yes；流水线为复现显式传入<code>--confirm=yes</code>，表示操作者事先允许本次演示摘要写入。同意、拒绝和超时的分支由测试替身验证。</p>

<h3>2.6 测试与结果分析</h3><p>正常任务实际调用模型和工具；异常、边界及确认分支由测试替身触发。下表实际行为由日志3中对应断言验证，逐项通过状态从命令输出读取。</p>${table(['情况','输入/触发','预期行为','实际结果','判断依据'], scenarioRows)}<p>Agent测试${esc(passCount)}/${esc(testCount)}项通过；既有原生项目测试${esc(nativePass)}/${esc(nativeCount)}项通过。直接工具探针结果如下：</p>${table(['编号','输入','状态','结果摘要'], probeRows)}<div class="note"><b>真实模型运行：</b>${live ? `状态为 ${esc(liveState)}，耗时 ${esc(live.durationMs)} ms，步骤 ${esc(live.steps)}；报告中的统计摘要来自程序工具结果，模型只负责选择调用和组织最终文字。` : '未找到真实模型运行结果，不能把离线测试当作真实模型证据。'}</div>
<p>源码及运行说明位于封面所列提交的 <code>agent/</code>，测试见 <code>agent/tests.js</code>，运行说明见 <code>agent/README.md</code>。从项目根目录执行 <code>npm run exp6:all</code> 可复现实验。</p>

<h2>3. 操作记录</h2><p>以下编号与原始日志文件一一对应，原始日志由脚本写入。下方展示本轮结构化摘要，完整调用与结果可通过任务编号核对。</p>${table(['编号','操作与证据'], [
  ['日志1','工具直接探针：正确读取、越权账号和未知工具；证据为 <code>运行证据/direct-tool-probe.json</code>。'],
  ['日志2',`真实模型于 ${esc(runTime)}（北京时间）运行，任务 <code>${esc(liveId)}</code>。运行证据中同任务的.jsonl和-result.json相互对应，索引见latest-run.json。`],
  ['日志3','Agent与Harness测试：<code>npm run exp6:test</code>；覆盖正常、参数、异常、限时、确认和最终结果校验。'],
  ['日志4','原生项目回归：<code>npm test</code>；保留实验4/5功能边界。'],
  ['日志5','源码与微信模板检查：<code>npm run check</code>、<code>npm run check:wechat</code>。'],
  ['图1','Agent循环图：本报告2.3节；标出参数校验、确认和停止检查位置。']
])}<h3>运行日志摘要</h3>${code(logSummary)}<h3>测试日志汇总</h3><p>完整逐项输出见日志3；2.6节的测试表从该日志自动提取。</p>${code(testSummary)}

<h2>4. 实验小结</h2><p>本实验把“模型提出调用—程序校验—工具执行—结果回传—模型继续或结束”实现为可复现循环。复核发现旧版最终校验只看字段存在，确认超时后也可能迟到写入；新增反例复现问题后，改为与程序统计逐项比对、取消后禁止写入，并采用独立任务编号保留证据。</p><p>结构化统计、证据与控制边界由程序检查，模型自然语言建议的质量仍需使用者判断。模型采用可解析JSON调用约定；异常用测试替身触发，正常链路实际调用模型和工具。</p><p>当前实现使用脱敏样例和本地Harness，尚未接入小程序页面或真实用户数据；微信云端部署、模拟器操作和真机连通未在本轮验证。${dirty ? '本轮修复保留在本地工作区，封面Commit为基线提交；尚未提交或推送这些修复。' : '源码提交见封面；本轮未执行远程推送。'}后续可把只读统计接入历史页面，并继续保留白名单、确认和日志约束。</p>
</body></html>`

  const htmlPath = path.join(OUT_DIR, '实验6报告.html')
  fs.writeFileSync(htmlPath, html, 'utf8')
  const pdfPath = path.join(OUT_DIR, PDF_NAME)
  const browser = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ].find(candidate => fs.existsSync(candidate))
  if (!browser) throw new Error(`未找到Chrome/Edge，已生成HTML：${htmlPath}`)
  execFileSync(browser, ['--headless', '--disable-gpu', '--no-sandbox', `--print-to-pdf=${pdfPath}`, '--print-to-pdf-no-header', '--no-pdf-header-footer', `file:///${htmlPath.replace(/\\/g, '/')}`], { stdio: 'ignore', windowsHide: true })
  console.log('[exp6][report] HTML:', htmlPath)
  console.log('[exp6][report] PDF :', pdfPath, `(${fs.statSync(pdfPath).size} bytes)`)
}

main()
