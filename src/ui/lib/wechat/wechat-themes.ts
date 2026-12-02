import { EXPORT_THEME_SCOPE, scopeThemeCss } from '../editor-themes/scope'
import type { WeChatStyleOverrides } from '../editor-themes/overrides'

export const DEFAULT_WECHAT_STYLE = {
  fontSize: 16,
  lineHeight: 1.9,
  letterSpacing: 0.5,
  paragraphSpacing: 0.8,
  headingScale: 1,
  contentPadding: 2,
}

/**
 * 一级标题（章节标题）前面的记号。
 *
 * 参考的是公众号里很常见的一种分节写法：`01 │ 标题` 或 `/// │ 标题` —— 记号用强调色，
 * 一条 1px 细线分隔，标题本身保持深色粗体。记号不是用 `::before` 画的：公众号会丢掉
 * 伪元素，`counter()` 也会被过滤，所以它必须是导出时就存在的真实节点（见
 * `wechat-export.ts` 的 `sectionMarkHtml`）。
 */
export type WeChatSectionMark = 'none' | 'number' | 'slash'

export type WeChatTheme = {
  id: string
  name: string
  description: string
  accent?: string
  css: string
  style?: Partial<typeof DEFAULT_WECHAT_STYLE>
  /** 默认的章节记号；发布面板的「章节记号」选项可以覆盖它。 */
  sectionMark?: Exclude<WeChatSectionMark, 'none'>
  /** 记号与标题之间那条细线的颜色，默认取中性灰。 */
  sectionDivider?: string
}

/**
 * 公众号排版只保留三套真正能拉开差别的主题。
 *
 * 编辑器那 10 套主题是按「本机预览」设计的：有的靠宋体/楷体，有的靠 `backdrop-filter`，
 * 剩下的只是换了个标题颜色。公众号会把 `@font-face`、`backdrop-filter` 一类效果清掉，
 * 搬过来要么完全看不出区别，要么和别的主题撞脸，所以不再派生。
 * 新主题请直接写在这里，并保证只靠字号、字重、颜色、边框、圆角、底色就能成立。
 * 章节记号（`sectionMark`）由导出管线生成真实节点，主题只负责给颜色，不写伪元素。
 */
export const WECHAT_THEMES: readonly WeChatTheme[] = [
  {
    id: 'wechat-clean',
    name: '简洁正文',
    description: '不加装饰的正文排版，标题靠字重立住，适合教程和长文。',
    css: '',
  },
  {
    id: 'wechat-green',
    name: '清绿分节',
    description: '一级标题是「01 │ 标题」的编号分节，二级标题压一条细线，重点文字用墨绿点出来。',
    accent: '#16836d',
    sectionMark: 'number',
    sectionDivider: '#cbdcd6',
    css: [
      'h1 { margin: 2em 0 0.9em; color: #143b32; font-weight: 800; letter-spacing: 0.2px; }',
      'h2 { margin: 1.4em 0 0.55em; padding-bottom: 7px; border-bottom: 1px solid #e2f0eb; color: #1b4c40; font-weight: 700; }',
      'strong, b { color: #16836d; font-weight: 700; }',
      'blockquote { margin: 1.1em 0; padding: 13px 16px; border-left: 0; border-radius: 10px; background-color: #f4faf7; color: #4c5a55; }',
      'blockquote p { color: #4c5a55; }',
      'a { color: #16836d; text-decoration-color: #a6d5c7; }',
      'hr { border-top: 1px solid #e2f0eb; }',
      'th { background-color: #f1f8f5; color: #1b4c40; }',
      'th, td { border-color: #e2eeea; }',
      'p code, li code { color: #12604f; background-color: #eef7f3; }',
    ].join(' '),
  },
  {
    id: 'wechat-ink',
    name: '暖墨随笔',
    description: '一级标题用「/// │ 标题」的斜线分节，二级标题带一条暖棕竖条，适合随笔与读书笔记。',
    accent: '#9b613c',
    sectionMark: 'slash',
    sectionDivider: '#dcc7b5',
    css: [
      'h1 { margin: 2em 0 0.9em; color: #3b2d24; font-weight: 800; letter-spacing: 0.2px; }',
      'h2 { margin: 1.4em 0 0.55em; padding-left: 9px; border-left: 3px solid #d8b79b; color: #7a4a2b; font-weight: 700; }',
      'strong, b { color: #9b613c; font-weight: 700; }',
      'blockquote { margin: 1.1em 0; padding: 13px 16px; border-left: 0; border-radius: 10px; background-color: #faf3ec; color: #5b4a3f; }',
      'blockquote p { color: #5b4a3f; }',
      'a { color: #9b613c; text-decoration-color: #d8b79b; }',
      'hr { border-top: 1px solid #ece0d5; }',
      'th { background-color: #faf5f0; color: #5b4232; }',
      'th, td { border-color: #eee3d9; }',
      'p code, li code { color: #8a4b2a; background-color: #faf3ec; }',
    ].join(' '),
  },
]

export function getWeChatTheme(...ids: (string | null)[]): WeChatTheme {
  for (const id of ids) {
    const theme = WECHAT_THEMES.find(theme => theme.id === id)
    if (theme) return theme
  }
  return WECHAT_THEMES[0]
}

export function getWeChatThemeStyle(theme: Pick<WeChatTheme, 'style'>, overrides?: WeChatStyleOverrides) {
  return { ...DEFAULT_WECHAT_STYLE, ...theme.style, ...overrides }
}

export function buildWeChatThemeCss(theme: Pick<WeChatTheme, 'css' | 'accent' | 'style'>, overrides?: WeChatStyleOverrides): string {
  const { fontSize, lineHeight, letterSpacing, paragraphSpacing, headingScale, contentPadding } = getWeChatThemeStyle(theme, overrides)
  const accent = overrides?.accentColor || theme.accent || '#53647b'
  const css = `
body { color: #30353b; background-color: #ffffff; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif; }
h1, h2 { color: #20252a; font-weight: 700; }
h1 { margin: 1.45em 0 0.55em; }
h2 { margin: 1.15em 0 0.45em; }
blockquote { margin: 0.9em 0; padding: 8px 12px; background-color: #f5f6f7; border-left: 3px solid ${accent}; color: #525962; }
blockquote p:last-child { margin-bottom: 0; }
ul, ol { margin: 0 0 ${paragraphSpacing}em; padding-left: 1.5em; }
li { margin: 0.12em 0; }
a { color: ${accent}; text-decoration: underline; }
hr { border: 0; border-top: 1px solid #dedfe2; margin: 1.5em 0; }
img { max-width: 100%; height: auto; }
table { border-collapse: collapse; width: 100%; max-width: 100%; table-layout: fixed; margin: 1em 0; font-size: 14px; }
th, td { border: 1px solid #dfe2e6; padding: 6px 8px; text-align: left; overflow-wrap: anywhere; }
th, .pm-toc { background-color: #f5f6f7; }
.pm-toc { margin: 1em 0; padding: 10px 12px; }
.pm-toc-title { font-weight: 700; }
.pm-toc-list { margin-bottom: 0; }
pre { margin: 0.9em 0; padding: 12px; border-radius: 4px; background-color: #f5f6f7; font-size: 14px; line-height: 1.55; max-width: 100%; white-space: pre-wrap; word-break: break-word; overflow-wrap: anywhere; }
code { font-family: Consolas, Menlo, monospace; }
p code, li code { color: #8d3750; background-color: #f5f6f7; padding: 1px 3px; }
.hljs-keyword, .hljs-tag, .hljs-name { color: #7449a4; }
.hljs-string, .hljs-number, .hljs-literal { color: #146952; }
.hljs-comment { color: #6a737e; font-style: italic; }
.hljs-function, .hljs-title, .hljs-attr, .hljs-built_in { color: #2d628d; }
`
  const mobile = `
body { max-width: 677px; margin: 0 auto; padding: 0 ${contentPadding}px; box-sizing: border-box; overflow-wrap: break-word; }
img, table, pre, blockquote { max-width: 100%; }
body, p, li { font-size: ${fontSize}px; line-height: ${lineHeight}; letter-spacing: ${letterSpacing}px; }
p { margin: 0 0 ${paragraphSpacing}em; }
h1, h2 { line-height: 1.45; }
h1 { font-size: ${Math.round(fontSize * 1.375 * headingScale)}px; }
h2 { font-size: ${Math.round(fontSize * 1.125 * headingScale)}px; }
`
  return scopeThemeCss(css + theme.css + mobile, EXPORT_THEME_SCOPE)
}
