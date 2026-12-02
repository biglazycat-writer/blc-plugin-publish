// 纯函数：把「选中一段文字 + 按某个排版按钮」换算成一次文本替换。
// 每个函数都返回新文本、要替换的区间、以及替换后应该落在哪，UI 层只管照着改 textarea。
export type MarkdownEdit = {
  text: string
  /** 被替换的区间（在原文里的位置） */
  replaceStart: number
  replaceEnd: number
  /** 替换后的选区（在新文本里的位置） */
  start: number
  end: number
}

const HEADING_RE = /^(#{1,6})[ \t]+/
const LIST_RE = /^[-*+][ \t]+/
const ORDERED_RE = /^\d+[.)][ \t]+/

function splice(
  text: string, from: number, to: number, replacement: string, start: number, end: number,
): MarkdownEdit {
  return {
    text: text.slice(0, from) + replacement + text.slice(to),
    replaceStart: from,
    replaceEnd: to,
    start,
    end,
  }
}

// 选区覆盖的整行范围。选区正好停在行首时不要把下一行也带上。
function linesOf(text: string, start: number, end: number) {
  const from = text.lastIndexOf('\n', start - 1) + 1
  const stop = end > start && text[end - 1] === '\n' ? end - 1 : end
  const next = text.indexOf('\n', stop)
  const to = next === -1 ? text.length : next
  return { from, to, lines: text.slice(from, to).split('\n') }
}

function afterLines(
  text: string, from: number, to: number, start: number, end: number, lines: string[], next: string[],
) {
  const body = next.join('\n')
  // 光标在行内：按同一行的长度差平移；选中多行：整块选中，方便继续操作。
  if (start === end) {
    const caret = start + next[0].length - lines[0].length
    return splice(text, from, to, body, caret, caret)
  }
  return splice(text, from, to, body, from, from + body.length)
}

/** 用标记包住选区；已经包着就拆掉。空选区插入占位文字并选中它。 */
export function wrapSelection(
  text: string, start: number, end: number, marker: string, placeholder: string,
): MarkdownEdit {
  const selected = text.slice(start, end)
  const before = text.slice(0, start)
  const after = text.slice(end)
  if (before.endsWith(marker) && after.startsWith(marker)) {
    const from = start - marker.length
    const to = end + marker.length
    return splice(text, from, to, selected, from, from + selected.length)
  }
  const body = selected || placeholder
  return splice(
    text, start, end, marker + body + marker,
    start + marker.length, start + marker.length + body.length,
  )
}

/** `#` 标题：已经是同一级就去掉，否则换成该级。 */
export function toggleHeading(text: string, start: number, end: number, level = 2): MarkdownEdit {
  const { from, to, lines } = linesOf(text, start, end)
  const marker = '#'.repeat(level)
  const filled = lines.filter(line => line.trim())
  const sameLevel = filled.length > 0 && filled.every(line => line.startsWith(marker + ' '))
  const next = lines.map(line => {
    if (!line.trim()) return line
    const bare = line.replace(HEADING_RE, '')
    return sameLevel ? bare : marker + ' ' + bare
  })
  return afterLines(text, from, to, start, end, lines, next)
}

/** 无序 / 有序列表：统一加前缀，已经是同类列表就整体去掉。 */
export function toggleList(text: string, start: number, end: number, ordered: boolean): MarkdownEdit {
  const { from, to, lines } = linesOf(text, start, end)
  const filled = lines.filter(line => line.trim())
  const isItem = (line: string) => (ordered ? ORDERED_RE : LIST_RE).test(line)
  const allItems = filled.length > 0 && filled.every(isItem)
  let index = 0
  const next = lines.map(line => {
    if (!line.trim()) return line
    const bare = line.replace(/^(?:[-*+]|\d+[.)])[ \t]+/, '')
    if (allItems) return bare
    index += 1
    return (ordered ? `${index}. ` : '- ') + bare
  })
  return afterLines(text, from, to, start, end, lines, next)
}

/** 单行用行内代码，多行用围栏代码块。 */
export function toggleCode(text: string, start: number, end: number): MarkdownEdit {
  const selected = text.slice(start, end)
  if (!selected.includes('\n')) return wrapSelection(text, start, end, '`', '代码')
  const body = '```\n' + selected + '\n```'
  return splice(text, start, end, body, start + 4, start + 4 + selected.length)
}

/** 插入链接，光标停在 url 上，直接粘贴即可。 */
export function insertLink(text: string, start: number, end: number, label: string): MarkdownEdit {
  const selected = text.slice(start, end) || label
  const urlAt = start + selected.length + 3
  return splice(text, start, end, `[${selected}](url)`, urlAt, urlAt + 3)
}

/**
 * 把换算结果写回 textarea。
 * 优先走 execCommand，浏览器的撤销栈才认这次修改；不支持时退回「写值 + 派发 input」，
 * 让受控组件的 onChange 照常触发（必须用原型 setter 绕开 React 的 value tracker）。
 */
export function applyMarkdownEdit(target: HTMLTextAreaElement | null, edit: MarkdownEdit): void {
  if (!target) return
  target.focus()
  target.setSelectionRange(edit.replaceStart, edit.replaceEnd)
  const inserted = edit.text.slice(edit.replaceStart, edit.replaceEnd)
  let applied = false
  if (typeof document.execCommand === 'function') {
    try { applied = document.execCommand(inserted ? 'insertText' : 'delete', false, inserted) } catch { applied = false }
  }
  if (!applied || target.value !== edit.text) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
    setter?.call(target, edit.text)
    target.dispatchEvent(new Event('input', { bubbles: true }))
  }
  target.setSelectionRange(edit.start, edit.end)
}

/** 撤销 / 重做交给浏览器原生撤销栈。 */
export function runHistory(target: HTMLTextAreaElement | null, command: 'undo' | 'redo'): boolean {
  if (!target || typeof document.execCommand !== 'function') return false
  target.focus()
  try { return document.execCommand(command) } catch { return false }
}
