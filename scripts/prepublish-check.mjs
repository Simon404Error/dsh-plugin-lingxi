#!/usr/bin/env node
/**
 * 发布前检查 —— 由 `prepublishOnly` 自动触发。
 *
 * ## 为什么需要它
 *
 * 这个插件处理的是**用户的登录凭据**。一旦误把自己机器上的
 * `lingxi-cred.json` 或者带明文 cookie 的调试代码打进包里，
 * 泄露的是账号，无法撤回（npm 的 unpublish 有 72 小时限制，
 * 而历史版本仍可能被镜像缓存）。
 *
 * 所以发布前必须过一遍：凭据文件、明文 cookie、个人路径。
 *
 * ## 检查项
 *
 * 1. 待发布文件里不能有凭据 / 本地状态文件
 * 2. 源码里不能有明文 cookie 形态的字符串
 * 3. 不能有硬编码的个人路径
 * 4. package.json 关键字段与 files 路径完整性
 */

import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { join, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
let failed = 0

function fail(msg) {
  console.error(`  ✗ ${msg}`)
  failed++
}
function ok(msg) {
  console.log(`  ✓ ${msg}`)
}

// ── 1. package.json ──
console.log('\n[1/4] package.json')

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

for (const k of ['name', 'version', 'license', 'main', 'dsh']) {
  if (!pkg[k]) fail(`缺少字段: ${k}`)
}
if (pkg.name && !/^(@[a-z0-9-]+\/)?[a-z0-9-]+$/.test(pkg.name)) fail(`包名不合法: ${pkg.name}`)
if (pkg.private === true) fail('private=true，这个包发不出去')
if (!pkg.publishConfig?.access) fail('缺少 publishConfig.access（scope 包必须为 public）')
else ok('publishConfig.access = ' + pkg.publishConfig.access)

for (const f of pkg.files ?? []) {
  if (!existsSync(join(ROOT, f))) fail(`files 里声明了但不存在: ${f}`)
}
ok(`files 声明的 ${(pkg.files ?? []).length} 项全部存在`)

// ── 2. 凭据文件 ──
console.log('\n[2/4] 凭据与本地状态文件')

const FORBIDDEN = [
  /^lingxi-cred\.json$/,
  /\.cred\.json$/,
  /^dsh-connect-lingxi\.settings\.json$/,
  /^dsh-connect-lingxi\.autocheckin\.json$/,
  /^\.env$/,
  /^\.npmrc$/,
]

/** 递归列出会被发布的内容（跟着 files 走） */
function walk(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

const published = []
for (const f of pkg.files ?? []) {
  const p = join(ROOT, f)
  if (!existsSync(p)) continue
  if (statSync(p).isDirectory()) walk(p, published)
  else published.push(p)
}
// package.json / README / LICENSE 总是会被发
for (const f of ['package.json', 'README.md', 'LICENSE']) {
  const p = join(ROOT, f)
  if (existsSync(p)) published.push(p)
}

let leaked = 0
for (const p of published) {
  const base = p.split(/[\\/]/).pop()
  if (FORBIDDEN.some((re) => re.test(base))) {
    fail(`待发布文件里含敏感文件: ${relative(ROOT, p)}`)
    leaked++
  }
}
if (leaked === 0) ok(`待发布 ${published.length} 个文件里没有凭据文件`)

// ── 3. 明文凭据与个人路径 ──
console.log('\n[3/4] 源码扫描')

const CRED_RE = /(kso_sid|wps_sid)\s*[:=]\s*['"][A-Za-z0-9+/=]{30,}['"]/g
// 个人路径：任何 C:\Users\<具体名字> 或常见个人工作盘
const PATH_RE = /[A-Z]:\\Users\\(?!<|USERPROFILE|\$|%|\{)[A-Za-z0-9_.-]{2,}\\/g

let credHits = 0
let pathHits = 0
for (const p of published) {
  if (!/\.(js|mjs|json|md|yml|yaml)$/i.test(p)) continue
  const text = readFileSync(p, 'utf8')
  const rel = relative(ROOT, p)

  for (const m of text.matchAll(CRED_RE)) {
    fail(`${rel}: 疑似明文凭据 → ${m[0].slice(0, 40)}…`)
    credHits++
  }
  for (const m of text.matchAll(PATH_RE)) {
    fail(`${rel}: 硬编码个人路径 → ${m[0]}`)
    pathHits++
  }
}
if (credHits === 0) ok('没有明文凭据')
if (pathHits === 0) ok('没有硬编码个人路径')

// ── 4. 版本与仓库信息 ──
console.log('\n[4/4] 元信息')

if (!pkg.repository?.url) fail('缺少 repository.url')
else if (!pkg.repository.url.includes('mzhz666')) fail('repository.url 指向的不是本仓库')
else ok('repository: ' + pkg.repository.url)

if (!pkg.author) fail('缺少 author')
else ok('author: ' + pkg.author)

const readme = readFileSync(join(ROOT, 'README.md'), 'utf8')
if (readme.includes('<your-name>')) fail('README 里还有未填的占位符 <your-name>')
else ok('README 无未填占位符')

// ── 结果 ──
console.log('')
if (failed > 0) {
  console.error(`发布前检查失败：${failed} 项`)
  console.error('修复后再发。')
  process.exit(1)
}
console.log(`发布前检查通过（${pkg.name}@${pkg.version}）`)
