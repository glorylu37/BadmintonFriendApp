const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const projectRoot = path.resolve(__dirname, '..')
// 可用参数指定其他安装目录：node scripts/wechat-compile-check.js "D:/微信web开发者工具"
const toolRoot = process.argv[2] || 'D:/微信web开发者工具'
const compilerRoot = path.join(toolRoot, 'code/package.nw/node_modules/wcc-exec')
const project = JSON.parse(fs.readFileSync(path.join(projectRoot, 'project.config.json'), 'utf8'))
const mp = path.join(projectRoot, project.miniprogramRoot || './')
const app = JSON.parse(fs.readFileSync(path.join(mp, 'app.json'), 'utf8'))
for (const [tool, suffix] of [['wcc', 'wxml'], ['wcsc', 'wxss']]) {
  const binary = path.join(compilerRoot, `${tool}.exe`)
  if (!fs.existsSync(binary)) throw new Error(`找不到微信编译器：${binary}，请传入微信开发者工具安装目录。`)
  const files = app.pages.map(page => `${page}.${suffix}`)
  const args = tool === 'wcsc' ? ['-js', '-pc', String(app.pages.length + 1), 'app.wxss', ...files, 'pages/index/banner.wxss', 'pages/role-center/extra.wxss', 'pages/assessment/extra.wxss'] : files
  const result = spawnSync(binary, args, { cwd: mp, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 })
  if (result.error || result.status !== 0) throw new Error(result.error && result.error.message || result.stderr || `微信编译失败：${tool}`)
  console.log(`[PASS] ${tool}: ${files.length} files; native compiler exit=0; output=${Buffer.byteLength(result.stdout)} bytes`)
  if (result.stderr) console.log(result.stderr)
}
console.log('[PASS] 官方 WXML/WXSS 编译器通过。模拟器操作、真机与云端连通仍需独立验证。')
