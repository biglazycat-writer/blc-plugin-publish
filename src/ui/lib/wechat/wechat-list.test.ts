import { describe, expect, it } from 'vitest'
import { exportWechatHtmlFromJson } from './wechat-export'
import { getWeChatTheme } from './wechat-themes'
import { docFromMarkdown } from '../content-model'

/**
 * 列表的空白节点。
 *
 * 浏览器会忽略 `<ol>` 里两个 `<li>` 之间的换行，公众号的编辑器不会：它把列表的每个
 * 子节点都当成一项，4 条列表贴进去就变成 7 个序号（2、4、6 是空行），9 条变 17 个。
 * 所以导出时 `<li>` 必须紧挨着，一个空白字符都不能留。
 */
const markdown = '# 标题\n\n1. 第一条；\n2. 第二条；\n3. 第三条。\n\n- 甲\n- 乙\n'
const html = exportWechatHtmlFromJson(docFromMarkdown(markdown), getWeChatTheme('wechat-green'))
const parse = (source: string) => new DOMParser().parseFromString(source, 'text/html')

const blankChildNodes = (source: string) =>
  [...parse(source).querySelectorAll('ol, ul')].flatMap(list =>
    [...list.childNodes].filter(node => node.nodeType === Node.TEXT_NODE && !(node.nodeValue ?? '').trim()),
  )

describe('公众号列表', () => {
  it('有序列表的 li 之间没有空白文本节点', () => {
    expect(blankChildNodes(html)).toHaveLength(0)
    expect(html).not.toMatch(/<\/li>\s+<li/)
  })

  it('序号数量与条目数量一致，条目内容原样保留', () => {
    const ordered = parse(html).querySelector('ol')!
    expect([...ordered.querySelectorAll('li')].map(node => node.textContent)).toEqual(['第一条；', '第二条；', '第三条。'])
    const bullet = parse(html).querySelector('ul')!
    expect([...bullet.querySelectorAll('li')].map(node => node.textContent)).toEqual(['甲', '乙'])
  })

  it('嵌套列表也不带空白：内层列表紧贴外层条目的文字', () => {
    const nested = exportWechatHtmlFromJson(docFromMarkdown('1. 外\n   1. 内一\n   2. 内二\n'), getWeChatTheme('wechat-green'))
    expect(blankChildNodes(nested)).toHaveLength(0)
    expect(nested).not.toMatch(/<\/li>\s+<li/)
    expect(nested).not.toMatch(/<\/ol>\s+<\/li>/)
  })
})
