import { describe, expect, it } from 'vitest'
import { exportWechatHtmlFromJson } from './wechat-export'
import { getWeChatTheme } from './wechat-themes'
import { docFromMarkdown } from '../content-model'

/**
 * 行内格式必须落在语义标签上。
 *
 * 公众号的草稿编辑器会把贴进去的 HTML 先收进它自己的格式模型再重画，只认
 * strong / em / u / s 这类标签；`<span style="font-weight:700">` 会被抹平 ——
 * 表现就是「预览里有粗体斜体，公众号里没有」。语义标签在浏览器里等价，
 * 预览、复制、发草稿三处因此长得一样。
 */
const html = exportWechatHtmlFromJson(
  docFromMarkdown('**粗** 与 *斜* 与 ***粗斜*** 与 <u>下</u> 与 ~~删~~，还有 `码`。'),
  getWeChatTheme('wechat-green'),
)
const parse = (source: string) => new DOMParser().parseFromString(source, 'text/html')
const body = parse(html)

describe('公众号行内格式', () => {
  it('加粗和斜体走 strong / em，不再依赖 span 上的 font-weight', () => {
    expect(body.querySelector('strong')?.textContent).toBe('粗')
    expect(body.querySelector('strong')?.style.fontWeight).toBe('700')
    expect(body.querySelector('em')?.textContent).toBe('斜')
    // 任何 span 都不该再自带 font-weight / font-style：公众号不认。
    expect(body.querySelector('span[style*="font-weight"]')).toBeNull()
    expect(body.querySelector('span[style*="font-style"]')).toBeNull()
  })

  it('粗体加斜体是 strong 套 em，且没有多余的星号', () => {
    const both = body.querySelector('strong > em')
    expect(both?.textContent).toBe('粗斜')
    expect(body.body.textContent).not.toContain('*')
  })

  it('下划线和删除线走 u / s', () => {
    expect(body.querySelector('u')?.textContent).toBe('下')
    expect(body.querySelector('s')?.textContent).toBe('删')
  })

  it('行内代码仍然是 code，主题配色不受影响', () => {
    expect(body.querySelector('code')?.textContent).toBe('码')
  })

  it('字号和颜色这类只能靠样式的格式继续留在 span 上', () => {
    const doc = {
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [{
          type: 'text',
          text: '彩色',
          marks: [{ type: 'textStyle', attrs: { color: '#ff0000', fontSize: '18px' } }],
        }],
      }],
    }
    const rendered = parse(exportWechatHtmlFromJson(doc, getWeChatTheme('wechat-green')))
    const span = rendered.querySelector('p span:not([leaf])') as HTMLElement
    // 公众号只认它自己的调色板，非白名单颜色统一落到 #333333（mapColor）。
    expect(span.style.color).toBe('rgb(51, 51, 51)')
    expect(span.style.fontSize).toBe('18px')
  })
})

/**
 * 上标 / 下标。
 *
 * `<span style="vertical-align:super">` 在公众号里会被抹成普通行内文字，字号也不缩，
 * 作者看到的就是「上标没生效」。改成 `<sup>` / `<sub>` 之后公众号和浏览器都认，
 * 样式里的 vertical-align + font-size 只是双保险。
 */
describe('公众号上标与下标', () => {
  const render = (source: string) =>
    parse(exportWechatHtmlFromJson(docFromMarkdown(source), getWeChatTheme('wechat-green')))

  it('^x^ 与 ~x~ 分别落在 sup / sub 上', () => {
    const rendered = render('H^2^O 与 a~n~')
    expect(rendered.querySelector('sup')?.textContent).toBe('2')
    expect(rendered.querySelector('sub')?.textContent).toBe('n')
    expect(rendered.body.textContent).toBe('H2O 与 an')
  })

  it('sup / sub 自带缩字号和 line-height:0，不撑开 1.9 的行距', () => {
    const rendered = render('H^2^O 与 a~n~')
    const sup = rendered.querySelector('sup') as HTMLElement
    const sub = rendered.querySelector('sub') as HTMLElement
    expect(sup.style.verticalAlign).toBe('super')
    expect(sup.style.fontSize).toBe('0.75em')
    expect(sup.style.lineHeight).toBe('0')
    expect(sub.style.verticalAlign).toBe('sub')
    expect(sub.style.fontSize).toBe('0.75em')
    expect(sub.style.lineHeight).toBe('0')
  })

  it('上标 / 下标用强调色，和正文颜色分开', () => {
    const rendered = render('H^2^O 与 a~n~')
    // 清绿分节的强调色是 #16836d，正文（导出根节点的继承色）是 #30353b。
    const bodyColor = (rendered.querySelector('section') as HTMLElement).style.color
    expect(bodyColor).toBe('rgb(48, 53, 59)')
    expect((rendered.querySelector('sup') as HTMLElement).style.color).toBe('rgb(22, 131, 109)')
    expect((rendered.querySelector('sub') as HTMLElement).style.color).toBe('rgb(22, 131, 109)')
    expect(bodyColor).not.toBe('rgb(22, 131, 109)')
  })

  it('灰度主题的上标比正文浅一档，而不是和正文同色', () => {
    const rendered = parse(exportWechatHtmlFromJson(
      docFromMarkdown('H^2^O'),
      getWeChatTheme('wechat-monochrome'),
    ))
    const sup = rendered.querySelector('sup') as HTMLElement
    const p = rendered.querySelector('p') as HTMLElement
    expect(sup.style.color).toBe('rgb(118, 118, 118)')
    expect(p.style.color).toBe('rgb(74, 74, 74)')
  })

  it('作者给上标单独设过颜色时，以作者的为准', () => {
    const rendered = parse(exportWechatHtmlFromJson(
      {
        type: 'doc',
        content: [{
          type: 'paragraph',
          content: [{
            type: 'text',
            text: '2',
            marks: [
              { type: 'superscript' },
              { type: 'textStyle', attrs: { color: '#ff0000' } },
            ],
          }],
        }],
      },
      getWeChatTheme('wechat-green'),
    ))
    // 内层的 span 比 sup 更靠内，样式上覆盖 sup 的颜色（#ff0000 不在公众号调色板里，
    // 会被 mapColor 收成 #333333）。
    const inner = rendered.querySelector('sup span:not([leaf])') as HTMLElement
    expect(inner.style.color).toBe('rgb(51, 51, 51)')
  })

  it('上下标可以和加粗叠加，标签是套着的而不是二选一', () => {
    const rendered = render('**H^2^O**')
    // 包裹顺序是 sup 在外、strong 在内（先套语义标签，再套上下标）。
    expect(rendered.querySelector('sup strong')?.textContent).toBe('2')
  })

  it('~~删除线~~、路径里的 ~ 和 10~20 不会被当成下标', () => {
    const rendered = render('~~删~~、~/notes、10~20')
    expect(rendered.querySelector('sub')).toBeNull()
    expect(rendered.querySelector('s')?.textContent).toBe('删')
    expect(rendered.body.textContent).toBe('删、~/notes、10~20')
  })
})

/**
 * 行内图标（插入 → 图标）在编辑器里是内联 SVG，公众号既不认 SVG 也不认 data: 图片。
 * 以前这类节点被整块丢掉，作者看到的就是「编辑器里有图标，公众号里没有」。
 */
describe('公众号行内图标与标签', () => {
  const render = (content: unknown[]) =>
    parse(exportWechatHtmlFromJson(
      { type: 'doc', content: [{ type: 'paragraph', content }] },
      getWeChatTheme('wechat-green'),
    ))

  it('行内图标退化成符号本身，保留图标颜色', () => {
    const rendered = render([
      { type: 'text', text: '安装并启用 ' },
      { type: 'inlineIcon', attrs: { iconId: 'heart', label: '爱心', symbol: '♥', color: '#cc0000' } },
      { type: 'inlineIcon', attrs: { iconId: 'bulb', label: '灯泡', symbol: '💡', color: '#faad14' } },
    ])
    expect(rendered.body.textContent).toBe('安装并启用 ♥💡')
    const icon = rendered.querySelector('p span:not([leaf])') as HTMLElement
    expect(icon.style.color).toBe('rgb(204, 0, 0)')
  })

  it('行内标签退化成 #标签，不再整段消失', () => {
    const rendered = render([
      { type: 'text', text: '分类 ' },
      { type: 'inlineTag', attrs: { name: '写作/小说' } },
    ])
    expect(rendered.body.textContent).toBe('分类 #写作/小说')
  })
})
