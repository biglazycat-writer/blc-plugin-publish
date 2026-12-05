export type HeadingImageSettings = {
  enabled?: boolean
  fontFamily?: string
  levels?: 'primary' | 'all'
}

/** 画布往四个方向多留的边距（CSS px）：斜体出挑、上下伸部都靠它兜住。 */
export type HeadingBleed = { top: number; right: number; bottom: number; left: number }
export const NO_BLEED: HeadingBleed = { top: 0, right: 0, bottom: 0, left: 0 }

/** 一块矩形（画布坐标，单位 CSS px）。 */
export type HeadingInk = { left: number; top: number; right: number; bottom: number }

export type HeadingPng = {
  key: string
  source: string
  heading: string
  dataUrl: string
  width: number
  height: number
  /** 图片比标题盒子多出来的透明边。缺省视为 0（老缓存）。 */
  bleed?: HeadingBleed
}

const MAX_PNG_BYTES = 1 << 20
const MAX_BLEED = 80
const memoryCache = new Map<string, HeadingPng>()
let memoryBytes = 0

export function normalizeFontFamilies(value: unknown): string[] {
  return [...new Set((Array.isArray(value) ? value : [])
    .filter((name): name is string => typeof name === 'string')
    .map(name => name.trim()).filter(name => name && name.length <= 160))]
    .sort((a, b) => a.localeCompare(b, 'zh-CN'))
}

export function headingFontCss(family: string): string {
  return `"${family.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

function remember(png: HeadingPng) {
  const old = memoryCache.get(png.key)
  if (old) memoryBytes -= old.dataUrl.length
  memoryCache.delete(png.key)
  memoryCache.set(png.key, png)
  memoryBytes += png.dataUrl.length
  while (memoryCache.size > 64 || memoryBytes > 24 << 20) {
    const first = memoryCache.keys().next().value!
    memoryBytes -= memoryCache.get(first)!.dataUrl.length
    memoryCache.delete(first)
  }
}

function validCached(png: HeadingPng | undefined, key: string, heading: string): png is HeadingPng {
  return !!png && png.key === key && png.heading === heading
    && png.source === `/wechat-heading/${key}.png`
    && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(png.dataUrl)
    && png.dataUrl.length < MAX_PNG_BYTES * 4 / 3 + 100
    && Number.isFinite(png.width) && png.width > 0 && png.width <= 1000
    && Number.isFinite(png.height) && png.height > 0 && png.height <= 8192
}

/**
 * 画布要多留的边。
 *
 * 元素盒子只覆盖「行盒」，字形可以合法地跑到盒子外面：斜体右倾会越过右边线、
 * 大字号 / 紧行高会让上下伸部探出盒顶盒底。浏览器里这只是溢出，画进画布就是
 * 直接被裁掉 —— 右对齐的斜体序号最典型，数字的右半边被切平。
 */
export function headingBleed(width: number, height: number, ink: HeadingInk, limit = MAX_BLEED): HeadingBleed {
  // 半像素以下的溢出在 2x 位图里看不出来，不值得为它改变排版。
  const take = (value: number) => (value > 0.5 ? Math.min(limit, Math.ceil(value)) : 0)
  return { top: take(-ink.top), right: take(ink.right - width), bottom: take(ink.bottom - height), left: take(-ink.left) }
}

function fontOf(style: CSSStyleDeclaration): string {
  return `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
}

/**
 * 逐个字素交给 `visit`：给的是画布坐标（原点在标题盒子左上角）和该字素的
 * 行盒。测量与绘制共用这一段，两边的基线和横向位置才不会错开。
 */
function eachSegment(
  node: Text,
  style: CSSStyleDeclaration,
  context: CanvasRenderingContext2D,
  bounds: DOMRect,
  visit: (segment: string, x: number, baseline: number, metrics: TextMetrics, layout: DOMRect) => void,
) {
  const text = node.data
  if (!text.trim()) return
  context.font = fontOf(style)
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  const range = document.createRange()
  for (const { segment, index } of segmenter.segment(text)) {
    if (!segment.trim()) continue
    range.setStart(node, index); range.setEnd(node, index + segment.length)
    const rect = range.getBoundingClientRect()
    if (!rect.width || !rect.height) continue
    const metrics = context.measureText(segment)
    const ascent = metrics.fontBoundingBoxAscent ?? metrics.actualBoundingBoxAscent
    const descent = metrics.fontBoundingBoxDescent ?? metrics.actualBoundingBoxDescent
    const baseline = rect.top - bounds.top + (rect.height - ascent - descent) / 2 + ascent
    visit(segment, rect.left - bounds.left, baseline, metrics, rect)
  }
}

/** 字形真正占到的范围：元素盒子 ∪ 每段文字的字形墨迹。 */
function measureInk(heading: HTMLElement, bounds: DOMRect, measurer: CanvasRenderingContext2D): HeadingInk {
  let ink: HeadingInk = { left: 0, top: 0, right: bounds.width, bottom: bounds.height }
  const grow = (left: number, top: number, right: number, bottom: number) => {
    ink = { left: Math.min(ink.left, left), top: Math.min(ink.top, top), right: Math.max(ink.right, right), bottom: Math.max(ink.bottom, bottom) }
  }
  const walk = (element: HTMLElement) => {
    const rect = element.getBoundingClientRect()
    grow(rect.left - bounds.left, rect.top - bounds.top, rect.right - bounds.left, rect.bottom - bounds.top)
    const style = getComputedStyle(element)
    for (const child of element.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        eachSegment(child as Text, style, measurer, bounds, (_segment, x, baseline, metrics, layout) => {
          // actualBoundingBox* 是相对绘制点的墨迹范围，斜体出挑就藏在这里。
          const ascent = metrics.actualBoundingBoxAscent ?? metrics.fontBoundingBoxAscent ?? layout.height
          const descent = metrics.actualBoundingBoxDescent ?? metrics.fontBoundingBoxDescent ?? 0
          grow(
            x - (metrics.actualBoundingBoxLeft ?? 0),
            baseline - ascent,
            x + (metrics.actualBoundingBoxRight ?? layout.width),
            baseline + descent,
          )
        })
      } else if (child instanceof HTMLElement) walk(child)
    }
  }
  walk(heading)
  return ink
}

/** Browser layout supplies wrapping, punctuation, alignment and decoration geometry. */
export async function collectHeadingPngs(
  html: string,
  settings: HeadingImageSettings,
  options: { fonts: readonly string[]; cached?: readonly HeadingPng[]; resolveImage?: (src: string) => string; signal?: AbortSignal },
): Promise<HeadingPng[]> {
  if (!settings.enabled || !html) return []
  const family = settings.fontFamily?.trim() ?? ''
  if (!family) throw Error('请选择标题使用的本机字体')
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:-10000px;top:0;width:361px;visibility:hidden;pointer-events:none;font-size:16px;'
  const shadow = host.attachShadow({ mode: 'closed' })
  shadow.innerHTML = html
  document.body.append(host)
  const root = shadow.firstElementChild as HTMLElement | null
  if (root) root.style.boxSizing = 'border-box'
  try {
    const headings = [...shadow.querySelectorAll<HTMLElement>(settings.levels === 'all' ? 'h1,h2' : 'h1')]
    const result: HeadingPng[] = []
    for (const heading of headings) {
      options.signal?.throwIfAborted()
      const original = heading.outerHTML
      const width = Math.ceil(heading.getBoundingClientRect().width)
      const sources = [...heading.querySelectorAll('img')].map(image => options.resolveImage?.(image.getAttribute('src') ?? '') ?? image.getAttribute('src'))
      const bytes = new TextEncoder().encode(JSON.stringify({ version: 2, heading: original, width, family, sources }))
      const hash = await crypto.subtle.digest('SHA-256', bytes)
      const key = [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('')
      const saved = options.cached?.find(png => png.key === key) ?? memoryCache.get(key)
      if (validCached(saved, key, original)) { remember(saved); result.push(saved); continue }
      if (!options.fonts.some(name => name.toLowerCase() === family.toLowerCase())) {
        throw Error(`本机未安装字体“${family}”，请选择其他字体后重新生成标题`)
      }
      for (const element of [heading, ...heading.querySelectorAll<HTMLElement>('*')]) {
        element.style.fontFamily = headingFontCss(family)
      }
      if (document.fonts) {
        const style = getComputedStyle(heading)
        await document.fonts.load(`${style.fontWeight} ${style.fontSize} ${headingFontCss(family)}`, heading.textContent || '标题')
      }
      const images = new Map<HTMLImageElement, HTMLImageElement>()
      for (const element of heading.querySelectorAll('img')) {
        const source = options.resolveImage?.(element.getAttribute('src') ?? '') ?? element.getAttribute('src') ?? ''
        if (!source.startsWith('data:image/')) throw Error('标题中的图片尚未准备好，请稍后重试')
        const image = new Image()
        image.src = source
        await image.decode()
        images.set(element, image)
      }
      options.signal?.throwIfAborted()
      const bounds = heading.getBoundingClientRect()
      const height = Math.ceil(bounds.height)
      if (!width || !height || height > 8192) throw Error('标题过长，无法生成图片，请缩短标题')
      const measurer = document.createElement('canvas').getContext('2d')
      if (!measurer) throw Error('无法生成标题图片')
      const bleed = headingBleed(width, height, measureInk(heading, bounds, measurer))
      const canvasWidth = width + bleed.left + bleed.right
      const canvasHeight = height + bleed.top + bleed.bottom
      let dataUrl = ''
      for (const scale of [2, 1]) {
        const canvas = document.createElement('canvas')
        canvas.width = Math.ceil(canvasWidth * scale); canvas.height = Math.ceil(canvasHeight * scale)
        if (canvas.width * canvas.height > 8_000_000) continue
        const context = canvas.getContext('2d')
        if (!context) throw Error('无法生成标题图片')
        context.scale(scale, scale)
        // 多出来的边在左上，绘制原点跟着挪，标题盒子仍在原来的位置。
        context.translate(bleed.left, bleed.top)
        paintElement(heading, context, bounds, images)
        dataUrl = canvas.toDataURL('image/png')
        if ((dataUrl.length - 'data:image/png;base64,'.length) * 3 / 4 <= MAX_PNG_BYTES) break
        dataUrl = ''
      }
      if (!dataUrl || dataUrl === 'data:,') throw Error('标题图片超过上传限制，请缩短标题或缩小字号')
      const png = { key, source: `/wechat-heading/${key}.png`, heading: original, dataUrl, width: canvasWidth, height: canvasHeight, bleed }
      remember(png); result.push(png)
    }
    return result
  } finally { host.remove() }
}

/**
 * 元素的底色。有圆角就按圆角画（色块标题），否则是直角矩形；旧内核没有 roundRect 时也只能画直角。
 * 单独导出只为测试：画布要真实环境，测试里用一个记录调用的假上下文驱动它。
 */
export function paintBackground(style: CSSStyleDeclaration, context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number): void {
  if (style.backgroundColor === 'rgba(0, 0, 0, 0)' || style.backgroundColor === 'transparent') return
  context.fillStyle = style.backgroundColor
  // 圆角要跟着画出来，否则色块标题进了标题图就成了直角。
  const radii = [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius]
    .map(value => parseFloat(value) || 0)
  if (radii.some(radius => radius > 0) && typeof context.roundRect === 'function') {
    context.beginPath(); context.roundRect(x, y, width, height, radii); context.fill()
  } else context.fillRect(x, y, width, height)
}

function paintElement(element: HTMLElement, context: CanvasRenderingContext2D, bounds: DOMRect, images: Map<HTMLImageElement, HTMLImageElement>) {
  const style = getComputedStyle(element)
  const rect = element.getBoundingClientRect()
  const x = rect.left - bounds.left, y = rect.top - bounds.top
  paintBackground(style, context, x, y, rect.width, rect.height)
  const borders = [
    [style.borderTopWidth, style.borderTopColor, x, y, rect.width, parseFloat(style.borderTopWidth)],
    [style.borderBottomWidth, style.borderBottomColor, x, y + rect.height - parseFloat(style.borderBottomWidth), rect.width, parseFloat(style.borderBottomWidth)],
    [style.borderLeftWidth, style.borderLeftColor, x, y, parseFloat(style.borderLeftWidth), rect.height],
    [style.borderRightWidth, style.borderRightColor, x + rect.width - parseFloat(style.borderRightWidth), y, parseFloat(style.borderRightWidth), rect.height],
  ] as const
  for (const [size, color, bx, by, bw, bh] of borders) {
    if (parseFloat(size) > 0) { context.fillStyle = color; context.fillRect(bx, by, bw, bh) }
  }
  if (element instanceof HTMLImageElement) {
    const image = images.get(element)
    if (image) context.drawImage(image, x, y, rect.width, rect.height)
    return
  }
  for (const child of element.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) paintText(child as Text, style, context, bounds)
    else if (child instanceof HTMLElement) paintElement(child, context, bounds, images)
  }
}

function paintText(node: Text, style: CSSStyleDeclaration, context: CanvasRenderingContext2D, bounds: DOMRect) {
  context.save()
  context.fillStyle = style.color
  context.textBaseline = 'alphabetic'
  eachSegment(node, style, context, bounds, (segment, x, baseline, _metrics, layout) => {
    context.fillText(segment, x, baseline)
    if (style.textDecorationLine.includes('underline')) {
      context.fillRect(x, baseline + 2, layout.width, Math.max(1, parseFloat(style.fontSize) / 16))
    }
  })
  context.restore()
}

/** Replace the prepared headings, then resolve all image placeholders for the destination. */
export function applyHeadingPngs(html: string, images: readonly HeadingPng[], resolveImage: (src: string) => string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  for (const heading of doc.querySelectorAll<HTMLElement>('h1,h2')) {
    const png = images.find(image => image.heading === heading.outerHTML)
    if (!png) continue
    const original = heading.style
    const align = original.textAlign || 'left'
    const bleed = png.bleed ?? NO_BLEED
    const px = (value: string) => Number.parseFloat(value) || 0
    // 图比标题盒子大了一圈（透明边），上下用负外边距抵掉，标题才不会往下挪；
    // 左右同理，按对齐方向把多出来的那一边顶到盒子外面去。
    const margins = `${px(original.marginTop) - bleed.top}px ${original.marginRight || '0'} ${px(original.marginBottom) - bleed.bottom}px ${original.marginLeft || '0'}`
    const side = (value: number) => (value ? `-${value}px` : '0')
    const alt = heading.textContent?.trim() ?? ''
    heading.replaceChildren()
    heading.style.cssText = `margin:${margins};padding:0;border:0;line-height:0;text-align:${align};background:transparent;`
    const image = doc.createElement('img')
    image.setAttribute('src', png.source); image.setAttribute('alt', alt)
    image.setAttribute('width', String(png.width)); image.setAttribute('height', String(png.height))
    image.style.cssText = `display:block;width:${png.width}px;max-width:100%;height:auto;margin:${align === 'right' ? `0 ${side(bleed.right)} 0 auto` : align === 'center' ? '0 auto' : `0 auto 0 ${side(bleed.left)}`};`
    heading.append(image)
  }
  for (const image of doc.querySelectorAll('img')) image.setAttribute('src', resolveImage(image.getAttribute('src') ?? ''))
  return doc.body.innerHTML
}
