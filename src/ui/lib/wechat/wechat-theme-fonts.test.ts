// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { buildWeChatThemeCss, getWeChatTheme, WECHAT_THEMES } from './wechat-themes'
import { cleanTitleText, splitLeadingTitle } from './wechat-export'

describe('splitLeadingTitle', () => {
  it('把文首的一级标题摘出来，正文里不再保留这一行', () => {
    expect(splitLeadingTitle('# 我的标题\n\n正文第一段\n\n## 小节')).toEqual({
      title: '我的标题',
      body: '正文第一段\n\n## 小节',
    })
  })

  it('允许标题前有空行，也认收尾的井号', () => {
    expect(splitLeadingTitle('\n\n# 带井号的标题 ##\n正文')).toEqual({ title: '带井号的标题', body: '正文' })
  })

  it('只认第一块内容：二级标题、正文中间的一级标题都不动', () => {
    expect(splitLeadingTitle('## 二级开头\n\n# 后面的一级标题')).toBeNull()
    expect(splitLeadingTitle('开头一段\n\n# 后面的一级标题')).toBeNull()
    expect(splitLeadingTitle('```\n# 注释\n```')).toBeNull()
  })

  it('没有标题的正文原样返回 null', () => {
    expect(splitLeadingTitle('')).toBeNull()
    expect(splitLeadingTitle('   \n\n')).toBeNull()
  })

  it('标题里的 Markdown 标记不会带进发布标题', () => {
    // 作者把整行标题写成粗体：`# **下午三点的那杯咖啡…**`
    expect(splitLeadingTitle('# **下午三点的那杯咖啡，偷走了你多少睡眠？**\n\n正文')).toEqual({
      title: '下午三点的那杯咖啡，偷走了你多少睡眠？',
      body: '正文',
    })
    expect(splitLeadingTitle('# ***粗斜体标题***\n正文')?.title).toBe('粗斜体标题')
    expect(splitLeadingTitle('# ~~旧标题~~\n正文')?.title).toBe('旧标题')
    expect(splitLeadingTitle('# `代码标题`\n正文')?.title).toBe('代码标题')
  })
})

describe('cleanTitleText', () => {
  it('清掉标题里的粗体 / 删除线 / 行内代码标记', () => {
    expect(cleanTitleText('**下午三点的那杯咖啡，偷走了你多少睡眠？**')).toBe('下午三点的那杯咖啡，偷走了你多少睡眠？')
    expect(cleanTitleText('## **标题**')).toBe('标题')
    expect(cleanTitleText('  ** 前后都有空格 **  ')).toBe('前后都有空格')
  })

  it('不误伤正文里本来就有的下划线与乘号', () => {
    expect(cleanTitleText('snake_case 与 2*3 的写法')).toBe('snake_case 与 2*3 的写法')
    expect(cleanTitleText('C# 与 F#')).toBe('C# 与 F#')
  })
})

describe('公众号主题字体', () => {
  const rules = (css: string) => [...css.matchAll(/([^{}]+)\{([^}]*)\}/gu)].map(match => ({
    selector: match[1].trim(),
    body: match[2],
  }))
  /** 正文（非代码块）用到的字体声明 —— 公众号里这必须是微信自己的系统字体。 */
  const textFamilies = (css: string) => rules(css)
    .filter(rule => !/\b(?:code|pre|kbd|samp|tt)\b/u.test(rule.selector))
    .flatMap(rule => [...rule.body.matchAll(/font-family\s*:\s*([^;}]+)/giu)].map(match => match[1].trim()))

  // 公众号不加载 `@font-face`，主题里写宋体/楷体只会在本机预览里生效，
  // 到手机上又变回系统字。所以主题一律不碰字体，字体只由基础样式决定。
  it('主题自己不声明正文字体', () => {
    for (const theme of WECHAT_THEMES) {
      expect(textFamilies(theme.css), theme.name).toEqual([])
    }
  })

  it('每套主题导出后的正文字体都是微信的系统字体栈', () => {
    for (const theme of WECHAT_THEMES) {
      expect(textFamilies(buildWeChatThemeCss(theme)), theme.name).toEqual(
        ['-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif'],
      )
    }
  })

  it('代码块保留等宽字体（通用族兜底）', () => {
    const css = buildWeChatThemeCss(getWeChatTheme('wechat-green'))
    const codeRules = rules(css).filter(rule => /\b(?:code|pre)\b/u.test(rule.selector))
    expect(codeRules.some(rule => /font-family[^;]*monospace/iu.test(rule.body))).toBe(true)
    expect(css).toContain('white-space: pre-wrap')
  })
})
