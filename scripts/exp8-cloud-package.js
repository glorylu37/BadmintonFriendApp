'use strict'

const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const library = 'cloudfunctions/generateTrainingPlanV2/lib'
const validator = 'utils/training-plan.js'
const librarySources = [
  'exp7/baseline.js', 'exp7/client.js', 'exp7/config.js', 'exp7/core.js', 'exp7/judge.js',
  'exp7/sanitize.js', 'exp8/service.js', 'rag/config.js', 'rag/llm.js', validator
]
const files = librarySources.map(source => [source, `${library}/${source}`])
files.push([validator, 'cloudfunctions/saveAssessment/training-plan.js'])

function prepareCloudPackage({ check = false } = {}) {
  const mismatches = []
  for (const [source, relativeTarget] of files) {
    const bytes = fs.readFileSync(path.join(root, source))
    const target = path.join(root, relativeTarget)
    if (check) {
      if (!fs.existsSync(target) || !fs.readFileSync(target).equals(bytes)) mismatches.push(relativeTarget)
      continue
    }
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, bytes)
  }
  if (mismatches.length) throw new Error('实验8云函数包与源文件不同步，请执行 node scripts/exp8-cloud-package.js\n' + mismatches.join('\n'))
  return files.length
}

if (require.main === module) {
  const check = process.argv.includes('--check')
  const count = prepareCloudPackage({ check })
  console.log(`[实验8] ${check ? '已校验' : '已准备'} ${count} 个云函数源码副本。`)
}

module.exports = { prepareCloudPackage }
