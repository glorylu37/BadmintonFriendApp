function decorateReport(report) {
  if (!report || !Array.isArray(report.scores)) return null
  const scores = report.scores.filter(item => item && typeof item === 'object').map(item => ({ ...item, value: Math.max(0, Math.min(100, Math.round(Number(item.value) || 0))) }))
  const confidence = Math.max(0, Math.min(1, Number(report.confidence) || 0))
  const providerLabels = { cloudbase: '微信云开发内置 AI', proxy: '中转站 OpenAI 兼容接口', zrocode: 'zrocode 中转站', moxi: '中转站 OpenAI 兼容接口', qwen: '阿里云百炼/通义千问', ark: '火山方舟/豆包' }
  return { ...report, scores, confidence, confidenceLabel: confidence >= 0.8 ? '较高' : confidence >= 0.65 ? '中等' : '较低', scoreAverage: Math.round(scores.reduce((sum, item) => sum + item.value, 0) / Math.max(1, scores.length)), tags: Array.isArray(report.tags) ? report.tags : [], limitations: Array.isArray(report.limitations) ? report.limitations : [], aiProviderLabel: providerLabels[report.aiProvider] || report.aiProvider || '' }
}
module.exports = { decorateReport }
