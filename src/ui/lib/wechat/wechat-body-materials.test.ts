import { expect, it } from 'vitest'
import { exportWechatHtmlFromJson } from './wechat-export'
import { getWeChatTheme } from './wechat-themes'
import { docFromMarkdown } from '../content-model'
import { blockAnchor, resolveBodyMaterials } from './body-materials'
import type { BodyMaterial } from '../../../body-materials'

const GIF = 'https://mmbiz.qpic.cn/mmbiz_gif/abc/640?wx_fmt=gif&wxfrom=5&wx_lazy=1'
const LOCAL_IMAGE = '/creation-image/local.png'
const doc = docFromMarkdown(`第一段。\n\n![插图](${LOCAL_IMAGE})\n\n第三段。`)
const blocks = (doc.content as Record<string, unknown>[] | undefined) ?? []
const material = (id: string, index: number, side: BodyMaterial['side'] = 'after'): BodyMaterial => ({
  id, media_id: `media-${id}`, url: GIF, name: `${id}.gif`, side, anchor: blockAnchor(blocks[index]), index,
})
const render = (materials: BodyMaterial[]) => exportWechatHtmlFromJson(doc, getWeChatTheme('wechat-green'), undefined, {
  bodyMaterials: resolveBodyMaterials(blocks, materials).insertions,
  // 文稿里的图片照常被解析改写；素材的地址是最终地址，不能被它碰到。
  resolveImage: src => src === LOCAL_IMAGE ? 'data:image/png;base64,LOCAL' : `data:image/png;base64,${src}`,
})
/** 顶层块一览：图片块记成「图:名称」，其余记文字。 */
const outline = (html: string) => [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('body > section > section')]
  .map(section => {
    const image = section.querySelector('img')
    return image ? `图:${image.alt}` : section.textContent
  })

it('素材作为独立的一块紧挨锚点段落，微信图床地址和名称原样写进图片', () => {
  const html = render([material('动图', 0)])
  expect(outline(html)).toEqual(['第一段。', '图:动图.gif', '图:插图', '第三段。'])
  const image = new DOMParser().parseFromString(html, 'text/html').querySelector('img[alt="动图.gif"]')!
  expect(image.getAttribute('src')).toBe(GIF)
})

it('素材可以排在段落前面和文章末尾，同一段落的多条按加入顺序', () => {
  expect(outline(render([material('动图', 2, 'before')]))).toEqual(['第一段。', '图:插图', '图:动图.gif', '第三段。'])
  expect(outline(render([material('文末', 2)]))).toEqual(['第一段。', '图:插图', '第三段。', '图:文末.gif'])
  expect(outline(render([material('一', 0), material('二', 0)]))).toEqual(['第一段。', '图:一.gif', '图:二.gif', '图:插图', '第三段。'])
})

it('位置失效的素材不输出，没有素材时导出结果和以前一样', () => {
  expect(outline(render([]))).toEqual(['第一段。', '图:插图', '第三段。'])
  const lost = material('失效', 0)
  lost.anchor = '已经被删掉的段落'
  expect(outline(render([lost]))).toEqual(['第一段。', '图:插图', '第三段。'])
})

it('素材块和文稿里的图片块套同一个外壳，吃到同一套主题图片样式', () => {
  const sections = [...new DOMParser().parseFromString(render([material('动图', 0)]), 'text/html').querySelectorAll('body > section > section')]
  const shape = (section: Element) => section.outerHTML.replace(/src="[^"]*"/u, 'src=""').replace(/alt="[^"]*"/u, 'alt=""')
  expect(shape(sections[1])).toBe(shape(sections[2]))
})
