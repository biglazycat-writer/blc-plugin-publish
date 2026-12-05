import { describe, expect, it } from 'vitest'
import { exportWechatHtmlFromJson } from './wechat-export'
import { getWeChatTheme, sectionBadgeTextColor } from './wechat-themes'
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

  it.each([
    '1. 标题', '1.标题', '01. 标题', '12、标题', '一、标题', '十二、 标题',
    '(1) 标题', '（一）标题', '1）标题', '１．标题', '二．标题', '　 一、　标题',
  ])('数字记号去掉原标题的编号：%s', title => {
    const html = exportWechatHtmlFromJson(docFromMarkdown(`# ${title}`), getWeChatTheme('wechat-green'))
    expect(body(html).querySelector('h1')?.textContent).toBe('01标题')
  })

  it.each([
    '1.5 倍的速度', '3.14 的故事', '2026 年计划', '1 个想法', '一切从头开始', '(一段文字)', '1.', '一、',
  ])('数字记号保留正常标题和没有正文的编号：%s', title => {
    const html = exportWechatHtmlFromJson(docFromMarkdown(`# ${title}`), getWeChatTheme('wechat-green'))
    expect(body(html).querySelector('h1')?.textContent).toBe(`01${title}`)
  })

  it('去掉跨节点的编号时保留标题加粗、链接和后续行内格式，不修改原文', () => {
    const doc = {
      type: 'doc', content: [{
        type: 'heading', attrs: { level: 1 }, content: [
          { type: 'text', text: '　1', marks: [{ type: 'bold' }] },
          { type: 'text', text: '.', marks: [{ type: 'italic' }] },
          { type: 'text', text: ' ' },
          { type: 'text', text: '重点', marks: [{ type: 'bold' }, { type: 'link', attrs: { href: 'https://example.com/chapter' } }] },
          { type: 'text', text: '与' },
          { type: 'text', text: '补充', marks: [{ type: 'italic' }] },
        ],
      }],
    }
    const original = JSON.stringify(doc)
    const heading = body(exportWechatHtmlFromJson(doc, getWeChatTheme('wechat-green'))).querySelector('h1')!
    expect(heading.textContent).toBe('01重点与补充')
    expect(heading.querySelector('a')?.getAttribute('href')).toBe('https://example.com/chapter')
    // 加粗/斜体走语义标签：公众号的编辑器只认 strong/em，span 上的 font-weight 会被抹平。
    expect(heading.querySelector('strong')?.textContent).toBe('重点')
    expect(heading.querySelector('strong')?.style.fontWeight).toBe('700')
    expect(heading.querySelector('em')?.textContent).toBe('补充')
    expect(JSON.stringify(doc)).toBe(original)
  })

  it('章节自动重新编号，目录使用清理后的标题，二级标题和正文保持原样', () => {
    const doc = docFromMarkdown('[TOC]\n\n# 8. 入门\n\n1. 正文\n\n# 二、配置\n\n正文。\n\n## 1. 子节')
    const html = body(exportWechatHtmlFromJson(doc, getWeChatTheme('wechat-green')))
    expect([...html.querySelectorAll('h1')].map(node => node.textContent)).toEqual(['01入门', '02配置'])
    expect(html.querySelector('h2')?.textContent).toBe('1. 子节')
    expect(html.querySelector('nav')?.textContent).toContain('入门')
    expect(html.querySelector('nav')?.textContent).toContain('配置')
    expect(html.querySelector('nav')?.textContent).not.toContain('8.')
    expect(html.querySelector('nav')?.textContent).not.toContain('二、')
    const listItems = [...html.querySelectorAll('ol li')].filter(node => !node.closest('nav'))
    expect(listItems.map(node => node.textContent)).toEqual(['正文'])
  })

  it('原文只有二级标题时，去掉映射后的章节编号，保留更深层级的编号', () => {
    const html = body(exportWechatHtmlFromJson(docFromMarkdown('## 一、章节\n\n正文。\n\n### 1. 子节'), getWeChatTheme('wechat-green')))
    expect(html.querySelector('h1')?.textContent).toBe('01章节')
    expect(html.querySelector('h2')?.textContent).toBe('1. 子节')
  })

  it.each(['none', 'slash', 'bar', 'center-underline'] as const)('%s 样式保留原文编号', sectionMark => {
    const html = exportWechatHtmlFromJson(docFromMarkdown('# 一、标题'), getWeChatTheme('wechat-green'), { sectionMark })
    expect(body(html).querySelector('h1')?.textContent).toBe(`${sectionMark === 'slash' ? '///' : ''}一、标题`)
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

  it.each(['wechat-clean', 'wechat-green', 'wechat-ink'])('粗竖线可以覆盖 %s 的默认记号，并保留二级标题', id => {
    const theme = getWeChatTheme(id)
    const html = exportWechatHtmlFromJson(docFromMarkdown(markdown), theme, { sectionMark: 'bar' })
    const doc = body(html)
    const headings = [...doc.querySelectorAll('h1')]
    expect(headings.map(node => node.textContent)).toEqual(['第一节', '第二节'])
    for (const heading of headings) {
      expect(heading.style.textAlign).toBe('left')
      expect(heading.style.borderLeftWidth).toBe('4px')
      expect(heading.style.paddingLeft).toBe('12px')
      expect(heading.getAttribute('style')).toContain(theme.accent || '#53647b')
    }
    const plain = body(exportWechatHtmlFromJson(docFromMarkdown(markdown), theme, { sectionMark: 'none' }))
    expect(doc.querySelector('h2')?.outerHTML).toBe(plain.querySelector('h2')?.outerHTML)
    expect(html).not.toContain('::before')
    expect(html).not.toContain('counter(')
  })

  it('粗竖线保留标题行内格式，使用自定义强调色并将标题靠左排列', () => {
    const doc = docFromMarkdown('# 带**重点**的标题')
    const headingNode = (doc.content as { attrs?: Record<string, unknown> }[])[0]
    headingNode.attrs = { ...headingNode.attrs, textAlign: 'center' }
    const html = exportWechatHtmlFromJson(doc, getWeChatTheme('wechat-green'), {
      sectionMark: 'bar', accentColor: '#a45232',
    })
    const heading = body(html).querySelector('h1')!
    expect(heading.textContent).toBe('带重点的标题')
    expect(heading.style.textAlign).toBe('left')
    expect(heading.getAttribute('style')).toContain('border-left: 4px solid #a45232')
    expect(heading.querySelector('strong, span[style*="font-weight:700"]')).not.toBeNull()
  })

  it.each(['wechat-clean', 'wechat-green', 'wechat-ink'])('居中下划线可以覆盖 %s 的默认记号，并保留二级标题', id => {
    const theme = getWeChatTheme(id)
    const html = exportWechatHtmlFromJson(docFromMarkdown(markdown), theme, { sectionMark: 'center-underline' })
    const doc = body(html)
    const headings = [...doc.querySelectorAll('h1')]
    expect(headings.map(node => node.textContent)).toEqual(['第一节', '第二节'])
    for (const heading of headings) {
      expect(heading.style.textAlign).toBe('center')
      expect(heading.children).toHaveLength(1)
      const underline = heading.firstElementChild as HTMLElement
      expect(underline.style.display).toBe('inline-block')
      expect(underline.style.maxWidth).toBe('100%')
      expect(underline.style.borderBottomWidth).toBe('2px')
      expect(underline.getAttribute('style')).toContain(theme.accent || '#53647b')
      expect(heading.querySelector('[style*="border-left"]')).toBeNull()
    }
    expect(doc.querySelector('h2')?.textContent).toBe('子节')
    expect(doc.querySelector('h2')?.querySelector('[style*="border-bottom:2px"]')).toBeNull()
    expect(html).not.toContain('::before')
    expect(html).not.toContain('counter(')
  })

  it('居中下划线保留标题行内格式，使用自定义强调色并覆盖原文对齐', () => {
    const doc = docFromMarkdown('# 带**重点**的标题')
    const headingNode = (doc.content as { attrs?: Record<string, unknown> }[])[0]
    headingNode.attrs = { ...headingNode.attrs, textAlign: 'right' }
    const html = exportWechatHtmlFromJson(doc, getWeChatTheme('wechat-green'), {
      sectionMark: 'center-underline', accentColor: '#a45232',
    })
    const heading = body(html).querySelector('h1')!
    expect(heading.textContent).toBe('带重点的标题')
    expect(heading.style.textAlign).toBe('center')
    expect(heading.firstElementChild?.getAttribute('style')).toContain('#a45232')
    expect(heading.querySelector('strong, span[style*="font-weight:700"]')).not.toBeNull()
  })

  it.each(['wechat-clean', 'wechat-green', 'wechat-ink'])('色块标题可以覆盖 %s 的默认记号：序号和标题同在一块圆角色块里', id => {
    const theme = getWeChatTheme(id)
    const html = exportWechatHtmlFromJson(docFromMarkdown(markdown), theme, { sectionMark: 'badge' })
    const doc = body(html)
    const headings = [...doc.querySelectorAll('h1')]
    expect(headings.map(node => node.textContent)).toEqual(['01·第一节', '02·第二节'])
    for (const heading of headings) {
      expect(heading.children).toHaveLength(1)
      const badge = heading.firstElementChild as HTMLElement
      expect(badge.className).toBe('')
      expect(badge.style.display).toBe('inline-block')
      expect(badge.style.borderRadius).toBe('6px')
      expect(badge.style.color).toBe('rgb(255, 255, 255)')
      expect(badge.getAttribute('style')).toContain(theme.accent || '#53647b')
      // 间隔是点自己的内边距：标题换行时第二行不会被它顶出一个缩进
      const [, dot] = badge.children
      expect(dot.textContent).toBe('·')
      expect((dot as HTMLElement).style.paddingLeft).toBe('0.45em')
      expect((dot as HTMLElement).style.paddingRight).toBe('0.45em')
    }
    expect(doc.querySelector('h2')?.textContent).toBe('子节')
    expect(doc.querySelector('h2 [style*="border-radius"]')).toBeNull()
    expect(html).not.toContain('::before')
    expect(html).not.toContain('counter(')
  })

  it('色块标题去掉原标题的编号，目录也用清理后的标题', () => {
    const doc = docFromMarkdown('[TOC]\n\n# 8. 入门\n\n正文。\n\n# 二、配置')
    const html = body(exportWechatHtmlFromJson(doc, getWeChatTheme('wechat-clean'), { sectionMark: 'badge' }))
    expect([...html.querySelectorAll('h1')].map(node => node.textContent)).toEqual(['01·入门', '02·配置'])
    expect(html.querySelector('nav')?.textContent).not.toContain('8.')
    expect(html.querySelector('nav')?.textContent).not.toContain('二、')
  })

  it('色块标题保留行内格式和标题自己的对齐：色块里的加粗、链接不再用强调色，免得和底色融在一起', () => {
    const doc = docFromMarkdown('# 带**重点**和[链接](https://example.com)的标题')
    const headingNode = (doc.content as { attrs?: Record<string, unknown> }[])[0]
    headingNode.attrs = { ...headingNode.attrs, textAlign: 'center' }
    const html = exportWechatHtmlFromJson(doc, getWeChatTheme('wechat-green'), { sectionMark: 'badge', accentColor: '#a45232' })
    const heading = body(html).querySelector('h1')!
    expect(heading.textContent).toBe('01·带重点和链接的标题')
    expect(heading.style.textAlign).toBe('center')
    expect(heading.firstElementChild?.getAttribute('style')).toContain('#a45232')
    // 主题给 strong、链接上的强调色是 #a45232，和色块同色
    expect(heading.querySelector('strong')?.textContent).toBe('重点')
    expect(heading.querySelector('strong')?.style.color).toBe('rgb(255, 255, 255)')
    const link = heading.querySelector('a')!
    expect(link.getAttribute('href')).toBe('https://example.com')
    expect(link.style.color).toBe('rgb(255, 255, 255)')
    expect(link.style.textDecoration).toContain('underline')
  })

  it('强调色偏亮时色块里换成深色字；主题自带的强调色都用白字', () => {
    const light = body(exportWechatHtmlFromJson(docFromMarkdown('# 标题'), getWeChatTheme('wechat-green'), { sectionMark: 'badge', accentColor: '#f5c04e' }))
    expect(light.querySelector<HTMLElement>('h1 > span')?.style.color).toBe('rgb(31, 35, 41)')
    for (const accent of ['#16836d', '#9b613c', '#333333', '#53647b']) expect(sectionBadgeTextColor(accent)).toBe('#ffffff')
    expect(sectionBadgeTextColor('rgb(1, 2, 3)')).toBe('#ffffff')
  })

  it('黑白留白的堆叠序号在目录里同样不带原标题的编号', () => {
    const html = body(exportWechatHtmlFromJson(docFromMarkdown('[TOC]\n\n# 8. 入门\n\n正文。'), getWeChatTheme('wechat-monochrome')))
    expect(html.querySelector('h1')?.textContent).toBe('01入门')
    expect(html.querySelector('nav')?.textContent).not.toContain('8.')
  })

  it('导出结果里没有伪元素或 counter()，公众号不会把它们当字面量印出来', () => {
    for (const id of ['wechat-green', 'wechat-ink']) {
      const html = exportWechatHtmlFromJson(docFromMarkdown(markdown), getWeChatTheme(id))
      expect(html).not.toContain('::before')
      expect(html).not.toContain('counter(')
    }
  })
})
