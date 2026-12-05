import { afterEach, expect, it, vi } from 'vitest'
import { exportWechatHtmlFromJson } from './wechat-export'
import { getWeChatTheme } from './wechat-themes'
import { docFromMarkdown } from '../content-model'
import { chapterIconImages, chapterIconOrder, chapterIconSettings } from './chapter-icons'
import type { ChapterIcon } from '../../../chapter-icon-types'

const icons: ChapterIcon[] = ['reading', 'sitting', 'book'].map(id => ({ id, name: `${id}.png`, dataUrl: `data:image/png;base64,${id}`, width: 256, height: 256 }))
const doc = docFromMarkdown('# 章节**重点**\n\n正文。\n\n# 第二节\n\n正文。\n\n## 子节')
const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html')
afterEach(() => vi.restoreAllMocks())

it.each(['background', 'left', 'right'] as const)('图标标题的 %s 布局保留文字、主题下划线和真实 PNG', position => {
  const html = exportWechatHtmlFromJson(doc, getWeChatTheme('wechat-green'), {
    sectionMark: 'icon', chapterIcon: { mode: 'fixed', iconId: 'book', position, size: 64, gap: 8, opacity: 100 },
  }, { chapterIcons: icons, resolveImage: src => `https://mmbiz.qpic.cn${src}` })
  const rendered = parse(html)
  const heading = rendered.querySelector('h1')!
  expect(heading.textContent).toBe('章节重点')
  expect(heading.querySelector('img')?.getAttribute('src')).toBe('https://mmbiz.qpic.cn/wechat-chapter-icon/book-100.png')
  expect(heading.querySelector('img')?.style.width).toBe('64px')
  expect(heading.querySelector('[style*="border-bottom:2px"]')).not.toBeNull()
  expect(heading.querySelector('strong')?.textContent).toBe('重点')
  expect(rendered.querySelector('h2')?.querySelector('img')).toBeNull()
  expect(rendered.querySelector('h2')?.textContent).toBe('子节')
  expect(html).not.toMatch(/position\s*:\s*absolute|background-image|::before|counter\(/)
})

it('随机搭配保持稳定，固定模式为所有章节使用同一个图标', () => {
  const settings = { sectionMark: 'icon' as const, chapterIcon: { seed: 12, opacity: 100 } }
  const render = () => exportWechatHtmlFromJson(doc, getWeChatTheme('wechat-clean'), settings, { chapterIcons: icons })
  const first = render()
  expect(render()).toBe(first)
  const headings = [...parse(first).querySelectorAll('h1')]
  expect(new Set(headings.map(heading => heading.querySelector('img')?.getAttribute('src'))).size).toBe(2)
  const fixed = parse(exportWechatHtmlFromJson(doc, getWeChatTheme('wechat-clean'), {
    sectionMark: 'icon', chapterIcon: { ...settings.chapterIcon, mode: 'fixed', iconId: 'book' },
  }, { chapterIcons: icons }))
  expect(fixed.querySelector('h1 img')?.getAttribute('src')).toBe(icons[2].dataUrl)
  expect(fixed.querySelectorAll('h1')[1].querySelector('img')?.getAttribute('src')).toBe(icons[2].dataUrl)
})

it('旧文章的上方位置转为左侧，旧的逐章指定不再影响图标搭配', () => {
  const legacy = JSON.parse('{"mode":"fixed","iconId":"book","position":"top","opacity":100,"assignments":{"1":"sitting"}}')
  expect(chapterIconSettings(legacy).position).toBe('left')
  expect(chapterIconSettings(legacy)).not.toHaveProperty('assignments')
  const html = exportWechatHtmlFromJson(doc, getWeChatTheme('wechat-clean'), { sectionMark: 'icon', chapterIcon: legacy }, { chapterIcons: icons })
  const current = exportWechatHtmlFromJson(doc, getWeChatTheme('wechat-clean'), {
    sectionMark: 'icon', chapterIcon: { mode: 'fixed', iconId: 'book', position: 'left', opacity: 100 },
  }, { chapterIcons: icons })
  expect(html).toBe(current)
})

it('随机图标依次使用整组图标，重新随机可改变顺序且不修改列表', () => {
  const original = JSON.stringify(icons)
  const order = chapterIconOrder(icons, { seed: 1 })
  expect(new Set(order.map(icon => icon.id))).toEqual(new Set(icons.map(icon => icon.id)))
  expect(chapterIconOrder(icons, { seed: 1 })).toEqual(order)
  expect(chapterIconOrder(icons, { seed: 123 })).not.toEqual(order)
  expect(JSON.stringify(icons)).toBe(original)
})

it('空列表和已删除的指定图标正常回退，支持关闭下划线', () => {
  const options = { sectionMark: 'icon' as const, chapterIcon: { mode: 'fixed' as const, iconId: 'deleted', underline: false } }
  const empty = parse(exportWechatHtmlFromJson(doc, getWeChatTheme('wechat-clean'), options, { chapterIcons: [] }))
  expect(empty.querySelector('h1')?.textContent).toBe('章节重点')
  expect(empty.querySelector('h1 img')).toBeNull()
  expect(empty.querySelector('[style*="border-bottom"]')).toBeNull()
  const fallback = parse(exportWechatHtmlFromJson(doc, getWeChatTheme('wechat-clean'), options, { chapterIcons: icons }))
  expect(fallback.querySelector('h1 img')?.getAttribute('src')).toBe(icons[0].dataUrl)
})

it('图标参数限制在有效范围', () => {
  expect(chapterIconSettings({ size: 100000, opacity: -1, gap: NaN })).toMatchObject({ size: 160, opacity: 5, gap: 8 })
})

it('不透明图标使用原始 PNG，淡背景图标将透明度编码进 PNG', async () => {
  expect(await chapterIconImages(icons, { opacity: 100 })).toEqual(Object.fromEntries(icons.map(icon => [`/wechat-chapter-icon/${icon.id}-100.png`, icon.dataUrl])))
  const context = { globalAlpha: 1, drawImage: vi.fn() }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,faded')
  vi.stubGlobal('Image', class {
    onload?: () => void
    set src(_src: string) { queueMicrotask(() => this.onload?.()) }
  })
  try {
    const images = await chapterIconImages([icons[0]], { opacity: 12 })
    expect(context.globalAlpha).toBe(0.12)
    expect(context.drawImage).toHaveBeenCalled()
    expect(images['/wechat-chapter-icon/reading-12.png']).toBe('data:image/png;base64,faded')
  } finally { vi.unstubAllGlobals() }
})

/**
 * 左右排布只能用行内布局。
 *
 * 以前标题是 `display:flex; align-items:center`，浏览器里好看，但公众号的草稿编辑器会
 * 按自己的样式表重排标题：flex 一丢，图标就掉到单独一行、文字跟着左对齐 —— 作者看到
 * 的就是「图标和标题都没居中」。改成 inline-block + vertical-align:middle 后只靠行内
 * 布局成立，两边表现一致。
 */
it.each(['left', 'right'] as const)('图标在%s时用行内布局居中，不依赖 flex', position => {
  const html = exportWechatHtmlFromJson(doc, getWeChatTheme('wechat-green'), {
    sectionMark: 'icon', chapterIcon: { mode: 'fixed', iconId: 'book', position, size: 64, gap: 8, opacity: 100 },
  }, { chapterIcons: icons })
  const heading = parse(html).querySelector('h1')!
  const style = heading.getAttribute('style') ?? ''
  expect(style).not.toContain('display:flex')
  expect(style).not.toContain('align-items')
  // juice 会把声明重排成 `text-align: center`，用 DOM 属性比字符串稳。
  expect(heading.style.textAlign).toBe('center')

  const image = heading.querySelector('img')!
  const text = heading.querySelector('span')!
  expect(image.style.display).toBe('inline-block')
  expect(image.style.verticalAlign).toBe('middle')
  expect(text.style.verticalAlign).toBe('middle')

  // 图标在左 → 第一个子节点是图、间距落在右侧；在右则相反。
  if (position === 'left') {
    expect(heading.firstElementChild).toBe(image)
    expect(image.style.marginRight).toBe('8px')
  } else {
    expect(heading.lastElementChild).toBe(image)
    expect(image.style.marginLeft).toBe('8px')
  }
  // 图标和文字在同一条行内流里，中间不能夹块级元素或换行，否则公众号会断成两行。
  expect(heading.children).toHaveLength(2)
})
