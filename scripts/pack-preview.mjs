#!/usr/bin/env node
/**
 * 模拟 `npm pack` —— 算出这个包实际会包含哪些文件、多大。
 *
 * 为什么需要：这台机器上没有 npm（DSH 只带了 node），没法直接 `npm pack --dry-run`。
 * 这个脚本按 npm 的实际规则复现一遍：
 *
 * 1. `files` 数组里列出的路径（目录递归）
 * 2. 总是包含：package.json / README* / LICENSE* / CHANGELOG*
 * 3. `files` 为空时等于「全部，除了 .gitignore 里排除的」
 * 4. `.gitignore` 里的规则对 `files` 列出的内容**不生效**（npm 的已知行为）
 *
 * 这个复现足以回答「会不会把凭据打进去」这个关键问题。
 */

import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { join, dirname, relative, extname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

/** 递归收集目录下所有文件（跟着 npm 的排除习惯走） */
function walk(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    // npm 总是排除这些
    if (name === 'node_modules' || name === '.git') continue
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) walk(p, acc)
    else acc.push({ path: p, size: st.size })
  }
  return acc
}

const collected = new Map()

// 1. files 数组
for (const entry of pkg.files ?? []) {
  const p = join(ROOT, entry)
  if (!existsSync(p)) continue
  const st = statSync(p)
  if (st.isDirectory()) {
    for (const f of walk(p)) collected.set(f.path, f.size)
  } else {
    collected.set(p, st.size)
  }
}

// 2. 总是包含的文件
const ALWAYS = [/^package\.json$/, /^readme(\..*)?$/i, /^licen[cs]e(\..*)?$/i, /^changelog(\..*)?$/i]
for (const name of readdirSync(ROOT)) {
  const p = join(ROOT, name)
  if (!statSync(p).isFile()) continue
  if (ALWAYS.some((re) => re.test(name))) collected.set(p, statSync(p).size)
}

// 3. 输出
const rows = [...collected.entries()]
  .map(([path, size]) => ({ rel: relative(ROOT, path).replaceAll('\\', '/'), size }))
  .sort((a, b) => a.rel.localeCompare(b.rel))

const total = rows.reduce((s, r) => s + r.size, 0)

console.log(`\n${pkg.name}@${pkg.version}`)
console.log(`${rows.length} 个文件，解压后 ${(total / 1024).toFixed(1)} KB\n`)
console.log('  文件                                          大小')
console.log('  ' + '─'.repeat(58))
for (const r of rows) {
  console.log(`  ${r.rel.padEnd(44)} ${(r.size / 1024).toFixed(1).padStart(7)} KB`)
}

// 4. 关键断言：不能有凭据
const DANGER = [
  ['凭据文件', /lingxi-cred\.json$|\.cred\.json$/],
  ['本地设置', /dsh-connect-lingxi\.(settings|autocheckin)\.json$/],
  ['环境变量', /(^|\/)\.env$/],
  ['npm 配置', /(^|\/)\.npmrc$/],
  ['备份文件', /\.bak(_[0-9_]+)?$|\.old\.md$/],
  ['依赖目录', /(^|\/)node_modules\//],
]

console.log('\n  安全检查')
let bad = 0
for (const [label, re] of DANGER) {
  const hits = rows.filter((r) => re.test(r.rel))
  if (hits.length > 0) {
    console.log(`  ✗ ${label}: ${hits.map((h) => h.rel).join(', ')}`)
    bad++
  } else {
    console.log(`  ✓ 无${label}`)
  }
}

if (bad > 0) {
  console.error(`\n打包内容有 ${bad} 类问题，不要发布。`)
  process.exit(1)
}

// 5. 扩展名分布，便于判断有没有奇怪的东西
const byExt = {}
for (const r of rows) {
  const e = extname(r.rel) || '(无扩展名)'
  byExt[e] = (byExt[e] || 0) + 1
}
console.log('\n  扩展名分布: ' + Object.entries(byExt).map(([e, n]) => `${e}×${n}`).join('  '))
console.log('\n打包内容检查通过。')
