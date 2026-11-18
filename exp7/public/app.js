'use strict'

const $ = selector => document.querySelector(selector)
const form = $('#recommend-form')
const button = $('#submit')
const numberOrNull = selector => {
  const value = $(selector).value.trim()
  return value === '' ? null : Number(value)
}

function payload() {
  return {
    goal: $('#goal').value.trim(),
    assessment: {
      source: $('#source').value,
      confidence: numberOrNull('#confidence'),
      demo: $('#demo').checked,
      scores: { timing: numberOrNull('#timing'), chain: numberOrNull('#chain'), recovery: numberOrNull('#recovery') },
      evidence: $('#evidence').value.split(/\r?\n/).map(value => value.trim()).filter(Boolean)
    },
    constraints: { minutesPerSession: numberOrNull('#minutes'), daysPerWeek: numberOrNull('#days'), equipment: ['球拍', '场地', '羽毛球'] }
  }
}

function showError(result) {
  $('#result-empty').classList.add('hidden')
  $('#result-content').classList.add('hidden')
  $('#result-error').classList.remove('hidden')
  $('#result-badge').textContent = '已拦截'
  $('#result-badge').style.color = '#b3483b'
  $('#result-badge').style.background = '#fff0ed'
  $('#error-title').textContent = result.code || '处理失败'
  $('#error-message').textContent = result.message || '输入未通过校验，请检查字段。'
  $('#result-subtitle').textContent = '程序已返回明确失败原因'
}

function showPlan(result) {
  const plan = result.plan
  $('#result-empty').classList.add('hidden')
  $('#result-error').classList.add('hidden')
  $('#result-content').classList.remove('hidden')
  $('#result-badge').textContent = result.status === 'rule-fallback' ? '规则降级' : '模型生成'
  $('#result-badge').style.color = result.status === 'rule-fallback' ? '#9b6b12' : '#167e61'
  $('#result-badge').style.background = result.status === 'rule-fallback' ? '#fff6df' : '#e8f8f2'
  $('#result-subtitle').textContent = result.status === 'rule-fallback' ? '置信度或数据性质触发规则降级' : '已完成基础字段、证据及部分资源检查'
  $('#priority-tag').textContent = plan.priority
  $('#summary').textContent = plan.summary
  $('#weekly').textContent = plan.weeklyGoal
  $('#status').textContent = result.status === 'rule-fallback' ? '规则降级' : 'AI + 基础检查'
  $('#evidence-count').textContent = `${plan.evidence.length} 条`
  $('#duration').textContent = result.model?.durationMs ? `${result.model.durationMs} ms` : '本地规则'
  $('#sessions').innerHTML = plan.sessions.map(session => `<article class="session"><div class="session-head"><h4>${escapeHtml(session.name)}</h4><span class="session-meta">${escapeHtml(session.duration)} · ${escapeHtml(session.sets)} · ${escapeHtml(session.rest)}</span></div><ol>${session.steps.map(step => `<li>${escapeHtml(step)}</li>`).join('')}</ol></article>`).join('')
  $('#safety').textContent = plan.safety
  $('#limitations').innerHTML = plan.limitations.map(item => `<li>${escapeHtml(item)}</li>`).join('')
  $('#evidence-list').innerHTML = plan.evidence.map(item => `<span>${escapeHtml(item)}</span>`).join('')
}

function escapeHtml(value) { return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])) }

form.addEventListener('submit', async event => {
  event.preventDefault()
  button.disabled = true
  button.querySelector('span').textContent = '处理中…'
  try {
    const response = await fetch('/api/recommend', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload()) })
    const result = await response.json()
    if (!result.ok) showError(result); else showPlan(result)
  } catch (error) {
    showError({ code: 'network-error', message: '无法连接本地原型服务，请确认服务仍在运行。' })
  } finally {
    button.disabled = false
    button.querySelector('span').textContent = '生成训练建议'
  }
})
