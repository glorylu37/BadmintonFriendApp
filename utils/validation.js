const MAX_VIDEO_SIZE = 100 * 1024 * 1024
function validateVideo(file = {}) {
  const path = file.tempFilePath || file.path || ''
  const name = file.name || path.split(/[\\/]/).pop() || ''
  const size = Number(file.size), duration = Number(file.duration)
  if (!path) return { ok: false, code: 'empty', message: '没有获取到视频文件，请重新选择。' }
  if (!/\.mp4$/i.test(name)) return { ok: false, code: 'format', message: '暂只支持 MP4 格式。' }
  if (!Number.isFinite(size) || size <= 0 || !Number.isFinite(duration) || duration <= 0) return { ok: false, code: 'metadata', message: '无法读取视频大小或时长，请重新选择有效视频。' }
  if (size > MAX_VIDEO_SIZE) return { ok: false, code: 'size', message: '视频不能超过 100MB。' }
  if (duration > 60) return { ok: false, code: 'duration', message: '视频不能超过 60 秒。' }
  return { ok: true, meta: { name, size, duration, sizeLabel: `${Math.round(size / 1024 / 1024 * 10) / 10 || '<0.1'}MB`, durationLabel: `${duration}秒` } }
}
module.exports = { validateVideo, MAX_VIDEO_SIZE }
