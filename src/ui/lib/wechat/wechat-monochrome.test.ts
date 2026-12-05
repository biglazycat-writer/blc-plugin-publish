import { expect, it } from 'vitest'
import { docFromMarkdown } from '../content-model'
import { exportWechatHtmlFromJson } from './wechat-export'
import { getWeChatTheme } from './wechat-themes'

const theme = getWeChatTheme('wechat-monochrome')
const doc = docFromMarkdown('开篇正文。\n\n# 靠右的章节标题\n\n正文与**重点**，还有[链接](https://example.com)。\n\n## 二级标题\n\n> 引用正文。\n\n```js\nconst title = "hello"; // 注释\n```\n\n| 内容 | 说明 |\n| --- | --- |\n| 正文 | 示例 |')
const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html')

it('黑白留白的字号、边距、标题布局和灰阶配色保留在导出正文中', () => {
  expect(theme.id).toBe('wechat-monochrome')
  const result = parse(exportWechatHtmlFromJson(doc, theme))
  const root = result.body.firstElementChild as HTMLElement
  const paragraph = result.querySelector('p')!
  expect(root.style.paddingLeft).toBe('10px')
  expect(root.style.paddingRight).toBe('10px')
  expect(paragraph.style.fontSize).toBe('16px')
  expect(paragraph.style.lineHeight).toBe('2')
  expect(paragraph.style.letterSpacing).toBe('0.6px')
  expect(paragraph.style.marginBottom).toBe('1.2em')
  expect(paragraph.style.color).toBe('rgb(74, 74, 74)')
  expect(result.querySelector('h1')?.style.textAlign).toBe('right')
  expect(result.querySelector('h1')?.style.fontSize).toBe('22px')
  // 一级标题是「粗横线 / 大号斜体序号 / 标题」三层堆叠，全部靠右。
  const [index, title] = [...result.querySelector('h1')!.children] as HTMLElement[]
  expect(index.style.borderTopWidth).toBe('4px')
  expect(index.style.width).toBe('38%')
  expect(index.style.marginLeft).toBe('auto')
  expect(index.textContent).toBe('01')
  expect(index.style.fontStyle).toBe('italic')
  expect(index.style.fontSize).toBe('2.6em')
  expect(title.textContent).toBe('靠右的章节标题')
  expect(result.querySelector('h2')?.style.textAlign).toBe('right')
  expect(result.querySelector('h2')?.style.fontSize).toBe('18px')
  for (const element of result.querySelectorAll<HTMLElement>('[style]')) {
    for (const color of [element.style.color, element.style.backgroundColor, element.style.borderBottomColor, element.style.borderLeftColor, element.style.borderTopColor]) {
      const rgb = /rgb\((\d+), (\d+), (\d+)\)/.exec(color)
      if (rgb) expect([rgb[1], rgb[2], rgb[3]], element.outerHTML).toEqual([rgb[1], rgb[1], rgb[1]])
    }
  }
})

it('黑白留白支持正文滑块和章节记号覆盖，原文的居中对齐保持有效', () => {
  const result = parse(exportWechatHtmlFromJson(doc, theme, {
    fontSize: 18, lineHeight: 2.2, letterSpacing: 1, paragraphSpacing: 0.9, contentPadding: 18, sectionMark: 'bar',
  }))
  expect((result.body.firstElementChild as HTMLElement).style.paddingLeft).toBe('18px')
  expect(result.querySelector('p')?.style.fontSize).toBe('18px')
  expect(result.querySelector('p')?.style.lineHeight).toBe('2.2')
  expect(result.querySelector('p')?.style.marginBottom).toBe('0.9em')
  expect(result.querySelector('h1')?.style.textAlign).toBe('left')
  expect(result.querySelector('h1')?.style.borderLeftWidth).toBe('4px')
  const explicit = parse(exportWechatHtmlFromJson({ type: 'doc', content: [{
    type: 'heading', attrs: { level: 1, textAlign: 'center' }, content: [{ type: 'text', text: '居中原文' }],
  }] }, theme))
  expect(explicit.querySelector('h1')?.style.textAlign).toBe('center')
})
