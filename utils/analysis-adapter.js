const LIMITATIONS = ['单机位 2D 姿态指标仅适合训练参考，不等于真实球速、力量或三维生物力学结论。', '机位、遮挡和画质会影响可靠性；不提供医疗或专业运动诊断。']
function newId() { return `report-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` }
function createFallbackAnalysis(meta) {
  return {
    id: newId(), source: 'demo', sourceLabel: '规则降级：演示指标（未分析视频动作）',
    video: { name: meta.name, size: meta.size, duration: meta.duration },
    scores: [
      { name: '击球时机', value: 68, issue: '演示训练方向：稳定准备姿态与击球点。', evidence: '固定样例分数，不是本次视频检测结论。' },
      { name: '发力链', value: 64, issue: '演示训练方向：练习下肢与躯干衔接。', evidence: '固定样例分数，当前未提取姿态关键点。' },
      { name: '回位恢复', value: 62, issue: '演示训练方向：低强度启动与回中。', evidence: '固定样例分数，不能据此判断真实动作缺陷。' }
    ],
    level: '待真实测评', tags: ['演示结果', '需姿态数据'], confidence: 0,
    advice: '可进行低强度无球热身。本次仅演示业务闭环，请导入真实姿态 JSON 后再参考个性化分析。',
    basis: '仅校验了视频格式、大小与时长。尚未对本次视频执行姿态识别，分数为预置演示数据。',
    limitations: LIMITATIONS, confirmed: false, aiStatus: 'idle', trainingPlan: null, createdAt: new Date().toISOString()
  }
}
function normalizeShuttlePoseReview(payload, meta) {
  const stroke = payload && Array.isArray(payload.stroke_metrics) && payload.stroke_metrics[0]
  if (!stroke) throw new Error('JSON 缺少 stroke_metrics 动作记录。')
  const descriptors = [{ key: 'timing', name: '击球时机' }, { key: 'chain', name: '发力链' }, { key: 'recovery', name: '回位恢复' }]
  const scores = descriptors.map(item => {
    const metric = stroke[item.key]
    const raw = metric && (metric.score != null ? metric.score : metric.total_score != null ? metric.total_score : metric.value)
    if (raw == null || !Number.isFinite(Number(raw))) throw new Error(`JSON 缺少有效 ${item.key} 分数。`)
    const breakdown = metric.score_breakdown || payload.score_breakdown && payload.score_breakdown[item.key]
    const evidence = breakdown && typeof breakdown === 'object' ? Object.keys(breakdown).slice(0, 5).map(key => `${key}: ${JSON.stringify(breakdown[key])}`).join('；') : 'JSON 未提供细分依据，请谨慎解释该分数。'
    return { name: item.name, value: Math.max(0, Math.min(100, Math.round(Number(raw)))), issue: String(metric.issue || '结合机位和细分指标复盘，不直接推断动作缺陷。'), evidence }
  })
  const rawConfidence = payload.confidence != null ? payload.confidence : stroke.confidence
  const isDemo = !!payload._notice
  const confidence = !isDemo && rawConfidence != null && Number.isFinite(Number(rawConfidence)) ? Math.max(0, Math.min(1, Number(rawConfidence))) : 0
  return { id: newId(), source: isDemo ? 'demo' : 'shuttleposereview', sourceLabel: isDemo ? '导入的格式样例（不是视频检测结果）' : '导入 ShuttlePoseReview 结构化 JSON', video: { name: meta.name, size: meta.size, duration: meta.duration }, scores,
    confidence, level: confidence >= 0.65 ? '训练参考' : '待可靠测评', tags: confidence >= 0.65 ? ['动作复盘可用'] : ['建议重新拍摄'],
    advice: '优先复盘较低分指标；AI 建议应结合实际体能执行。', basis: '依据用户导入的 JSON，不代表小程序已自行运行姿态模型。请确认 JSON 对应所选视频。',
    limitations: LIMITATIONS, confirmed: false, aiStatus: 'idle', trainingPlan: null, createdAt: new Date().toISOString() }
}
function runAnalysis(meta, options = {}) {
  return Promise.resolve().then(() => {
    if (options.fail) throw new Error('analysis-unavailable')
    return options.payload ? normalizeShuttlePoseReview(options.payload, meta) : createFallbackAnalysis(meta)
  })
}
module.exports = { runAnalysis, createFallbackAnalysis, normalizeShuttlePoseReview, LIMITATIONS }
