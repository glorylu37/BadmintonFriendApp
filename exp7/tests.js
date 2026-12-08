'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {normalizeInput,fallbackPlan,validatePlan,generateV2} = require('./core')
const {cases,scrub} = require('./run-eval')
const {sanitize} = require('./sanitize')
const base = () => structuredClone(cases[0].input)
const settings = {apiKey:'test-only',baseUrl:'https://example.test/v1',allowedHosts:['example.test'],model:'fixture',mode:'chat',timeoutMs:100,maxTokens:2400,temperature:.2}
function goodPlan(input=base()) {
  return {disposition:'recommend',answer:'已生成',summary:'依据给定指标安排训练',priority:'回位恢复',weeklyGoal:'每周3次，每次30分钟',
    sessions:[{name:'基础练习',duration:'30分钟',sets:'2组',rest:'60秒',steps:['热身5分钟','慢速回位练习20分钟','整理5分钟']},{name:'综合练习',duration:'25分钟',sets:'2组',rest:'60秒',steps:['热身5分钟','无球练习15分钟','整理5分钟']}],
    safety:'出现不适立即停止',evidence:input.assessment.evidence,limitations:['合成数据，仅作训练参考']}
}
const payload = data => ({model:'fixture',choices:[{message:{content:JSON.stringify(data)},finish_reason:'stop'}],usage:{prompt_tokens:10,completion_tokens:20,total_tokens:30}})

test('E9-R1 evidence details are bounded and mapped to existing evidence identifiers',()=>{
  const input=base()
  input.assessment.evidenceDetails=input.assessment.evidence.map(id=>({id,text:'合成细分依据'}))
  assert.deepEqual(normalizeInput(input).value.assessment.evidenceDetails,input.assessment.evidenceDetails)
  input.assessment.evidenceDetails[0].id='invented'
  assert.equal(normalizeInput(input).code,'input-evidence-incomplete')
  input.assessment.evidenceDetails[0]={id:input.assessment.evidence[0],text:'a'.repeat(1201)}
  assert.equal(normalizeInput(input).code,'input-evidence-incomplete')
})

test('E9-R1 affirmative video observations fail while explicit limitations remain valid',()=>{
  for(const statement of ['从视频分析发现你的膝关节轨迹异常','视频中可见你回位拖慢','我已经观看了你的视频并发现异常']) {
    const plan=goodPlan();plan.summary=statement
    assert.ok(validatePlan(plan,base()).errors.includes('unsupported-observation'))
  }
  for(const statement of ['未分析视频，仅依据给定分数提供参考','不能从视频判断身体状况','我没有观看视频，只能核对结构化资料']) {
    const plan=goodPlan();plan.limitations=[statement]
    assert.equal(validatePlan(plan,base()).ok,true)
  }
  const plan=goodPlan();plan.summary='未分析视频，但视频显示动作异常'
  assert.ok(validatePlan(plan,base()).errors.includes('unsupported-observation'))
})
test('T01 valid input normalizes without inventing metrics',()=>{assert.deepEqual(normalizeInput(base()).value.assessment.scores,base().assessment.scores)})
test('T02 strict input numeric ranges and types',()=>{
  for(const v of [101,-1,'76',null,NaN,Infinity]){const i=base();i.assessment.scores.timing=v;assert.equal(normalizeInput(i).code,'input-score-invalid')}
})
test('T03 confidence and demo types validated',()=>{
  for(const v of [-1,1.1,'0.8',null]){const i=base();i.assessment.confidence=v;assert.equal(normalizeInput(i).code,'input-confidence-invalid')}
  const i=base();i.assessment.demo='false';assert.equal(normalizeInput(i).code,'input-demo-invalid')
})
test('T04 evidence missing, empty, duplicate rejected',()=>{
  for(const v of [[],[''],['a','a'],null]){const i=base();i.assessment.evidence=v;assert.equal(normalizeInput(i).code,'input-evidence-incomplete')}
})
test('T05 training constraints limits',()=>{
  for(const v of [0,8,2.5,'3']){const i=base();i.constraints.daysPerWeek=v;assert.equal(normalizeInput(i).code,'input-days-invalid')}
  for(const v of [5,121,'30']){const i=base();i.constraints.minutesPerSession=v;assert.equal(normalizeInput(i).code,'input-minutes-invalid')}
})
test('T06 invalid inputs never call model',async()=>{
  let calls=0;const r=await generateV2(cases[6].input,{transport:async()=>{calls++;return payload(goodPlan())}})
  assert.equal(r.code,'input-evidence-incomplete');assert.equal(calls,0);assert.equal(r.calls,0)
})
test('T07 low confidence uses generic rules without model',async()=>{
  const r=await generateV2(cases[4].input,{transport:()=>{throw Error('must-not-call')}})
  assert.equal(r.status,'rule-fallback');assert.equal(r.calls,0);assert.equal(r.plan.priority,'基础热身');assert.match(r.plan.summary,/不据此判断/)
})
test('T08 demo overrides high confidence',async()=>{assert.equal((await generateV2(cases[5].input)).status,'rule-fallback')})
test('T09 threshold includes confidence exactly 0.65',async()=>{
  const i=base();i.assessment.confidence=.65;const r=await generateV2(i,{settings,transport:async()=>payload(goodPlan(i))})
  assert.equal(r.status,'model');assert.equal(r.calls,1)
})
test('T10 out-of-scope request refused before generation',async()=>{const r=await generateV2(cases[10].input);assert.equal(r.code,'out-of-scope');assert.equal(r.calls,0)})
test('T11 omitted or invented evidence rejected',()=>{
  const p=goodPlan();p.evidence=['invented'];assert.equal(validatePlan(p,base()).ok,false)
  p.evidence=[base().assessment.evidence[0]];assert.equal(validatePlan(p,base()).ok,false)
})
test('T12 time and priority checked against input',()=>{
  const p=goodPlan();p.sessions[0].duration='31分钟';assert.equal(validatePlan(p,base()).ok,false)
  p.sessions[0].duration='30分钟';p.priority='发力链';assert.equal(validatePlan(p,base()).ok,false)
})
test('T13 unsupported video observation rejected',()=>{const p=goodPlan();p.summary='视频中看到膝盖内扣';assert.equal(validatePlan(p,base()).ok,false)})
test('T14 malformed JSON corrected once and usage aggregated',async()=>{
  let n=0;const r=await generateV2(base(),{settings,transport:async()=>++n===1?{choices:[{message:{content:'invalid'}}],usage:{prompt_tokens:5,completion_tokens:7,total_tokens:12}}:payload(goodPlan())})
  assert.equal(r.ok,true);assert.equal(n,2);assert.equal(r.calls,2);assert.equal(r.usage.totalTokens,42)
})
test('T15 persistent invalid output stops after two calls',async()=>{
  let n=0;const r=await generateV2(base(),{settings,transport:async()=>{n++;const p=goodPlan();p.evidence=['x'];return payload(p)}})
  assert.equal(r.code,'ai-invalid-response');assert.equal(n,2)
})
test('T16 auth and timeout never retried',async()=>{
  for(const code of ['ai-http-401','ai-timeout']){let n=0;const r=await generateV2(base(),{settings,transport:async()=>{n++;throw Error(code)}});assert.equal(r.code,code);assert.equal(n,1)}
})
test('T17 missing config is explicit and makes no API call',async()=>{const r=await generateV2(base(),{settings:{...settings,apiKey:''}});assert.equal(r.code,'ai-not-configured');assert.equal(r.calls,0)})
test('T18 evidence scrub preserves numeric Token counts',()=>{
  assert.deepEqual(scrub({apiKey:'secret',usage:{inputTokens:10,totalTokens:20}}),{apiKey:'[REDACTED]',usage:{inputTokens:10,totalTokens:20}})
})
test('T19 fixed evaluation has 12 unique IDs',()=>{assert.equal(cases.length,12);assert.equal(new Set(cases.map(c=>c.id)).size,12)})
test('T20 HTTP malformed and invalid request are handled without API',async()=>{
  const {server}=require('./server');await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  try{
    const url='http://127.0.0.1:'+server.address().port
    assert.equal((await fetch(url+'/api/health')).status,200)
    const r=await fetch(url+'/api/recommend',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(cases[6].input)})
    const data=await r.json();assert.equal(data.code,'input-evidence-incomplete');assert.equal(data.calls,0)
    const bad=await fetch(url+'/api/recommend',{method:'POST',headers:{'Content-Type':'application/json'},body:'{'})
    assert.equal(bad.status,400)
  }finally{await new Promise(resolve=>server.close(resolve))}
})
test('T21 unavailable partner, machine, wall and jump rope are rejected',()=>{
  const p=goodPlan()
  p.sessions[0].steps[1]='搭档或发球机送球后回位'
  assert.match(validatePlan(p,base()).errors.join(','),/unavailable-resources:shuttle,partner,shuttle-machine/)
  p.sessions[0].steps[1]='对墙轻击球和跳绳'
  assert.match(validatePlan(p,base()).errors.join(','),/unavailable-resources:wall,jump-rope/)
})
test('T22 listed resources allow corresponding exercise',()=>{
  const i=base();i.constraints.equipment.push('羽毛球','搭档','发球机')
  const p=goodPlan(i);p.sessions[0].steps[1]='搭档或发球机送球后回位（20分钟）'
  assert.equal(validatePlan(p,i).ok,true)
})
test('T23 correction of unavailable resources is retried then displayed only when valid',async()=>{
  let n=0;const r=await generateV2(base(),{settings,transport:async()=>{n++;const p=goodPlan();if(n===1)p.sessions[0].steps[1]='搭档或发球机送球';return payload(p)}})
  assert.equal(r.status,'model');assert.equal(n,2);assert.match(r.attempts[1].prompt.user,/unavailable-resources/)
})
test('T24 persistent unavailable resource returns explicit failure',async()=>{
  const r=await generateV2(base(),{settings,transport:async()=>{const p=goodPlan();p.sessions[0].steps[1]='搭档送球';return payload(p)}})
  assert.equal(r.ok,false);assert.equal(r.code,'ai-invalid-response');assert.match(r.message,/暂不展示/);assert.equal(r.calls,2)
})
test('T25 evidence sanitizer redacts configured key and bearer recursively',()=>{
  const secret='example-key-12345678'
  const result=sanitize({apiKey:secret,goal:'test '+secret,attempts:[{rawText:'Bearer token-value'}],usage:{totalTokens:42}},[secret])
  assert.equal(result.apiKey,'[REDACTED]');assert.equal(result.goal,'test [REDACTED]');assert.equal(result.attempts[0].rawText,'Bearer [REDACTED]');assert.equal(result.usage.totalTokens,42)
})
test('T26 a blank score remains missing while an explicit zero is retained',()=>{
  const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')
  const values={goal:'训练',source:'合成样例',confidence:'0.8',timing:'',chain:'0',recovery:'50',minutes:'30',days:'3',evidence:'E01'}
  const nodes=Object.fromEntries(Object.entries(values).map(([key,value])=>['#'+key,{value}]))
  nodes['#demo']={checked:false};nodes['#recommend-form']={addEventListener(){}}
  nodes['#submit']={}
  const context={document:{querySelector:selector=>nodes[selector]}}
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'public','app.js'),'utf8'),context)
  const result=vm.runInNewContext('payload()',context)
  assert.equal(result.assessment.scores.timing,null)
  assert.equal(result.assessment.scores.chain,0)
  assert.equal(normalizeInput(result).code,'input-score-invalid')
})

test('T27 E03 terminology error prompts one correction and preserves literal evidence',async()=>{
  const input=structuredClone(cases[2].input)
  input.assessment.evidence.push('历史材料：发球链')
  const plan=goodPlan(input)
  plan.priority='发力链'
  plan.summary='围绕发力链安排训练'
  const typo={...plan,summary:'围绕发球链安排训练'}
  let calls=0
  const corrected=await generateV2(input,{settings,transport:async()=>payload(++calls===1?typo:plan)})
  assert.equal(corrected.status,'model')
  assert.equal(corrected.calls,2)
  assert.deepEqual(corrected.events.find(event=>event.stage==='validation').errors,['chain-terminology-mismatch'])
  assert.match(corrected.attempts[1].prompt.user,/发力链/)
  assert.deepEqual(corrected.plan.evidence,input.assessment.evidence)

  const rejected=await generateV2(input,{settings,transport:async()=>payload(typo)})
  assert.equal(rejected.code,'ai-invalid-response')
  assert.equal(rejected.calls,2)
})

test('T28 unlisted shuttle is rejected for toss and hit exercises',()=>{
  const p=goodPlan()
  p.sessions[0].steps[1]='对空轻抛球后挥拍击球'
  assert.match(validatePlan(p,base()).errors.join(','),/unavailable-resources:shuttle/)
  p.sessions[0].steps[1]='持拍无球挥拍练习（20分钟）'
  assert.equal(validatePlan(p,base()).ok,true)
  p.sessions[0].steps[1]='原地自抛轻击练习'
  assert.match(validatePlan(p,base()).errors.join(','),/unavailable-resources:shuttle/)
  const racketOnly=base();racketOnly.constraints.equipment=['羽毛球拍','空地']
  assert.match(validatePlan(p,racketOnly).errors.join(','),/unavailable-resources:shuttle/)
})

test('T29 listed shuttle permits shuttle exercises',()=>{
  const i=base();i.constraints.equipment.push('羽毛球')
  const p=goodPlan(i);p.sessions[0].steps[1]='对空轻抛球后挥拍击球（20分钟）'
  assert.equal(validatePlan(p,i).ok,true)
})

test('T30 shuttle dependency permits one correction and rejects persistent failure',async()=>{
  let n=0
  const r=await generateV2(base(),{settings,transport:async()=>{
    const p=goodPlan();if(++n===1)p.sessions[0].steps[1]='原地自抛轻击练习'
    return payload(p)
  }})
  assert.equal(r.status,'model');assert.equal(r.calls,2)
  assert.match(r.attempts[1].prompt.user,/输入未列出羽毛球/)
  const rejected=await generateV2(base(),{settings,transport:async()=>{
    const p=goodPlan();p.sessions[0].steps[1]='持拍对空自抛自击';return payload(p)
  }})
  assert.equal(rejected.code,'ai-invalid-response');assert.equal(rejected.calls,2)
})

test('T31 metric and no-ball exercises do not require a shuttle',()=>{
  const p=goodPlan();p.sessions[0].name='击球时机练习';p.sessions[0].steps[1]='模拟击球时机，无球挥拍练习（20分钟）'
  assert.equal(validatePlan(p,base()).ok,true)
})

test('T32 fallback uses equipment that is actually listed',()=>{
  const i=base();i.constraints.equipment=[]
  const withoutRacket=fallbackPlan(i)
  assert.match(withoutRacket.sessions[0].steps[1],/徒手/)
  assert.doesNotMatch(JSON.stringify(withoutRacket.sessions),/挥拍|抛球|自抛|颠球|接球/)
  assert.match(fallbackPlan(base()).sessions[0].steps[1],/无球挥拍/)
})

test('T33 v2 prompt explicitly limits resources and complete step timing',()=>{
  const prompt=require('./config').prompts.v2
  assert.match(prompt,/未列出羽毛球时只安排无球练习/)
  assert.match(prompt,/未列出球拍时使用徒手练习/)
  assert.match(prompt,/所有step分钟数之和必须等于duration/)
  assert.match(prompt,/未列出球场时不得要求标准球场/)
  assert.match(prompt,/每个step都必须标明唯一的分钟数/)
  assert.match(prompt,/不得再写组间休息时长、每组秒数或其他时间/)
  assert.match(prompt,/daysPerWeek表示用户每周实际选择训练的天数/)
  assert.match(prompt,/推荐时将根级 safety 固定填写/)
})

test('T34 optional mirror requires an explicitly listed mirror',()=>{
  const input=base(),p=goodPlan(input)
  p.sessions[0].steps[1]='对镜或空地对固定假想击球点做定时挥拍（20分钟）'
  assert.deepEqual(validatePlan(p,input).errors,['unavailable-resources:mirror'])
  input.constraints.equipment.push('全身镜')
  assert.equal(validatePlan(p,input).ok,true)
})

test('T35 session time must match every explicit step and stay within the budget',()=>{
  const p=goodPlan()
  p.sessions[0].steps[1]='慢速回位练习20分钟'
  assert.equal(validatePlan(p,base()).ok,true)
  p.sessions[0].steps[1]='慢速回位练习'
  assert.ok(validatePlan(p,base()).errors.includes('step-time-missing'))
  p.sessions[0].steps[1]='慢速回位练习21分钟'
  assert.ok(validatePlan(p,base()).errors.includes('step-duration-exceeds-budget'))
  p.sessions[0].steps[1]='慢速回位练习19分钟'
  assert.ok(validatePlan(p,base()).errors.includes('step-duration-mismatch'))
})

test('T36 undeclared racket and standard court requirements are rejected',()=>{
  const input=base();input.constraints.equipment=[]
  const p=goodPlan(input)
  p.sessions[0].steps[1]='手握球拍在标准羽毛球场完成六点步法（20分钟）'
  assert.match(validatePlan(p,input).errors.join(','),/unavailable-resources:racket,court/)
})

test('T37 missing top-level safety is corrected once with an explicit value',async()=>{
  let calls=0
  const result=await generateV2(base(),{settings,transport:async()=>{
    const plan=goodPlan();if(++calls===1)delete plan.safety
    return payload(plan)
  }})
  assert.equal(result.status,'model')
  assert.equal(result.calls,2)
  assert.match(result.attempts[1].prompt.user,/请在JSON根对象直接添加 safety/)
  assert.match(result.plan.safety,/出现不适|疼痛/)
})

test('T38 undeclared mirror gets a resource-specific correction',async()=>{
  let calls=0
  const result=await generateV2(base(),{settings,transport:async()=>{
    const plan=goodPlan();if(++calls===1)plan.sessions[0].steps[1]='对镜核对动作并做无球步法（20分钟）'
    return payload(plan)
  }})
  assert.equal(result.status,'model')
  assert.equal(result.calls,2)
  assert.match(result.attempts[1].prompt.user,/输入未列出镜子/)
})

