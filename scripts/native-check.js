const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const root = path.resolve(__dirname, '..')
const project = JSON.parse(fs.readFileSync(path.join(root, 'project.config.json'), 'utf8'))
const mp = path.join(root, project.miniprogramRoot || './')
const app = JSON.parse(fs.readFileSync(path.join(mp, 'app.json'), 'utf8'))
const walk = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.name === 'node_modules' ? [] : entry.isDirectory() ? walk(path.join(directory, entry.name)) : [path.join(directory, entry.name)])
function assert(condition, label) { if (!condition) throw new Error(label); console.log(`[PASS] ${label}`) }
assert(project.compileType === 'miniprogram' && project.cloudfunctionRoot === 'cloudfunctions/', '微信开发者工具原生项目配置')
assert(Number(String(project.libVersion || '0').split('.').map(Number).join('')) >= 3151, '云开发 AI 所需基础库版本不低于3.15.1')
assert(app.pages.length === 7 && app.tabBar.list.length === 5, '七页面、五底栏入口保留')
for (const page of app.pages) {
  for (const ext of ['js', 'json', 'wxml', 'wxss']) assert(fs.existsSync(path.join(mp, `${page}.${ext}`)), `${page}.${ext}`)
  const js = fs.readFileSync(path.join(mp, `${page}.js`), 'utf8')
  const template = fs.readFileSync(path.join(mp, `${page}.wxml`), 'utf8')
  const handlers = [...template.matchAll(/(?:bind|catch)(?:tap|input|change|confirm)="([A-Za-z]\w*)"/g)].map(match => match[1])
  for (const handler of handlers) if (!new RegExp(`\\b${handler}\\s*(?:\\(|[,}])`).test(js)) throw new Error(`缺少事件处理：${page}:${handler}`)
  if (/\buniCloud\b|\buni\.|from ['"]vue/.test(js) || /@tap|v-if|v-for|\.join\(|\.slice\(/.test(template)) throw new Error(`发现跨平台残留：${page}`)
}
for (const tab of app.tabBar.list) for (const key of ['iconPath', 'selectedIconPath']) assert(fs.existsSync(path.join(mp, tab[key])), `底栏图片 ${tab[key]}`)
// 客户端位于项目根目录时，不把云函数、脚本和文档当作客户端打包内容。
const clientFiles = ['app.js', 'app.json', 'sitemap.json'].map(file => path.join(mp, file)).concat(walk(path.join(mp, 'pages')), walk(path.join(mp, 'utils')))
for (const file of [...clientFiles, ...walk(path.join(root, 'cloudfunctions'))]) {
  if (file.endsWith('.json')) JSON.parse(fs.readFileSync(file, 'utf8'))
  if (file.endsWith('.js')) {
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' })
    if (result.status !== 0) throw new Error(result.stderr)
  }
}
for (const name of ['syncUser', 'listBanners', 'listHistory', 'saveAssessment', 'adminListUsers', 'adminGetUser', 'generateTrainingPlan']) {
  const fn = path.join(root, project.cloudfunctionRoot, name)
  assert(fs.existsSync(path.join(fn, 'index.js')) && fs.existsSync(path.join(fn, 'package.json')), `微信云函数 ${name}`)
}
const cloud = fs.readFileSync(path.join(mp, 'utils/cloud.js'), 'utf8')
assert(cloud.includes('wx.cloud.init') && cloud.includes('wx.cloud.callFunction'), '原生微信云开发接口')
const client = clientFiles.filter(file => /\.(js|json|wxml)$/.test(file)).map(file => fs.readFileSync(file, 'utf8')).join('\n')
assert(!/sk-(?:ws-|[a-zA-Z0-9]{16})/.test(client) && !/Bearer /.test(client), '前端不包含模型密钥或鉴权头')
console.log('[PASS] 原生源码和云函数语法检查通过；不代表云端已部署或真实 AI 已连通。')
