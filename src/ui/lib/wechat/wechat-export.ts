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
import type { ChapterIcon, ChapterIconSettings } from '../../../chapter-icon-types'
import { chapterIconOrder, chapterIconSettings, chapterIconSource } from './chapter-icons'
import { bodyMaterialLayout, type MaterialInsertion } from './body-materials'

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
  /** 一级标题的章节记号与装饰样式，由主题或发布面板决定。 */
  sectionMark?: WeChatSectionMark
  sectionAccent?: string
  sectionDivider?: string
  /** 上标 / 下标的文字颜色，默认取强调色（见 `wechat-themes.ts` 的 `supSubColor`）。 */
  supSubColor?: string
  /** 章节序号累加器，按渲染顺序自增。 */
  sectionNumber?: { value: number }
  chapterIcons?: readonly ChapterIcon[]
  chapterIcon?: ChapterIconSettings
  orderedChapterIcons?: readonly ChapterIcon[]
  /** 插在正文里的素材库图片，已经对位到具体的正文块；不进文稿，见 body-materials.ts。 */
  bodyMaterials?: readonly MaterialInsertion[]
}

const SECTION_MARK_GAP = 11
const DEFAULT_SECTION_DIVIDER = '#dcdfe3'

/** 色块标题里文字的大小：各主题的一级标题都是正文的 1.375 倍，按这个比例算出来约为正文的 0.8 倍。 */
const SECTION_BADGE_FONT_SCALE = 0.6

/** 自动编号的记号：标题里原有的编号会被去掉，换成按章节顺序累加的序号。 */
const isAutoNumbered = (mark: WeChatSectionMark | undefined) => mark === 'number' || mark === 'number-stacked' || mark === 'badge'

/**
 * 一级标题的章节记号。
 *
 * 公众号会丢掉 `::before`，也会过滤 `counter()`，所以记号必须在导出时就写成真实节点。
 * 用 flex 排一行：记号 / 1px 竖线 / 标题。竖线由标题那一格的 `border-left` 画出来 ——
 * 它自然跟着文字行高走，不用给一个写死的高度，多行标题也不会断掉。
 */
function sectionMarkHtml(mark: 'number' | 'slash', index: number, accent: string): string {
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

const HEADING_NUMBER = '(?:[0-9０-９]+|[〇零一二三四五六七八九十百千两]+)'
const HEADING_NUMBER_PREFIX = new RegExp(
  `^\\s*(?:${HEADING_NUMBER}(?:[、)）]|[.．](?![0-9０-９]))|\\(${HEADING_NUMBER}\\)|（${HEADING_NUMBER}）)\\s*`,
  'u',
)

/** 自动编号时只清理标题前缀，跨文本节点保留行内格式，不修改原文。 */
function stripHeadingNumber(node: PMNode): PMNode {
  const content = (node.content as PMNode[] | undefined) ?? []
  let leadingText = ''
  for (const child of content) {
    if (child.type !== 'text') break
    leadingText += (child.text as string | undefined) ?? ''
  }
  const prefix = HEADING_NUMBER_PREFIX.exec(leadingText)?.[0]
  if (!prefix || !leadingText.slice(prefix.length).trim()) return node

  let remaining = prefix.length
  const trimmed = content.flatMap(child => {
    if (!remaining) return [child]
    const text = (child.text as string | undefined) ?? ''
    const removed = Math.min(remaining, text.length)
    remaining -= removed
    return removed === text.length ? [] : [{ ...child, text: text.slice(removed) }]
  })
  return { ...node, content: trimmed }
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

/** 标题里成对出现的 Markdown 行内标记：粗体、粗斜体、下划线强调、删除线、行内代码。 */
const TITLE_INLINE_MARKS = /\*\*\*|\*\*|___|__|~~|`/gu
/** 单个 `*` / `_` 只有贴在两端时才当标记（`snake_case`、`2*3` 这类词不动）。 */
const TITLE_EDGE_MARKS = /^[\s*_]+|[\s*_]+$/gu
/** 标题若来自一整行原文，行首的 `#` 也要去掉。 */
const TITLE_HEADING_MARKS = /^\s*#{1,6}\s*/u

/**
 * 发布标题是公众号的纯文本字段，Markdown 标记必须清掉。
 *
 * 文章第一块内容常常就是加粗的标题（`# **下午三点的那杯咖啡…**`），作者也可能把整行
 * 写成粗体。以前把捕获到的文字原样填进标题，读者在手机里看到的就是一对星号。
 */
export function cleanTitleText(text: string): string {
  return normalizeTitle(text.replace(TITLE_HEADING_MARKS, '').replace(TITLE_INLINE_MARKS, '').replace(TITLE_EDGE_MARKS, ''))
}

export function leadingWeChatTitle(doc: PMNode): string {
  const content = (doc.content as PMNode[] | undefined) ?? []
  const first = content[firstBodyBlock(content)]
  return first?.type === 'heading' && headingLevel(first) === 1 ? cleanTitleText(extractText(first)) : ''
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
  const title = cleanTitleText(match[1])
  if (!title) return null
  return { title, body: source.slice(match[0].length).replace(/^(?:[ \t]*\r?\n)+/u, '') }
}

/** Generate inline-styled Official Account body HTML from ProseMirror JSON. */
export function exportWechatHtmlFromJson(
  doc: Record<string, unknown>,
  theme: Pick<WeChatTheme, 'css' | 'accent' | 'style' | 'sectionMark' | 'sectionDivider' | 'supSubColor'>,
  styleOverrides?: WeChatStyleOverrides,
  ctx: RenderContext = {},
): string {
  const content = (doc.content as PMNode[] | undefined) ?? []
  if (firstBodyBlock(content) === -1) return ''
  // 发布面板的「章节记号」优先于主题默认值；两者都没有就不加记号。
  const sectionMark = styleOverrides?.sectionMark ?? theme.sectionMark ?? 'none'
  const accent = styleOverrides?.accentColor || theme.accent || '#53647b'
  const body = generateStructuralHtml(content, {
    ...ctx,
    sectionMark,
    sectionAccent: accent,
    // 上标 / 下标要有自己的颜色：正文里一个 `H^2^O` 的 2、`a~n~` 的 n 如果和正文同色，
    // 读者只会当成排版抖动。默认跟强调色走（和标题、链接同一个色系），黑白留白这类
    // 强调色与正文几乎同色的主题，由主题自己的 `supSubColor` 顶掉。作者在编辑器里
    // 手动给上标设过颜色时，那段文字外面还套着一层 `span style="color:…"`，以作者的为准。
    supSubColor: styleOverrides?.accentColor || theme.supSubColor || accent,
    sectionDivider: theme.sectionDivider || DEFAULT_SECTION_DIVIDER,
    sectionNumber: { value: 0 },
    chapterIcon: styleOverrides?.chapterIcon,
    orderedChapterIcons: chapterIconOrder(ctx.chapterIcons ?? [], styleOverrides?.chapterIcon),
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

function iconHeadingHtml(inner: string, ctx: RenderContext): string {
  const settings = chapterIconSettings(ctx.chapterIcon)
  const icons = ctx.chapterIcons ?? []
  const index = ctx.sectionNumber ? ctx.sectionNumber.value++ : 0
  const fixed = icons.find(icon => icon.id === settings.iconId) ?? icons[0]
  const ordered = ctx.orderedChapterIcons ?? icons
  const icon = settings.mode === 'fixed' ? fixed : ordered[index % ordered.length]
  const accent = ctx.sectionAccent || '#53647b'
  // 下划线挂在文字块上；左右并排时这块还要靠 vertical-align 跟图标对齐，所以额外样式
  // 由调用方注入，别在这里写死 display。
  const title = (extra = '') =>
    `<span style="display:inline-block;max-width:100%;${extra}${settings.underline ? `padding-bottom:8px;border-bottom:2px solid ${accent};` : ''}">${inner}</span>`
  if (!icon) return `<h1 style="text-align:center;">${title()}</h1>`
  const source = ctx.resolveImage ? ctx.resolveImage(chapterIconSource(icon, settings.opacity)) : icon.dataUrl
  const image = (extra = '') => `<img src="${escapeHtml(source)}" alt="" width="${settings.size}" height="${settings.size}" style="display:block;width:${settings.size}px;height:${settings.size}px;max-width:100%;flex:none;${extra}"/>`
  if (settings.position === 'left' || settings.position === 'right') {
    // 这里刻意不用 `display:flex`：公众号的草稿编辑器会按自己的样式表重排标题，
    // flex 一丢，图标就掉到单独一行、文字跟着左对齐，看着就是「图标和标题都没居中」。
    // 改成纯行内布局 —— 图标和文字都是 inline-block，靠 vertical-align:middle 对齐，
    // 整行由 h1 的 text-align:center 居中；浏览器和公众号里表现一致。
    const inlineImage = (extra = '') =>
      `<img src="${escapeHtml(source)}" alt="" width="${settings.size}" height="${settings.size}" style="display:inline-block;vertical-align:middle;width:${settings.size}px;height:${settings.size}px;max-width:100%;${extra}"/>`
    const text = title('vertical-align:middle;')
    const left = settings.position === 'left'
    return `<h1 style="text-align:center;">${left ? inlineImage(`margin-right:${settings.gap}px;`) + text : text + inlineImage(`margin-left:${settings.gap}px;`)}</h1>`
  }
  // Real PNG + negative margin works without absolute positioning or CSS backgrounds.
  const overlap = Math.max(0, Math.round(settings.size * 0.55) - settings.gap)
  return `<h1 style="text-align:center;">${image('margin:0 auto;')}<span style="display:block;position:relative;margin-top:-${overlap}px;">${title()}</span></h1>`
}

/**
 * 正文素材块（素材库图片）：和文稿里的图片块同一个外壳，主题的 `.pm-image-block` 规则同时命中。
 * 素材不在文稿里，位置由发布面板按段落文字对位后传进来（见 body-materials.ts）。
 */
function materialSection(material: MaterialInsertion, ctx: RenderContext): string {
  // 素材地址已经是微信图床上的最终地址，不经过 resolveImage：那张解析表是给本地图片换 data URL 用的。
  const image = renderNode({ type: 'image', attrs: { src: material.url, alt: material.name } }, { ...ctx, resolveImage: undefined })
  return `<section class="pm-block pm-image-block">${image}</section>`
}

function generateStructuralHtml(content: PMNode[], ctx: RenderContext): string {
  const parts: string[] = []
  const shallowest = content.reduce((level, node) => node.type === 'heading' ? Math.min(level, headingLevel(node)) : level, Infinity)
  const primaryHeadingLevel = Number.isFinite(shallowest) ? shallowest : 1
  const scoped: RenderContext = { ...ctx, primaryHeadingLevel, tocEntries: tocEntriesFromDoc(content, primaryHeadingLevel, ctx.sectionMark) }
  // 素材块按排列插在正文块之间；pending 取出排在下一个正文块前面的素材。
  const layout = bodyMaterialLayout(content.length, ctx.bodyMaterials ?? [])
  let cursor = 0
  const pending = (): string => {
    let html = ''
    for (let entry = layout[cursor]; entry?.kind === 'material'; entry = layout[++cursor]) html += materialSection(entry.material, scoped)
    return html
  }

  for (const [index, node] of content.entries()) {
    const before = pending()
    const rendered = renderNode(node, scoped)
    cursor++
    if (before) parts.push(before)
    if (rendered) parts.push(`<section class="${getTopLevelBlockClasses(node, index, primaryHeadingLevel)}">${rendered}</section>`)
  }
  const tail = pending()
  if (tail) parts.push(tail)

  return parts.join('\n')
}

/** 目录按公众号正文的一级标题生成。 */
function tocEntriesFromDoc(content: PMNode[], primaryHeadingLevel: number, sectionMark?: WeChatSectionMark): TocEntry[] {
  const entries: TocEntry[] = []
  for (const node of content) {
    if (node.type !== 'heading') continue
    if (weChatHeadingLevel(node, primaryHeadingLevel) !== 1) continue
    const text = extractText(isAutoNumbered(sectionMark) ? stripHeadingNumber(node) : node).trim()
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
    const inlineNode = level === 1 && isAutoNumbered(ctx.sectionMark) ? stripHeadingNumber(node) : node
    const inner = renderInlineHtml(inlineNode, ctx)
    const attrs = node.attrs as PMNode | undefined

    if (level === 1 && ctx.sectionMark === 'icon') return iconHeadingHtml(inner, ctx)

    if (level === 1 && ctx.sectionMark === 'bar') {
      const accent = ctx.sectionAccent || '#53647b'
      return `<h1 style="text-align:left;border-left:4px solid ${accent};padding-left:12px;">${inner}</h1>`
    }

    if (level === 1 && ctx.sectionMark === 'center-underline') {
      const accent = ctx.sectionAccent || '#53647b'
      return `<h1 style="text-align:center;"><span style="display:inline-block;max-width:100%;padding-bottom:8px;border-bottom:2px solid ${accent};">${inner}</span></h1>`
    }

    // 「堆叠序号」：粗横线在上、大号斜体序号、标题在下，整块靠右（黑白留白）。
    // 序号和横线都必须写成真实节点：微信会过滤 counter() 和伪元素，换回其他记号
    // 时也不会留下一条孤儿横线。横线直接挂在序号块的 border-top 上，避免留一个
    // 空 span —— 微信的编辑器会把空元素清掉，那样横线就没了。
    if (level === 1 && ctx.sectionMark === 'number-stacked' && ctx.sectionNumber) {
      const index = (ctx.sectionNumber.value += 1)
      const accent = ctx.sectionAccent || '#53647b'
      return `<h1${renderBlockStyle(attrs)}>` +
        `<span style="display:block;width:38%;margin-left:auto;padding-top:14px;border-top:4px solid ${accent};` +
        `color:${accent};font-size:2.6em;font-style:italic;font-weight:800;line-height:1;letter-spacing:-0.02em;">${String(index).padStart(2, '0')}</span>` +
        `<span style="display:block;margin-top:10px;">${inner}</span></h1>`
    }

    // 「色块标题」：序号、间隔点、标题同在一块强调色的圆角色块里，像一枚按钮。
    // 只用行内块、底色和圆角 —— 公众号会丢 flex，这些都留得住。间隔是点自己的内边距，
    // 标题换行时第二行不会被它顶出一个缩进。字色由主题样式按强调色的亮度给（见
    // buildWeChatThemeCss 里的 .wx-section-badge），色块里的加粗、链接也跟着走。
    if (level === 1 && ctx.sectionMark === 'badge' && ctx.sectionNumber) {
      const index = (ctx.sectionNumber.value += 1)
      return `<h1${renderBlockStyle(attrs)}>` +
        `<span class="wx-section-badge" style="display:inline-block;padding:5px 12px;border-radius:6px;background-color:${ctx.sectionAccent || '#53647b'};font-size:${SECTION_BADGE_FONT_SCALE}em;">` +
        `${String(index).padStart(2, '0')}<span style="padding:0 0.45em;">·</span>${inner}</span></h1>`
    }

    // 章节标题（公众号正文的一级标题）：`01 │ 标题`。序号按渲染顺序累加，正文里
    // 出现几节就编到几号；没有主题记号时走下面的普通分支。
    if (level === 1 && (ctx.sectionMark === 'number' || ctx.sectionMark === 'slash') && ctx.sectionNumber) {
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
    // 绝不能带换行/缩进：浏览器会忽略 <ol> 里的空白文本节点，公众号的编辑器不会 ——
    // 它把每个子节点都当成一项，于是 4 条列表变成 7 个序号（2、4、6 是空行）。
    .join('')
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
  // 上标 / 下标的颜色：整个行内片段共用一个值，循环外算一次。
  const supSubColor = ctx.supSubColor || '#53647b'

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
      let bold = false
      let italic = false
      let superscript = false
      let subscript = false
      for (const mark of marks) {
        const mt = mark.type as string
        if (mt === 'bold') bold = true
        if (mt === 'italic') italic = true
        if (mt === 'code') hasCode = true
        if (mt === 'underline') textDecorations.push('underline')
        if (mt === 'strike') textDecorations.push('line-through')
        if (mt === 'textStyle' && mark.attrs) {
          const attrs = mark.attrs as PMNode
          if (attrs.fontSize) style += `font-size:${mapFontSize(attrs.fontSize as string)};`
          if (attrs.color) style += `color:${mapColor(attrs.color as string)};`
        }
        if (mt === 'highlight') style += 'background:#fff3a3;padding:1px 3px;border-radius:2px;'
        if (mt === 'superscript') superscript = true
        if (mt === 'subscript') subscript = true
      }

      const linkMark = marks.find((m) => m.type === 'link')
      if (linkMark?.attrs) {
        const href = (linkMark.attrs as PMNode).href as string
        text = `<a href="${escapeHtml(href)}">${text}</a>`
      }
      if (style) text = `<span style="${style}">${text}</span>`
      // 加粗、斜体、下划线、删除线一律落在语义标签上，不靠 `<span style>`：
      // 公众号的编辑器会把贴进去的 HTML 先收进它自己的格式模型再重画，只认
      // strong / em / u / s 这类标签，`<span style="font-weight:700">` 会被抹平 ——
      // 表现就是「预览里有粗体，公众号里没有」。语义标签两边都成立，预览和公众号一致。
      if (textDecorations.includes('underline')) text = `<u style="text-decoration:underline;">${text}</u>`
      if (textDecorations.includes('line-through')) text = `<s style="text-decoration:line-through;">${text}</s>`
      if (italic) text = `<em style="font-style:italic;">${text}</em>`
      if (bold) text = `<strong style="font-weight:700;">${text}</strong>`
      // 上标/下标同样走标签：`<span style="vertical-align:super">` 在公众号里会被抹成
      // 普通行内文字（字号也不缩），看起来就是「上标没生效」。`<sup>` / `<sub>` 是标准
      // 行内标签，公众号和浏览器都认，`vertical-align` + 缩字号只是双保险。
      // `line-height:0` 防止抬起来的字把整段行距撑开 —— 公众号正文行距 1.9，
      // 一个上标能把那一行顶出明显的空隙。
      // 颜色写在标签上：上标 / 下标是「标记」而不是正文，默认用强调色，和正文分开。
      // 作者手动设过颜色时，里面的 `span style="color:…"` 更靠内，仍然以作者的为准。
      if (superscript) text = `<sup style="vertical-align:super;font-size:0.75em;line-height:0;color:${supSubColor};">${text}</sup>`
      if (subscript) text = `<sub style="vertical-align:sub;font-size:0.75em;line-height:0;color:${supSubColor};">${text}</sub>`
      if (hasCode) text = `<code>${text}</code>`
      parts.push(text)
    }

    if (type === 'hardBreak') parts.push('<br/>')

    // 行内图标（编辑器里是内联 SVG 的 data URL）：公众号不接受 SVG，也不接受
    // data: 图片，硬塞进去只会变成一个破图。退化成它的符号本身（Markdown 导出
    // 用的也是同一个 symbol），至少位置、颜色和「这里有个图标」都还在。
    if (type === 'inlineIcon') {
      const attrs = (child.attrs as PMNode | undefined) ?? {}
      const symbol = (attrs.symbol as string) || '★'
      const color = attrs.color ? ` style="color:${mapColor(attrs.color as string)};"` : ''
      parts.push(`<span${color}>${escapeHtml(symbol)}</span>`)
    }

    // 行内标签（`#标签`）：编辑器里是胶囊，公众号里没有对应物，退化成 Markdown
    // 里的写法，总比整段文字凭空消失强。
    if (type === 'inlineTag') {
      const name = String(((child.attrs as PMNode | undefined)?.name as string) || '').trim()
      if (name) parts.push(`<span>#${escapeHtml(name)}</span>`)
    }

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
