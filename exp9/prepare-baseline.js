'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const crypto = require('node:crypto')
const root = path.resolve(__dirname, '..')
const commit = '62ed6dee1b5e022b35d106b95059d2ec65a316e8'
const runtime = path.join(__dirname, '.runtime')
const target = path.join(runtime, 'baseline-62ed6de')
const manifestFile = path.join(__dirname, 'baseline-manifest.json')
const sources = ['exp8/service.js', 'exp7/core.js', 'exp7/config.js', 'exp7/client.js', 'exp7/judge.js', 'exp7/baseline.js', 'exp7/sanitize.js', 'rag/config.js', 'rag/llm.js', 'utils/training-plan.js']
function prepare() {
  fs.mkdirSync(target, { recursive: true })
  const archive = path.join(runtime, 'baseline.tar')
  execFileSync('git', ['archive', '--format=tar', '--output=' + archive, commit], { cwd: root })
  execFileSync('tar', ['-xf', archive, '-C', target])
  const hashes = Object.fromEntries(sources.map(source => [source, crypto.createHash('sha256').update(fs.readFileSync(path.join(target, source))).digest('hex')]))
  const manifest = { version: 'baseline', commit, description: 'Unmodified Experiment 8 integration; reproducible from Git commit; no .env copied.', sources: hashes }
  if (fs.existsSync(manifestFile) && JSON.stringify(JSON.parse(fs.readFileSync(manifestFile, 'utf8'))) !== JSON.stringify(manifest)) throw new Error('baseline-manifest-mismatch')
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n')
  console.log(target)
  return target
}
if (require.main === module) prepare()
module.exports = { prepare, commit, sources }
