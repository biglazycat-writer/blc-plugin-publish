// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { applyHeadingPngs, collectHeadingPngs, headingBleed, headingFontCss, normalizeFontFamilies, paintBackground, type HeadingPng } from './heading-images'

describe('heading PNG export', () => {
  it('normalizes font names and ignores non-string records', () => {
    expect(normalizeFontFamilies([' Arial ', 'Arial', '', null, { name: 'bad' }, '宋体']).sort()).toEqual(['Arial', '宋体'].sort())
    expect(headingFontCss('Font "Test"\\Regular')).toBe('"Font \\"Test\\"\\\\Regular"')
  })

  it('把溢出盒子外的字形算进画布：斜体右倾、大字号上下伸部', () => {
    // 右对齐的斜体序号：字形右边比盒子多出 3.4px，上面探出 2.2px
    expect(headingBleed(361, 96, { left: 0, top: -2.2, right: 364.4, bottom: 96 })).toEqual({ top: 3, right: 4, bottom: 0, left: 0 })
    // 半像素以内的溢出不动，避免为了看不出来的差别改排版
    expect(headingBleed(361, 96, { left: 0, top: -0.3, right: 361.2, bottom: 96.4 })).toEqual({ top: 0, right: 0, bottom: 0, left: 0 })
    // 极端字体也不会把画布撑爆
    expect(headingBleed(361, 96, { left: -400, top: 0, right: 761, bottom: 96 })).toEqual({ top: 0, right: 80, bottom: 0, left: 80 })
  })

  it('replaces only prepared headings, preserves spacing and alt text, and resolves body images', () => {
    const html = '<section><h1 style="margin:24px 0 16px;text-align:right;border-bottom:1px solid gray">01 标题</h1><h2>小节</h2><p><img src="/body.png"></p></section>'
    const parsed = new DOMParser().parseFromString(html, 'text/html')
    const png: HeadingPng = { key: 'test', source: '/wechat-heading/test.png', heading: parsed.querySelector('h1')!.outerHTML, dataUrl: 'data:image/png;base64,AAA=', width: 341, height: 48 }
    const result = new DOMParser().parseFromString(applyHeadingPngs(html, [png], source => source === png.source ? png.dataUrl : source === '/body.png' ? 'https://mmbiz.qpic.cn/body.png' : source), 'text/html')
    const heading = result.querySelector('h1')!
    expect(heading.style.marginTop).toBe('24px')
    expect(heading.style.borderBottomWidth).toBe('0px')
    expect(heading.querySelector('img')!.getAttribute('alt')).toBe('01 标题')
    expect(heading.querySelector('img')!.getAttribute('src')).toBe(png.dataUrl)
    expect(heading.querySelector('img')!.style.marginLeft).toBe('auto')
    expect(result.querySelector('h2')!.textContent).toBe('小节')
    expect(result.querySelector('p img')!.getAttribute('src')).toBe('https://mmbiz.qpic.cn/body.png')
  })
  it('有透明边的标题图不会把标题顶下去，右对齐时也不会把内容推开', () => {
    const html = '<section><h1 style="margin:24px 0 16px;text-align:right">02怎么上手</h1></section>'
    const parsed = new DOMParser().parseFromString(html, 'text/html')
    const png: HeadingPng = {
      key: 'bleed', source: '/wechat-heading/bleed.png', heading: parsed.querySelector('h1')!.outerHTML,
      dataUrl: 'data:image/png;base64,AAA=', width: 365, height: 99, bleed: { top: 3, right: 4, bottom: 0, left: 0 },
    }
    const heading = new DOMParser().parseFromString(applyHeadingPngs(html, [png], source => source), 'text/html').querySelector('h1')!
    const image = heading.querySelector('img')!
    // 图比盒子高 3px，标题的上外边距抵掉这 3px，标题位置不变
    expect(heading.style.marginTop).toBe('21px')
    expect(heading.style.marginBottom).toBe('16px')
    // 右边多出 4px 用负外边距顶到盒子外面，图片内容的右边缘仍贴着容器右边
    expect(image.getAttribute('width')).toBe('365')
    expect(image.style.marginRight).toBe('-4px')
    expect(image.style.marginLeft).toBe('auto')
  })

  it('never substitutes stale images after the heading changes', () => {
    const png: HeadingPng = { key: 'test', source: '/old.png', heading: '<h1>旧标题</h1>', dataUrl: 'data:image/png;base64,AAA=', width: 341, height: 48 }
    expect(applyHeadingPngs('<h1>新标题</h1>', [png], source => source)).toBe('<h1>新标题</h1>')
  })
  it('标题图里的底色按圆角画：色块标题不会变成直角，旧内核退回直角', () => {
    const style = {
      backgroundColor: 'rgb(22, 131, 109)', borderTopLeftRadius: '6px', borderTopRightRadius: '6px', borderBottomRightRadius: '0px', borderBottomLeftRadius: '0px',
    } as CSSStyleDeclaration
    // 画布要真实环境：用一个记录调用的假上下文驱动绘制
    const recorder = () => ({ fillStyle: '', fillRect: vi.fn(), beginPath: vi.fn(), roundRect: vi.fn(), fill: vi.fn() }) as unknown as CanvasRenderingContext2D
    const rounded = recorder()
    paintBackground(style, rounded, 10, 20, 100, 30)
    expect(rounded.fillStyle).toBe('rgb(22, 131, 109)')
    expect(vi.mocked(rounded.roundRect).mock.calls).toEqual([[10, 20, 100, 30, [6, 6, 0, 0]]])
    expect(vi.mocked(rounded.fill)).toHaveBeenCalledOnce()
    expect(vi.mocked(rounded.fillRect)).not.toHaveBeenCalled()
    // 没有圆角的底色照旧是矩形；透明的不画
    const square = recorder()
    paintBackground({ ...style, borderTopLeftRadius: '', borderTopRightRadius: '' } as CSSStyleDeclaration, square, 10, 20, 100, 30)
    expect(vi.mocked(square.fillRect).mock.calls).toEqual([[10, 20, 100, 30]])
    expect(vi.mocked(square.roundRect)).not.toHaveBeenCalled()
    paintBackground({ ...style, backgroundColor: 'rgba(0, 0, 0, 0)' } as CSSStyleDeclaration, square, 10, 20, 100, 30)
    expect(vi.mocked(square.fillRect)).toHaveBeenCalledOnce()
    // 内核不支持 roundRect 时也只能画直角
    const legacy = recorder()
    Reflect.deleteProperty(legacy, 'roundRect')
    paintBackground(style, legacy, 10, 20, 100, 30)
    expect(vi.mocked(legacy.fillRect).mock.calls).toEqual([[10, 20, 100, 30]])
  })
  it('keeps normal text exports and requires a font for image mode', async () => {
    expect(await collectHeadingPngs('<h1>标题</h1>', {}, { fonts: [] })).toEqual([])
    await expect(collectHeadingPngs('<h1>标题</h1>', { enabled: true }, { fonts: [] })).rejects.toThrow('请选择标题使用的本机字体')
  })
})
