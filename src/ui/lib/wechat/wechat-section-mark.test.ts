import { describe, expect, it } from 'vitest'
import { exportWechatHtmlFromJson } from './wechat-export'
import { getWeChatTheme } from './wechat-themes'
import { docFromMarkdown } from '../content-model'

/**
 * 章节记号：`01 │ 标题` / `/// │ 标题`。
 *
 * 公众号会丢掉 `::before`，也会过滤 `counter()`，所以记号必须是导出时就存在的真实节点。
 * 这几条断言守住三件事：序号按出现顺序自增、细线是标题那一格的左边框、面板能覆盖主题默认值。
 */
const body = (html: string) => new DOMParser().parseFromString(html, 'text/html')

describe('公众号章节记号', () => {
  const markdown = '# 第一节\n\n正文。\n\n# 第二节\n\n正文。\n\n## 子节\n\n正文。'

  it('数字记号按一级标题顺序编号，细线挂在标题格上', () => {
    const html = exportWechatHtmlFromJson(docFromMarkdown(markdown), getWeChatTheme('wechat-green'))
    const headings = [...body(html).querySelectorAll('h1')]
    expect(headings.map(node => node.textContent)).toEqual(['01第一节', '02第二节'])
    // 记号 + 标题格；标题格靠 border-left 画那条 1px 细线
    expect(headings[0].children).toHaveLength(2)
    expect(headings[0].children[1].getAttribute('style')).toContain('border-left:1px solid #cbdcd6')
    expect(headings[0].children[1].textContent).toBe('第一节')
  })

  it('斜线记号用主题色，并且标题保持原有层级（## 仍是二级标题）', () => {
    const html = exportWechatHtmlFromJson(docFromMarkdown(markdown), getWeChatTheme('wechat-ink'))
    const doc = body(html)
    expect(doc.querySelectorAll('h1')).toHaveLength(2)
    expect(doc.querySelector('h1')?.textContent).toBe('///第一节')
    expect(doc.querySelector('h1')?.children[0].getAttribute('style')).toContain('#9b613c')
    // ## 子节 是二级标题，不该带记号
    expect(doc.querySelector('h2')?.textContent).toBe('子节')
  })

  it('发布面板可以把记号换成另一种，或整个关掉', () => {
    const doc = docFromMarkdown(markdown)
    const theme = getWeChatTheme('wechat-clean')
    // 简洁正文默认没有记号
    expect(body(exportWechatHtmlFromJson(doc, theme)).querySelector('h1')?.textContent).toBe('第一节')
    expect(body(exportWechatHtmlFromJson(doc, theme, { sectionMark: 'slash' })).querySelector('h1')?.textContent)
      .toBe('///第一节')
    // 覆盖也能关掉主题自带的记号
    expect(body(exportWechatHtmlFromJson(doc, getWeChatTheme('wechat-green'), { sectionMark: 'none' }))
      .querySelector('h1')?.textContent).toBe('第一节')
  })

  it('标题里的行内样式（加粗）不会被记号挤掉', () => {
    const html = exportWechatHtmlFromJson(docFromMarkdown('# 带**重点**的标题'), getWeChatTheme('wechat-green'))
    const heading = body(html).querySelector('h1')!
    expect(heading.textContent).toBe('01带重点的标题')
    expect(heading.querySelector('strong, span[style*="font-weight:700"]')).not.toBeNull()
  })

  it('导出结果里没有伪元素或 counter()，公众号不会把它们当字面量印出来', () => {
    for (const id of ['wechat-green', 'wechat-ink']) {
      const html = exportWechatHtmlFromJson(docFromMarkdown(markdown), getWeChatTheme(id))
      expect(html).not.toContain('::before')
      expect(html).not.toContain('counter(')
    }
  })
})
