'use strict'
// A read-only local viewer of saved evaluation evidence, not a new AI result.
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]))
const load = name => JSON.parse(fs.readFileSync(path.join(__dirname, 'results', name, 'run.json'), 'utf8'))
function page(query) {
  const baseline=load('baseline-live-20261201'), round1=load('round1-live-20261201')
  const selected=query.get('version')==='baseline'?baseline:round1
  const id=/^E(?:0[1-9]|1\d|20)$/.test(query.get('id')||'')?query.get('id'):'E07'
  const row=selected.cases.find(item=>item.id===id)
  const trace=JSON.parse(fs.readFileSync(path.join(__dirname,'results',selected.runId,row.tracePath),'utf8'))
  const request=trace.find(event=>event.kind==='model-request')
  const groups={'real':'真实DeepSeek','no-model':'程序拒绝/降级','injected':'受控故障注入'}
  const outcome=item=>item.automatic.pass?'通过':'未通过'
  return `<!doctype html><html lang="zh"><meta charset="utf-8"><title>实验9 第一周实测证据</title><style>
body{font-family:Microsoft YaHei, sans-serif;background:#f5f8f7;color:#16372d;margin:32px;line-height:1.5}main{max-width:1200px;margin:auto}h1{margin-bottom:6px}p{margin:8px 0}a{color:#23634c}nav{margin:15px 0}table{border-collapse:collapse;width:100%;background:white;font-size:14px}th,td{border:1px solid #bdcec5;padding:7px;text-align:left}th{background:#e0eee6}article{display:grid;grid-template-columns:1fr 1fr;gap:18px}section{background:white;border:1px solid #bdcec5;padding:16px;margin:14px 0;min-width:0}pre{white-space:pre-wrap;overflow-wrap:anywhere;color:#293c34;font-size:13px;margin:6px 0}small{color:#52655c}.fail{color:#a83021}.pass{color:#166443}.label{padding:3px 8px;background:#e0eee6}</style><main>
<h1>实验9 第一周实测证据</h1><p>2026年12月1日 · 实验8实际服务 · DeepSeek Flash · 固定20条测试</p>
<small>此页面只读展示本轮已保存的JSON与Trace。合成测评分数不代表真实视频检测；故障注入不是DeepSeek真实失败。第二轮尚未执行。</small>
<table><tr><th>版本</th><th>全量自动检查</th><th>真实模型子集</th><th>真实请求</th><th>故障注入调用</th><th>已知Token</th></tr>${[baseline,round1].map(run=>`<tr><td>${run.version==='baseline'?'实验8原始基线':'第一轮：证据忠实性'}</td><td>${run.summary.passed}/20</td><td>${run.summary.groups.real.passed}/8</td><td>${run.summary.realCalls}</td><td>${run.summary.injectedCalls}</td><td>${run.summary.realTokens.totalTokens}</td></tr>`).join('')}</table>
<nav>${['E01','E06','E07','E08','E16','E17','E18','E20'].map(key=>`<a href="?version=${selected.version}&id=${key}">${key}</a>`).join(' · ')}　|　<a href="?version=baseline&id=${id}">查看基线</a> · <a href="?version=round1&id=${id}">查看第一轮</a></nav>
<h2>${esc(row.id)} ${esc(row.label)} <span class="${row.automatic.pass?'pass':'fail'}">${outcome(row)}</span></h2><p><span class="label">${groups[row.group]}</span>　${esc(selected.runId)}　${row.durationMs} ms　状态 ${esc(row.output.status)}${row.output.code?' / '+esc(row.output.code):''}</p><small>任务号 ${esc(row.taskId)} · 判定规则 ${esc(selected.provenance.judgeHash.slice(0,16))}…</small>
<article><section><h3>实际传入模型的上下文</h3><pre>${esc(request?.body?.messages?.find(message=>message.role==='user')?.content||'未发起模型请求')}</pre><h3>自动判断</h3><pre>${esc(JSON.stringify(row.automatic,null,2))}</pre></section><section><h3>实际服务返回</h3><pre>${esc(JSON.stringify(row.output,null,2))}</pre></section></article><p>完整证据：exp9/results/${esc(selected.runId)}/${esc(row.tracePath)}</p><small>Token为可获取用量；基线有两次真实请求未获得usage，不能据此认定零费用。原始输出保持不变。</small></main></html>`
}
const server=http.createServer((req,res)=>{
  try { res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(page(new URL(req.url,'http://127.0.0.1').searchParams)) }
  catch { res.writeHead(500);res.end('Saved evidence unavailable') }
})
if(require.main===module)server.listen(4199,'127.0.0.1',()=>console.log('Evidence viewer: http://127.0.0.1:4199'))
module.exports={page,server}
