'use strict'

const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const functionDir = 'cloudfunctions/generateTrainingPlanV2'
const validator = 'utils/training-plan.js'
const librarySources = [
  'exp7/baseline.js', 'exp7/client.js', 'exp7/config.js', 'exp7/core.js', 'exp7/judge.js',
  'exp7/sanitize.js', 'exp8/service.js', 'rag/config.js', 'rag/llm.js', validator
]
const names = new Map(librarySources.map(source => [source, source.replace('/', '-')]))
const entryFiles = ['index.js', 'package.json', 'config.json']

function flatSource(source) {
  const code = fs.readFileSync(path.join(root, source), 'utf8').replace(/\r\n/g, '\n')
  const content = code.replace(/\brequire\((['"])(\.[^'"]+)\1\)/g, (_require, quote, dependency) => {
    const relative = path.posix.join(path.posix.dirname(source), dependency)
    const filename = names.get(relative) || names.get(`${relative}.js`)
    if (!filename) throw new Error(`打包清单缺少 ${source} 依赖的 ${dependency}`)
    return `require(${quote}./${filename}${quote})`
  })
  return Buffer.from(`// Generated from ${source} by scripts/exp8-cloud-package.js.\n${content}`)
}

function removeOldLibrary() {
  const legacy = path.join(root, functionDir, 'lib')
  if (!fs.existsSync(legacy)) return
  // Remove only the known generated files from the retired directory layout.
  const folders = [...new Set(librarySources.map(source => path.dirname(source)))]
  if (fs.lstatSync(legacy).isSymbolicLink()) throw new Error('旧 lib 目录是链接，请先检查')
  for (const folder of folders) {
    const dir = path.join(legacy, folder)
    if (!fs.existsSync(dir)) continue
    if (fs.lstatSync(dir).isSymbolicLink()) throw new Error(`旧 lib/${folder} 目录是链接，请先检查`)
    for (const source of librarySources.filter(source => path.dirname(source) === folder)) {
      const target = path.join(legacy, source)
      if (fs.existsSync(target) && fs.lstatSync(target).isFile()) fs.unlinkSync(target)
    }
    fs.rmdirSync(dir)
  }
  fs.rmdirSync(legacy)
}

function prepareCloudPackage({ check = false } = {}) {
  const files = librarySources.map(source => [`${functionDir}/${names.get(source)}`, flatSource(source)])
  files.push(['cloudfunctions/saveAssessment/training-plan.js', fs.readFileSync(path.join(root, validator))])
  if (!check) removeOldLibrary()

  const flatNames = new Set([...entryFiles, ...names.values()])
  const entries = fs.readdirSync(path.join(root, functionDir), { withFileTypes: true })
  const mismatches = []
  for (const entry of entries) {
    if (!entry.isFile() || !flatNames.has(entry.name)) mismatches.push(`${functionDir}/${entry.name}（部署目录只能包含预期文件）`)
  }
  for (const name of entryFiles) {
    if (!entries.some(entry => entry.isFile() && entry.name === name)) mismatches.push(`${functionDir}/${name}`)
  }
  if (mismatches.length) throw new Error(mismatches.join('\n'))

  for (const [relativeTarget, bytes] of files) {
    const target = path.join(root, relativeTarget)
    if (check) {
      if (!fs.existsSync(target) || !fs.readFileSync(target).equals(bytes)) mismatches.push(relativeTarget)
      continue
    }
    fs.writeFileSync(target, bytes)
  }
  if (mismatches.length) throw new Error('实验8云函数包与源文件不同步，请执行 node scripts/exp8-cloud-package.js\n' + mismatches.join('\n'))
  return files.length
}

if (require.main === module) {
  const check = process.argv.includes('--check')
  const count = prepareCloudPackage({ check })
  console.log(`[实验8] ${check ? '已校验' : '已准备'} ${count} 个云函数源码文件，V2 部署目录为平铺结构。`)
}

module.exports = { prepareCloudPackage }
