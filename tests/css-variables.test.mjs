import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

// CSS 变量拼错不会报错，只会让整条声明失效 —— 比如把 --bg-surface 写成
// --bg-primary，下拉面板的 background 就变成透明，底下的内容直接透上来。
// 这个用例把「用了但谁都没定义、又没有兜底值」的变量挡在提交前。
const uiRoot = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'ui')

const cssFiles = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name)
  if (statSync(path).isDirectory()) return cssFiles(path)
  return path.endsWith('.css') ? [path] : []
})

// 由 JS 在运行时写到容器 style 上的变量，CSS 里本来就没有声明。
const RUNTIME = /^--(editor|theme)-/
const files = cssFiles(uiRoot)
const sources = files.map((file) => ({ file, css: readFileSync(file, 'utf8') }))

const declared = new Set()
for (const { css } of sources) {
  for (const [, name] of css.matchAll(/(--[A-Za-z0-9_-]+)\s*:/g)) declared.add(name)
}

test('finds the stylesheets to scan', () => {
  assert.ok(files.length > 0)
})

test('declares every CSS variable it references, or supplies a fallback', () => {
  const missing = []
  for (const { file, css } of sources) {
    for (const [, name, fallback] of css.matchAll(/var\(\s*(--[A-Za-z0-9_-]+)\s*(,?)/g)) {
      if (fallback || declared.has(name) || RUNTIME.test(name)) continue
      missing.push(`${relative(uiRoot, file)} → ${name}`)
    }
  }
  assert.deepEqual([...new Set(missing)], [])
})
