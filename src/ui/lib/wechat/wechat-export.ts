/**
 * WeChat public account HTML export (ported from newbiling, adapted for biglazycat).
 *
 * Generates self-contained, fully inline-styled HTML using the markdown-nice
 * approach:
 *   1. Walk ProseMirror JSON → structural HTML (semantic tags + pm-* class
 *      hooks, almost no inline styles).
 *   2. Code blocks → lowlight syntax highlighting (hljs-* class spans).
 *   3. Scope the Official Account theme and publishing overrides to the body.
 *   4. juice.inlineContent() → fold every CSS rule into inline style attributes,
 *      converting ::before/::after decorations into real nodes.
 *   5. normalizeWechatHtmlFragment() → strip class/id, div→section, drop styles
 *      WeChat rejects, wrap text nodes in <span leaf>.
 *
 * The result pastes cleanly into the WeChat article editor. Unlike newbiling,
 * biglazycat's editor has no custom wechatDivider/wechatDate/resizableImage/
 * wechatStyleBlock nodes, so those branches are removed; the standard image and
 * horizontalRule nodes are kept. An optional resolveImage hook lets the caller
 * swap local (/localimg/...) image srcs for uploaded mmbiz URLs or data URLs.
 */

import juice from 'juice'
import { createLowlight } from 'lowlight'
import javascript from 'highlight.js/lib/languages/javascript'
import python from 'highlight.js/lib/languages/python'
import css from 'highlight.js/lib/languages/css'
import xml from 'highlight.js/lib/languages/xml'
import json from 'highlight.js/lib/languages/json'
import bash from 'highlight.js/lib/languages/bash'
import java from 'highlight.js/lib/languages/java'
import cpp from 'highlight.js/lib/languages/cpp'
import c from 'highlight.js/lib/languages/c'
import typescript from 'highlight.js/lib/languages/typescript'
import markdown from 'highlight.js/lib/languages/markdown'
import sql from 'highlight.js/lib/languages/sql'
import type { WeChatStyleOverrides } from '../editor-themes/overrides'
import { buildWeChatThemeCss, type WeChatSectionMark, type WeChatTheme } from './wechat-themes'
import { parseStory, STORY_LANGUAGE, type WeChatStory } from './wechat-story'
import { normalizeWechatHtmlFragment } from './wechat-html-compliance'
import { isMermaidLanguage, mermaidImageSrc } from '../mermaid-inline'
import type { MermaidPng } from '../mermaid-render'
import { COLLAPSIBLE_DEFAULT_SUMMARY, calloutStyle } from '../rich-blocks'
import { blockClasses } from '../editor-themes/block-classes'
import { columnWidthsForRows, columnWidthsToPercent } from '../table-columns'
import { escapeTocLabel, isTocMarker, tocHtml, type TocEntry } from '../toc'

type PMNode = Record<string, unknown>
type PMMark = Record<string, unknown>

// resolveImage maps an in-editor image src (e.g. /localimg/<id>) to the src that
// should appear in exported HTML. Identity for preview; the publish flow passes
// a resolver that returns an uploaded mmbiz URL or an inline data URL.
export type ImageResolver = (src: string) => string

// Register common languages for syntax highlighting.
const lowlightInstance = createLowlight()
lowlightInstance.register({ javascript, python, css, xml, json, bash, java, cpp, c, typescript, markdown, sql })
lowlightInstance.registerAlias({ javascript: ['js'], typescript: ['ts'], python: ['py'], xml: ['html'] })

// WeChat-safe font sizes (only these px values render reliably).
const WECHAT_SIZES = ['12px', '14px', '15px', '16px', '18px', '20px', '22px', '24px', '28px', '36px']

// WeChat-safe color palette; anything else falls back to #333333.
const WECHAT_COLORS = [
  '#000000', '#333333', '#555555', '#666666', '#999999',
  '#cc0000', '#0000cc', '#006600', '#880000', '#000088',
  '#1677ff', '#ff4d4f', '#52c41a', '#faad14', '#ff6600',
]

function mapFontSize(size: string): string {
  if (WECHAT_SIZES.includes(size)) return size
  const num = parseFloat(size)
  if (Number.isNaN(num)) return '16px'
  const safeNums = WECHAT_SIZES.map((s) => parseFloat(s))
  let closest = safeNums[0]
  let minDiff = Math.abs(num - closest)
  for (const s of safeNums) {
    const diff = Math.abs(num - s)
    if (diff < minDiff) {
      closest = s
      minDiff = diff
    }
  }
  return closest + 'px'
}

function mapColor(color: string): string {
  const lower = color.toLowerCase()
  if (WECHAT_COLORS.includes(lower)) return lower
  return '#333333'
}

// RenderContext threads document-wide options through the recursive renderer.
interface RenderContext {
  resolveImage?: ImageResolver
  /** 预先位图化的 mermaid 图表，按源码索引；渲染是同步的，只能先备好。 */
  mermaidPngs?: Map<string, MermaidPng>
  primaryHeadingLevel?: number
  tocEntries?: TocEntry[]
  /** 一级标题前的章节记号（`01` / `///`），由主题或发布面板决定。 */
  sectionMark?: WeChatSectionMark
  sectionAccent?: string
  sectionDivider?: string
  /** 章节序号累加器，按渲染顺序自增。 */
  sectionNumber?: { value: number }
}

const SECTION_MARK_GAP = 11
const DEFAULT_SECTION_DIVIDER = '#dcdfe3'

/**
 * 一级标题的章节记号。
 *
 * 公众号会丢掉 `::before`，也会过滤 `counter()`，所以记号必须在导出时就写成真实节点。
 * 用 flex 排一行：记号 / 1px 竖线 / 标题。竖线由标题那一格的 `border-left` 画出来 ——
 * 它自然跟着文字行高走，不用给一个写死的高度，多行标题也不会断掉。
 */
function sectionMarkHtml(mark: Exclude<WeChatSectionMark, 'none'>, index: number, accent: string): string {
  const badge = mark === 'number'
    ? String(index).padStart(2, '0')
    : '///'
  // `///` 的字重已经拉满，再加一层同色投影把笔画加粗一点 —— 参考文章里的斜线比系统
  // 字体的斜杠更厚。微信若丢掉 text-shadow，退化成普通斜杠，排版不会散。
  const badgeStyle = mark === 'number'
    ? `flex:none;margin-right:${SECTION_MARK_GAP}px;color:${accent};font-size:0.8em;font-weight:800;letter-spacing:0.5px;`
    : `flex:none;margin-right:${SECTION_MARK_GAP}px;color:${accent};font-size:0.95em;font-weight:800;text-shadow:0.5px 0 0 currentColor;`
  return `<span style="${badgeStyle}">${badge}</span>`
}

function firstBodyBlock(content: PMNode[]): number {
  return content.findIndex(node => node.type !== 'paragraph' || (Array.isArray(node.content) && node.content.length > 0))
}

function headingLevel(node: PMNode): number {
  return Number((node.attrs as PMNode | undefined)?.level) || 1
}

function normalizeTitle(text: string): string {
  return text.normalize('NFC').trim().replace(/\s+/gu, ' ')
}

export function leadingWeChatTitle(doc: PMNode): string {
  const content = (doc.content as PMNode[] | undefined) ?? []
  const first = content[firstBodyBlock(content)]
  return first?.type === 'heading' && headingLevel(first) === 1 ? normalizeTitle(extractText(first)) : ''
}

/** 文首一级标题：行首允许空行，`#` 后必须有空格，标题后可以带收尾的 `#`。 */
const LEADING_H1 = /^(?:[ \t]*\r?\n)*#[ \t]+(.+?)[ \t]*#*[ \t]*(?:\r?\n|$)/u

/**
 * 把「文首的 `# 标题`」从 Markdown 里摘出来。
 *
 * 公众号文章的标题由发布接口单独提交，正文里再出现一次就成了重复的大标题。作者习惯
 * 在文档第一行写一级标题，所以开面板时先认出来：标题填进发布设置，正文里删掉这一行。
 * 只认第一块内容，代码块或正文中间的一级标题一概不动。
 */
export function splitLeadingTitle(source: string): { title: string; body: string } | null {
  const match = LEADING_H1.exec(source)
  if (!match) return null
  const title = normalizeTitle(match[1])
  if (!title) return null
  return { title, body: source.slice(match[0].length).replace(/^(?:[ \t]*\r?\n)+/u, '') }
}

/** Generate inline-styled Official Account body HTML from ProseMirror JSON. */
export function exportWechatHtmlFromJson(
  doc: Record<string, unknown>,
  theme: Pick<WeChatTheme, 'css' | 'accent' | 'style' | 'sectionMark' | 'sectionDivider'>,
  styleOverrides?: WeChatStyleOverrides,
  ctx: RenderContext = {},
): string {
  const content = (doc.content as PMNode[] | undefined) ?? []
  if (firstBodyBlock(content) === -1) return ''
  // 发布面板的「章节记号」优先于主题默认值；两者都没有就不加记号。
  const sectionMark = styleOverrides?.sectionMark ?? theme.sectionMark ?? 'none'
  const body = generateStructuralHtml(content, {
    ...ctx,
    sectionMark,
    sectionAccent: styleOverrides?.accentColor || theme.accent || '#53647b',
    sectionDivider: theme.sectionDivider || DEFAULT_SECTION_DIVIDER,
    sectionNumber: { value: 0 },
  })
  if (!body) return ''

  // Each top-level block is wrapped in a <section> — WeChat treats these as
  // individually editable "cards", preserving block separation on paste.
  const structuralHtml = `<section id="nice-export">${body}</section>`

  const inlinedHtml = juice.inlineContent(structuralHtml, buildWeChatThemeCss(theme, styleOverrides), {
    inlinePseudoElements: true,
    preserveImportant: true,
    removeStyleTags: true,
  })

  return normalizeWechatHtmlFragment(inlinedHtml)
}

function weChatHeadingLevel(node: PMNode, primaryHeadingLevel: number): 1 | 2 {
  return headingLevel(node) <= primaryHeadingLevel ? 1 : 2
}

function generateStructuralHtml(content: PMNode[], ctx: RenderContext): string {
  const parts: string[] = []
  const shallowest = content.reduce((level, node) => node.type === 'heading' ? Math.min(level, headingLevel(node)) : level, Infinity)
  const primaryHeadingLevel = Number.isFinite(shallowest) ? shallowest : 1
  const scoped: RenderContext = { ...ctx, primaryHeadingLevel, tocEntries: tocEntriesFromDoc(content, primaryHeadingLevel) }

  for (const [index, node] of content.entries()) {
    const rendered = renderNode(node, scoped)
    if (!rendered) continue
    parts.push(`<section class="${getTopLevelBlockClasses(node, index, primaryHeadingLevel)}">${rendered}</section>`)
  }

  return parts.join('\n')
}

/** 目录按公众号正文的一级标题生成。 */
function tocEntriesFromDoc(content: PMNode[], primaryHeadingLevel: number): TocEntry[] {
  const entries: TocEntry[] = []
  for (const node of content) {
    if (node.type !== 'heading') continue
    if (weChatHeadingLevel(node, primaryHeadingLevel) !== 1) continue
    const text = extractText(node).trim()
    if (!text) continue
    entries.push({ label: escapeTocLabel(text) })
  }
  return entries
}

function getTopLevelBlockClasses(node: PMNode, index: number, primaryHeadingLevel: number): string {
  const type = node.type as string
  // 目录块不是可读段落：`pm-readable-block` 会让主题给正文的底边线、首行缩进套到目录上
  // （编辑器侧同样放走它，见 ThemeBlockClassesExtension）。
  if (type === 'paragraph' && isTocMarker(extractText(node))) return 'pm-block pm-toc-block'
  return blockClasses({
    type,
    level: type === 'heading' ? weChatHeadingLevel(node, primaryHeadingLevel) : undefined,
    hasText: type === 'paragraph' ? hasTextContent(node) : false,
    index,
    multiline: type === 'paragraph' ? hasLineBreak(node) : false,
  })
}

function blockStyleRules(attrs: PMNode | undefined): string[] {
  const rules: string[] = []
  const textAlign = attrs?.textAlign as string | undefined

  if (textAlign && textAlign !== 'left' && ['center', 'right', 'justify'].includes(textAlign)) {
    rules.push(`text-align:${textAlign}`)
  }
  // 刻意不导出 text-indent：微信移动端阅读不需要段首缩进，编辑器侧的段落缩进
  // （indent 属性）在公众号里一律丢弃；块首的全角空格缩进由 renderInlineHtml 剥掉。
  // 主题自己声明的 text-indent（如定制中文、学术文）走主题 CSS，不受这里影响。
  return rules
}

function renderBlockStyle(attrs: PMNode | undefined): string {
  const rules = blockStyleRules(attrs)
  return rules.length > 0 ? ` style="${rules.join(';')}"` : ''
}

function renderNode(node: PMNode, ctx: RenderContext): string {
  const type = node.type as string

  if (type === 'heading') {
    const level = weChatHeadingLevel(node, ctx.primaryHeadingLevel ?? 1)
    const inner = renderInlineHtml(node, ctx)
    const attrs = node.attrs as PMNode | undefined

    // 章节标题（公众号正文的一级标题）：`01 │ 标题`。序号按渲染顺序累加，正文里
    // 出现几节就编到几号；没有主题记号时走下面的普通分支。
    if (level === 1 && ctx.sectionMark && ctx.sectionMark !== 'none' && ctx.sectionNumber) {
      const index = (ctx.sectionNumber.value += 1)
      const rules = ['display:flex', 'align-items:center', ...blockStyleRules(attrs)]
      const divider = ctx.sectionDivider || DEFAULT_SECTION_DIVIDER
      return `<h1 style="${rules.join(';')}">${sectionMarkHtml(ctx.sectionMark, index, ctx.sectionAccent || '#53647b')}` +
        `<span style="flex:1;min-width:0;border-left:1px solid ${divider};padding-left:${SECTION_MARK_GAP}px;">${inner}</span></h1>`
    }

    const hTag = `h${level}`
    const styleAttr = renderBlockStyle(attrs)
    return `<${hTag}${styleAttr}>${inner}</${hTag}>`
  }

  if (type === 'paragraph') {
    // 目录占位符（正文里单独一行 `[TOC]`）：换成整块目录，DOM 与编辑器、源码预览共用
    // `lib/toc.ts` 那一份，主题的 `.pm-toc*` 规则三处同时命中。
    // 必须先认出来 —— 它也是一个段落，落到下面就成了一个字面量 `[TOC]`。
    if (isTocMarker(extractText(node))) return tocHtml(ctx.tocEntries ?? [])
    if (!hasTextContent(node)) return `<p>&nbsp;</p>`
    const styleAttr = renderBlockStyle(node.attrs as PMNode | undefined)
    return `<p${styleAttr}>${renderInlineHtml(node, ctx)}</p>`
  }

  if (type === 'blockquote') {
    return `<blockquote>${renderBlockChildren(node, ctx)}</blockquote>`
  }

  if (type === 'horizontalRule') {
    return `<hr/>`
  }

  if (type === 'image') {
    const rawSrc = ((node.attrs as PMNode)?.src as string) || ''
    const src = ctx.resolveImage ? ctx.resolveImage(rawSrc) : rawSrc
    const alt = ((node.attrs as PMNode)?.alt as string) || ''
    return `<section style="text-align:center;margin:1em 0;"><img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" style="max-width:100%;border-radius:4px;"/></section>`
  }

  if (type === 'bulletList') {
    return `<ul>${renderListItems(node, ctx)}</ul>`
  }

  if (type === 'orderedList') {
    return `<ol>${renderListItems(node, ctx)}</ol>`
  }

  if (type === 'codeBlock') {
    const language = ((node.attrs as PMNode)?.language as string) || undefined
    const code = extractText(node)
    if (language === STORY_LANGUAGE) {
      const story = parseStory(code)
      if (story) return renderStory(story, ctx)
    }
    // mermaid 走图片：公众号编辑器不认 SVG，也不会执行脚本。src 和普通图片一样
    // 交给 resolveImage（预览换 data URL，草稿由后端上传后改写）。没预扫到
    // （渲染失败）就退回代码块，源码总比空白好。
    if (isMermaidLanguage(language) && ctx.mermaidPngs?.has(code.trim())) {
      const raw = mermaidImageSrc(code)
      const src = ctx.resolveImage ? ctx.resolveImage(raw) : raw
      return `<section style="text-align:center;margin:1em 0;"><img src="${escapeHtml(src)}" alt="Mermaid 图表" style="max-width:100%;border-radius:4px;"/></section>`
    }
    const highlighted = highlightCode(code, language)
    // `data-language` 挂在 `<pre>` 上：主题的代码块标题栏靠 `attr(data-language)`
    // 显示语言名（`<code>` 上的 class 供 highlight.js 配色用，两边各司其职）。
    // 没写语言就落回 text，否则标题栏只剩三个圆点。
    const lang = escapeHtml(language || 'text')
    return `<pre data-language="${lang}"><code${language ? ` class="language-${lang}"` : ''}>${highlighted}</code></pre>`
  }

  if (type === 'table') {
    return renderTable(node, ctx)
  }

  if (type === 'mediaRow') {
    // Legacy mediaRow: flatten cell children as sibling blocks.
    return ((node.content as PMNode[] | undefined) || [])
      .flatMap((cell) => ((cell.content as PMNode[] | undefined) || []).map((child) => renderNode(child, ctx)))
      .filter(Boolean)
      .join('\n')
  }

  if (type === 'pageBreak') {
    // 公众号文章是一条不分页的长页面，分页符没有对应物。也不退化成分割线——那会让读者
    // 以为作者真的画了一条线。返回空串，generateStructuralHtml 会把它整块跳过。
    return ''
  }

  if (type === 'callout') {
    const style = calloutStyle((node.attrs as Record<string, unknown> | undefined)?.kind)
    return (
      `<section style="border-left:4px solid ${style.accent};background:${style.background};padding:12px 14px;margin:1em 0;border-radius:4px;">` +
      `<p style="color:${style.accent};font-weight:600;margin:0 0 6px;">${escapeHtml(style.label)}</p>` +
      `${renderBlockChildren(node, ctx)}</section>`
    )
  }

  if (type === 'collapsible') {
    // 公众号会过滤掉 details/summary，连正文一起吃掉，所以摊平成一个带标题的框：
    // 读者少了「点开」这一步，但内容一个字都不会丢。
    const children = (node.content as PMNode[] | undefined) || []
    const summary = children.find((child) => (child.type as string) === 'collapsibleSummary')
    const title = summary ? renderInlineHtml(summary, ctx) : ''
    const body = children
      .filter((child) => (child.type as string) !== 'collapsibleSummary')
      .map((child) => renderNode(child, ctx))
      .join('\n')
    return (
      `<section style="border:1px solid #d9d9e3;border-radius:6px;padding:12px 14px;margin:1em 0;">` +
      `<p style="font-weight:600;margin:0 0 6px;">${title || escapeHtml(COLLAPSIBLE_DEFAULT_SUMMARY)}</p>` +
      `${body}</section>`
    )
  }

  // Generic container: recurse into children so nothing is silently dropped.
  if (Array.isArray(node.content)) {
    return (node.content as PMNode[]).map((n) => renderNode(n, ctx)).join('\n')
  }

  return ''
}

function renderBlockChildren(node: PMNode, ctx: RenderContext): string {
  const content = node.content as PMNode[] | undefined
  if (!content) return ''
  return content.map((n) => renderNode(n, ctx)).join('\n')
}

function renderListItems(listNode: PMNode, ctx: RenderContext): string {
  const items = listNode.content as PMNode[] | undefined
  if (!items) return ''
  return items
    .map((item) => {
      const itemContent = item.content as PMNode[] | undefined
      if (!itemContent) return '<li></li>'
      // Unwrap the paragraph tiptap nests inside each item so markers align.
      const inner = itemContent
        .map((child) => (child.type === 'paragraph' ? renderInlineHtml(child, ctx) : renderNode(child, ctx)))
        .join('')
      return `<li>${inner}</li>`
    })
    .join('\n')
}

function renderTable(tableNode: PMNode, ctx: RenderContext): string {
  const rows = tableNode.content as PMNode[] | undefined
  if (!rows) return ''
  // 列宽按内容算，和编辑器里的 colwidth 同一口径（table-columns.ts）。这里显式给两处：
  // `<colgroup>` 是标准做法，首行单元格的 `width` 是保险 —— 公众号编辑器粘贴时常把
  // 表格布局重置成等宽，两者数值同源，不会互相打架。
  const widths = columnWidthsToPercent(
    columnWidthsForRows(
      rows.map((row) => ((row.content as PMNode[]) ?? []).map((cell) => extractText(cell))),
    ),
  )
  let html = `<table><colgroup>${widths.map((width) => `<col style="width:${width}%" />`).join('')}</colgroup>`
  for (const [rowIndex, row] of rows.entries()) {
    html += `<tr>`
    const cells = row.content as PMNode[] | undefined
    if (cells) {
      for (const [cellIndex, cell] of cells.entries()) {
        const isHeader = cell.type === 'tableHeader' || (cell.attrs as PMNode)?.header
        const tag = isHeader ? 'th' : 'td'
        const width = rowIndex === 0 ? ` style="width:${widths[cellIndex] ?? 0}%"` : ''
        html += `<${tag}${width}>${renderTableCellContent(cell, ctx)}</${tag}>`
      }
    }
    html += `</tr>`
  }
  html += `</table>`
  return html
}

function renderTableCellContent(cell: PMNode, ctx: RenderContext): string {
  const content = cell.content as PMNode[] | undefined
  if (!content) return '&nbsp;'
  const rendered = content
    .map((child) => (child.type === 'paragraph' ? renderInlineHtml(child, ctx) : renderNode(child, ctx)))
    .join('')
  return rendered || '&nbsp;'
}

/** Render a block node's inline children (text + marks + hardBreak) as HTML. */
function renderInlineHtml(node: PMNode, ctx: RenderContext): string {
  const parts: string[] = []
  const content = node.content as PMNode[] | undefined
  if (!content) return ''

  for (let index = 0; index < content.length; index++) {
    const child = content[index] as PMNode
    const type = child.type as string

    if (type === 'text' && child.text) {
      // 公众号正文不保留段首空白缩进，仅清理块首文本节点的空白（含全角空格）。
      // 后续节点中的空格仍属于正文，原样保留。
      const raw = index === 0 ? (child.text as string).replace(/^[\s　]+/u, '') : (child.text as string)
      let text = escapeHtml(raw)
      const marks = (child.marks as PMMark[] | undefined) || []

      let style = ''
      const textDecorations: string[] = []
      let hasCode = false
      for (const mark of marks) {
        const mt = mark.type as string
        if (mt === 'bold') style += 'font-weight:700;'
        if (mt === 'italic') style += 'font-style:italic;'
        if (mt === 'code') hasCode = true
        if (mt === 'underline') textDecorations.push('underline')
        if (mt === 'strike') textDecorations.push('line-through')
        if (mt === 'textStyle' && mark.attrs) {
          const attrs = mark.attrs as PMNode
          if (attrs.fontSize) style += `font-size:${mapFontSize(attrs.fontSize as string)};`
          if (attrs.color) style += `color:${mapColor(attrs.color as string)};`
        }
        if (mt === 'highlight') style += 'background:#fff3a3;padding:1px 3px;border-radius:2px;'
        if (mt === 'superscript') style += 'vertical-align:super;font-size:0.8em;'
        if (mt === 'subscript') style += 'vertical-align:sub;font-size:0.8em;'
      }
      if (textDecorations.length > 0) {
        style += `text-decoration:${textDecorations.join(' ')};`
      }

      const linkMark = marks.find((m) => m.type === 'link')
      if (linkMark?.attrs) {
        const href = (linkMark.attrs as PMNode).href as string
        text = `<a href="${escapeHtml(href)}">${text}</a>`
      }
      if (style) text = `<span style="${style}">${text}</span>`
      if (hasCode) text = `<code>${text}</code>`
      parts.push(text)
    }

    if (type === 'hardBreak') parts.push('<br/>')

    // Nested block inside inline context (e.g. paragraph inside blockquote).
    if (type === 'paragraph' || type === 'heading' || type === 'blockquote') {
      parts.push(renderNode(child, ctx))
    }
  }

  return parts.join('')
}

function hasTextContent(node: PMNode): boolean {
  return extractText(node).length > 0
}

/**
 * 块内是否有换行（与编辑器 ThemeBlockClassesExtension.nodeHasLineBreak 同口径）。
 *
 * 段内换行在文档里是**文本里的 `\n`**，显式 `<br>` 才是 `hardBreak` 节点，两者都算
 * 「分行排列的块」，供主题识别非散文段落（首行缩进要躲开它们）。
 */
function hasLineBreak(node: PMNode): boolean {
  if (extractText(node).includes('\n')) return true
  const content = node.content as PMNode[] | undefined
  if (!content) return false
  return content.some((child) => child.type === 'hardBreak' || hasLineBreak(child))
}

function extractText(node: PMNode): string {
  if (node.type === 'text' && node.text) return node.text as string
  const content = node.content as PMNode[] | undefined
  if (content) return content.map(extractText).join('')
  return ''
}

/**
 * Highlight code via lowlight (highlight.js grammars). Returns HTML with hljs-*
 * class spans; theme CSS colors them, juice then inlines. Newlines become <br/>
 * and spaces become &nbsp; (only in text, not tags) because WeChat drops the
 * white-space:pre layout on paste.
 */
function highlightCode(code: string, language?: string): string {
  const plain = () => escapeHtml(code).replace(/\n/g, '<br/>').replace(/ /g, '&nbsp;')
  if (!language) return plain()
  try {
    if (!lowlightInstance.registered(language)) return plain()
    const tree = lowlightInstance.highlight(language, code)
    return hastToHtml(tree)
      .replace(/\n/g, '<br/>')
      .replace(/>([^<]*)</g, (_m, textContent: string) => `>${textContent.replace(/ /g, '&nbsp;')}<`)
  } catch {
    return plain()
  }
}

/** Convert a HAST tree (from lowlight) to an HTML string. */
function hastToHtml(tree: {
  type?: string
  value?: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: unknown[]
}): string {
  if (tree.type === 'text') return escapeHtml(tree.value || '')
  if (tree.type === 'element') {
    const tag = tree.tagName || 'span'
    const props = tree.properties || {}
    let attrs = ''
    if (props.className) {
      const classes = Array.isArray(props.className) ? props.className.join(' ') : String(props.className)
      attrs += ` class="${classes}"`
    }
    const children = (tree.children || []).map((c) => hastToHtml(c as Parameters<typeof hastToHtml>[0])).join('')
    return `<${tag}${attrs}>${children}</${tag}>`
  }
  if (tree.children) {
    return tree.children.map((c) => hastToHtml(c as Parameters<typeof hastToHtml>[0])).join('')
  }
  return ''
}

function renderStory(story: WeChatStory, ctx: RenderContext): string {
  const sideBySide = story.layout.endsWith('left')
  const columnStyle = sideBySide ? 'width:48%;min-width:0;' : ''
  const paragraphs = story.text.trim().split(/\n\s*\n/).map(paragraph =>
    `<p>${escapeHtml(paragraph).replace(/\r?\n/g, '<br>')}</p>`).join('')
  const src = ctx.resolveImage?.(story.src) ?? story.src
  const text = `<section style="${columnStyle}overflow-wrap:break-word;">${paragraphs}</section>`
  const image = `<section style="${columnStyle}text-align:center;"><img src="${escapeHtml(src)}" alt="${escapeHtml(story.alt)}" style="display:block;width:100%;height:auto;"/></section>`
  const placement = sideBySide ? 'display:flex;align-items:center;justify-content:space-between;' : ''
  return `<section style="margin:1em 0;${placement}">${story.layout.startsWith('image') ? image + text : text + image}</section>`
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}
