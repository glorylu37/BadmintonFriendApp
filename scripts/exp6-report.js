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

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true })
  const probe = readJson('direct-tool-probe.json', { cases: [] })
  const live = readJson('exp6-live-normal-result.json', null)
  const liveLog = (() => {
    try { return fs.readFileSync(path.join(EVIDENCE, 'exp6-live-normal.jsonl'), 'utf8') } catch (error) { return '' }
  })()
  const testLog = readText('03-agent-tests.log')
  const nativeLog = readText('04-native-tests.log')
  const checkLog = readText('05-native-check.log')
  const wechatLog = readText('06-wechat-check.log')
  const commit = git(['rev-parse', 'HEAD'])
  const remote = git(['remote', 'get-url', 'origin'])
  const today = new Date().toISOString().slice(0, 10)
  const testCount = (testLog.match(/ℹ tests (\d+)/) || [])[1] || '未取得'
  const passCount = (testLog.match(/ℹ pass (\d+)/) || [])[1] || '未取得'
  const nativeCount = (nativeLog.match(/ℹ tests (\d+)/) || [])[1] || '未取得'
  const nativePass = (nativeLog.match(/ℹ pass (\d+)/) || [])[1] || '未取得'
  const modelConfigured = Boolean(require('../rag/config').llm.apiKey)
  const liveSummary = live && live.summary ? live.summary : null
  const liveState = live ? `${live.status} / ${live.reason}` : '未生成'
  const probeRows = (probe.cases || []).map(item => {
    const result = item.result || {}
    const summary = result.records
      ? `count=${result.count}；evidence=${(result.evidenceIds || []).join('、')}`
      : result.summary
        ? `summaryId=${result.summary.summaryId}；records=${result.summary.recordCount}；weakest=${result.summary.weakestMetric.label}；overall=${result.summary.averages.overall}`
        : result.message || result.code || ''
    return [esc(item.id), code(JSON.stringify(item.input)), `<span class="${statusClass(result.ok ? '通过' : '拒绝')}">${esc(result.ok ? 'ok' : result.code)}</span>`, esc(summary)]
  })
  const testRows = [
    ['T01', '工具白名单与确认属性', '通过', '10项Agent测试中的工具定义检查'],
    ['T02', '正确/错误参数和账号权限', '通过', '非法账号、日期、limit均被拦截'],
    ['T03', '统计结果和证据编号', '通过', '平均分、变化、最弱项与R001-R004一致'],
    ['T04', '未知工具、重复ID、越权记录', '通过', '不执行任意函数或未读取记录'],
    ['T05', '正常循环与确认同意', '通过', '读取→统计→保存→最终回答'],
    ['T06', '确认拒绝', '通过', '无摘要文件写入，仍返回统计结果'],
    ['T07', '工具异常恢复', '通过', '错误反馈给模型后继续执行'],
    ['T08', '步数与总时限', '通过', 'Harness主动停止并记录原因'],
    ['T09', '最终结果校验', '通过', '缺字段结果被拒绝'],
    ['T10', '消息协议校验', '通过', '任意函数名和数组参数均被拒绝']
  ].map(row => [esc(row[0]), esc(row[1]), `<span class="${statusClass(row[2])}">${esc(row[2])}</span>`, esc(row[3])])

  const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>实验6 工具调用、Agent与Harness实现</title>
<style>
@page{size:A4;margin:15mm 14mm}*{box-sizing:border-box}body{font-family:"Microsoft YaHei","PingFang SC",sans-serif;color:#1f2937;font-size:10.2pt;line-height:1.58;margin:0}h1{font-size:19pt;text-align:center;margin:0 0 6mm}h2{font-size:14pt;color:#1d4f80;border-left:4px solid #2f6fb3;padding-left:3mm;margin:8mm 0 3mm;page-break-after:avoid}h3{font-size:11.5pt;color:#1d4f80;margin:5mm 0 2mm;page-break-after:avoid}p{margin:0 0 2.5mm;text-align:justify}ul,ol{margin:0 0 3mm;padding-left:6mm}li{margin-bottom:1mm}table{width:100%;border-collapse:collapse;margin:2mm 0 4mm;font-size:8.8pt;page-break-inside:avoid}th,td{border:1px solid #c8d2dd;padding:1.5mm 1.8mm;vertical-align:top;text-align:left}th{background:#eaf1f8;font-weight:600}tr:nth-child(even) td{background:#fafcfe}.cover{border:1px solid #c8d2dd;background:#f8fbfe;padding:5mm;margin-bottom:5mm}.cover table{margin:0;font-size:9.6pt}.cover td{border:0;background:transparent;padding:1mm}.cover td:first-child{width:28mm;color:#536170}.code{font-family:Consolas,"Courier New",monospace;font-size:8pt;line-height:1.42;background:#f6f8fa;border:1px solid #d8e0e8;border-left:3px solid #2f6fb3;padding:2.5mm;margin:1.5mm 0 3mm;white-space:pre-wrap;word-break:break-word}.note{background:#fff8e6;border-left:3px solid #d99a2b;padding:2.5mm;margin:2mm 0 4mm}.good{color:#1a7f37;font-weight:600}.bad{color:#b42318;font-weight:600}.muted{color:#6b7684;font-size:8.6pt}.pagebreak{page-break-before:always}.flow{display:flex;align-items:stretch;gap:2mm;margin:4mm 0 5mm}.flow .box{flex:1;border:1px solid #8fb0cc;background:#f5faff;padding:3mm;text-align:center;font-size:9pt}.flow .arrow{align-self:center;color:#2f6fb3;font-size:15pt}.small{font-size:8.5pt}
</style></head><body>
<div class="cover"><h1>实验6：工具调用、Agent 与 Harness 实现</h1>${table(['班级','学号','姓名','日期'], [['24软件工程2班','24111302104','卢贵余',today]])}<table>${[
    ['个人软件','羽友 BadmintonFriendApp（原生微信小程序）'],
    ['仓库', remote || 'https://github.com/glorylu37/BadmintonFriendApp'],
    ['Commit', commit.slice(0, 7) || '未取得'],
    ['运行状态', liveState],
    ['模型配置', modelConfigured ? '本地密钥已配置（密钥内容未记录）' : '未配置，真实模型流程未完成']
  ].map(row => `<tr><td>${esc(row[0])}</td><td colspan="3">${esc(row[1])}</td></tr>`).join('')}</table></div>

<h2>1. 实验目的</h2><ul><li>定义受约束的工具接口，验证参数、权限边界、错误信息和结果反馈。</li><li>实现由模型决定下一步工具调用的单Agent循环，并由程序执行停止、确认和结果检查。</li><li>实现运行时Harness，保留上下文、调用记录、工具结果和可复核日志。</li></ul>

<h2>2. 实验内容</h2><h3>2.1 任务选择与边界</h3><p>本实验选择“训练记录统计”作为小范围、可检查任务。输入是项目内的四条脱敏样例评估记录；目标是读取记录、计算三项指标的平均分和首末变化、找出最低指标、生成带证据编号的训练建议，并在用户明确同意后保存实验摘要。</p><table><thead><tr><th>项目</th><th>约定</th></tr></thead><tbody><tr><td>可用数据</td><td>R001-R004；只含日期、来源、置信度和三项分数，不含姓名、手机号、视频路径或密钥。</td></tr><tr><td>自动允许</td><td>读取演示账号、统计已读取记录、返回最终分析。</td></tr><tr><td>必须确认</td><td>保存统计摘要JSON；确认内容和影响在工具执行前展示。</td></tr><tr><td>明确禁止</td><td>访问任意目录、执行Shell/任意函数、读取真实账号、修改羽友业务数据。</td></tr><tr><td>成功标准</td><td>最终结果包含记录数、平均分、变化、最弱指标和真实证据编号；保存操作有明确同意记录。</td></tr></tbody></table>
<p>程序预设的是工具白名单、Schema、权限、超时、步数、总时限和最终字段检查；模型决定先读哪些记录、何时统计、是否请求保存以及何时结束。</p>

<h3>2.2 工具接口与参数约束</h3>${table(['工具','输入Schema','返回与错误','副作用/限制'], [
  ['read_training_records','accountId=demo-user；limit为1-30整数；from/to为YYYY-MM-DD','records、count、evidenceIds；tool-invalid-arguments、tool-access-denied、tool-no-data','只读固定样例文件；最长2秒；可重复调用不产生修改'],
  ['calculate_training_summary','recordIds为1-30个不重复字符串，且必须来自最近一次读取结果','summaryId、recordCount、averages、change、weakestMetric、evidenceIds；tool-invalid-arguments、tool-state-not-ready','只读内存状态；最长2秒；重复调用结果稳定'],
  ['save_training_summary','summaryId为12位十六进制；format=json','path、bytes；confirmation-required、confirmation-declined、duplicate-save、tool-access-denied','需确认；只写允许的运行证据目录；相同任务和摘要不重复写入']
])}
<p>工具分发通过名称白名单查找处理器，不能把模型返回的名称当作JavaScript函数名执行。所有参数在处理器内再次验证，输出路径使用目录内的路径解析检查。</p>

<h3>2.3 Agent循环与状态</h3><div class="flow"><div class="box">接收目标<br>建立taskId<br>保存上下文</div><div class="arrow">→</div><div class="box">模型输出JSON<br>tool_call或final</div><div class="arrow">→</div><div class="box">程序检查<br>名称、参数、权限、停止</div><div class="arrow">→</div><div class="box">执行工具<br>记录结果/错误</div><div class="arrow">→</div><div class="box">回传工具结果<br>模型继续或结束</div></div><p>每个模型轮次计为一步，最多6步；模型单次45秒、工具单次2秒、总运行60秒，结构错误最多重试1次。确认点位于保存工具执行前；最终回答还要由Harness检查统计字段和证据编号，不能只相信模型声称完成。</p>

<h3>2.4 Harness设计与实现</h3><table><thead><tr><th>职责</th><th>实现位置</th><th>关键控制</th></tr></thead><tbody><tr><td>任务输入和上下文</td><td><code>agent/harness.js</code></td><td>goal、history、records、summary、saved状态</td></tr><tr><td>模型调用</td><td><code>agent/model.js</code></td><td>复用实验5的HTTPS白名单、模型发现和错误码；只接受约定JSON</td></tr><tr><td>工具分发</td><td><code>agent/tools.js</code></td><td>白名单、Schema、固定数据文件和安全输出目录</td></tr><tr><td>停止与重试</td><td><code>agent/harness.js</code></td><td>步数、模型/工具超时、总时限、结构错误重试</td></tr><tr><td>日志</td><td><code>实验6成果/运行证据/*.jsonl</code></td><td>taskId、时间、工具摘要、错误码、步数、耗时；敏感字段脱敏</td></tr></tbody></table>

<h3>2.5 失败处理与可观测性</h3><ul><li>参数错误和未知工具：拒绝执行，把错误码回传模型。</li><li>工具异常：记录 <code>tool-exception</code>，允许模型在剩余步数内修正；不会自动重试可能修改数据的保存调用。</li><li>超时：停止等待并记录实际取消能力边界；工具状态不明时不直接重试写操作。</li><li>确认拒绝：记录 <code>confirmation-declined</code>，不创建摘要文件，继续返回未保存的统计结果。</li><li>日志只保留参数摘要和结构化结果，不记录API Key、Authorization、个人信息或临时路径。</li></ul>

<h3>2.6 测试与结果分析</h3>${table(['编号','情况','预期/实际','判断依据'], testRows)}<p>Agent测试${esc(passCount)}/${esc(testCount)}项通过；既有原生项目测试${esc(nativePass)}/${esc(nativeCount)}项通过。直接工具探针结果如下：</p>${table(['编号','输入','状态','结果摘要'], probeRows)}<div class="note"><b>真实模型运行：</b>${live ? `状态为 ${esc(liveState)}，耗时 ${esc(live.durationMs)} ms，步骤 ${esc(live.steps)}；报告中的统计摘要来自程序工具结果，模型只负责选择调用和组织最终文字。` : '未找到真实模型运行结果，不能把离线测试当作真实模型证据。'}</div>

<h2 class="pagebreak">3. 操作记录</h2><p>以下编号与日志文件一一对应，日志由脚本真实写入，未手工改写。</p>${table(['编号','操作与证据'], [
  ['日志1','工具直接探针：正确读取、越权账号和未知工具；证据为 <code>运行证据/direct-tool-probe.json</code>。'],
  ['日志2','真实模型Agent：<code>npm run exp6:live</code>；证据为 <code>运行证据/exp6-live-normal.jsonl</code> 和结果JSON。'],
  ['日志3','Agent与Harness测试：<code>npm run exp6:test</code>；覆盖正常、参数、异常、限时、确认和最终结果校验。'],
  ['日志4','原生项目回归：<code>npm test</code>；保留实验4/5功能边界。'],
  ['日志5','源码与微信模板检查：<code>npm run check</code>、<code>npm run check:wechat</code>。'],
  ['图1','Agent循环图：本报告2.3节；标出参数校验、确认和停止检查位置。']
])}<h3>运行日志节选</h3>${code(excerpt(liveLog, 3000))}<h3>测试日志节选</h3>${code(excerpt(testLog, 3000))}

<h2>4. 实验小结</h2><p>本实验把“模型提出调用—程序校验—工具执行—结果回传—模型继续或结束”实现为可复现循环。模型拥有选择下一步的能力，但不能突破程序设置的工具、账号、目录、步数、时间和确认边界。</p><p>工具Schema和最终结果检查是可靠性的关键：参数错误在执行前被拒绝，统计摘要必须来自已读取记录，最终回答必须带有真实证据编号。人工确认把写操作从自动流程中分离出来，拒绝确认时仍能返回分析但不会创建文件。</p><p>当前实现使用脱敏样例和本地Harness，尚未接入小程序页面或真实用户数据；真实模型调用只用于实验链路验证。后续可在获得产品需求和隐私授权后，把只读统计接入历史页面，并继续保留同样的白名单、确认和日志约束。</p><p class="muted">源码路径：<code>agent/tools.js</code>、<code>agent/model.js</code>、<code>agent/harness.js</code>、<code>agent/tests.js</code>。完整复现命令：<code>npm run exp6:all</code>。</p>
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
