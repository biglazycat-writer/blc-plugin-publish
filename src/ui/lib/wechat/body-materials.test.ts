import { expect, it } from 'vitest'
import { blockAnchor, bodyMaterialLayout, resolveBodyMaterials, type BodyLayoutEntry } from './body-materials'
import type { BodyMaterial } from '../../../body-materials'

type Block = Record<string, unknown>
const paragraph = (text: string): Block => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const image: Block = { type: 'image', attrs: { src: '/creation-image/a.png', alt: '插图' } }
const GIF = 'https://mmbiz.qpic.cn/mmbiz_gif/abc/640?wx_fmt=gif'
/** 按真实流程构造一条素材：锚点就是插入时那个块算出来的文字。 */
const material = (id: string, blocks: readonly Block[], index: number, side: BodyMaterial['side'] = 'after'): BodyMaterial => ({
  id, media_id: `media-${id}`, url: GIF, name: `${id}.gif`, side, anchor: blockAnchor(blocks[index]), index,
})
const describe = (entry: BodyLayoutEntry) => entry.kind === 'block' ? `块${entry.index}` : entry.material.id

it('锚点取块内全部文字：行内格式不参与，空白折叠成一个空格', () => {
  expect(blockAnchor(paragraph('第二段。'))).toBe('第二段。')
  expect(blockAnchor({ type: 'paragraph', content: [{ type: 'text', text: '加粗', marks: [{ type: 'bold' }] }, { type: 'text', text: '之后' }] })).toBe('加粗之后')
  expect(blockAnchor(paragraph('  换行\n\n  与空格  '))).toBe('换行 与空格')
  // 图片、表格这类没有文字的块锚点为空，只能按下标对位
  expect(blockAnchor(image)).toBe('')
  expect(blockAnchor(undefined)).toBe('')
})

it('锚点只取前 120 个字，按字截断，不会切出半个 emoji', () => {
  const anchor = blockAnchor(paragraph('猫'.repeat(118) + '🐱尾巴'))
  expect(Array.from(anchor)).toHaveLength(120)
  expect(anchor).toBe('猫'.repeat(118) + '🐱尾')
})

it('素材排在锚点块的前面或后面，同一侧的多条按加入顺序', () => {
  const blocks = [paragraph('一'), paragraph('二'), paragraph('三')]
  const { insertions, lost } = resolveBodyMaterials(blocks, [
    material('后一', blocks, 1), material('前', blocks, 1, 'before'), material('后二', blocks, 1),
  ])
  expect(lost.size).toBe(0)
  expect(bodyMaterialLayout(blocks.length, insertions).map(describe)).toEqual(['块0', '前', '块1', '后一', '后二', '块2'])
  // 排在最后一块后面的素材落在文末
  expect(bodyMaterialLayout(blocks.length, resolveBodyMaterials(blocks, [material('文末', blocks, 2)]).insertions).map(describe))
    .toEqual(['块0', '块1', '块2', '文末'])
})

it('前面增删段落后仍按段落文字对位', () => {
  const before = [paragraph('一'), paragraph('二'), paragraph('三')]
  const saved = material('动图', before, 1)
  expect(resolveBodyMaterials([paragraph('新'), paragraph('新增'), ...before], [saved]).insertions).toEqual([{ ...saved, block: 3 }])
  expect(resolveBodyMaterials([before[1], before[2]], [saved]).insertions).toEqual([{ ...saved, block: 0 }])
  // 锚点范围之外续写不影响对位
  expect(resolveBodyMaterials([before[0], paragraph('二，后面续写了一大段'), before[2]], [saved]).insertions[0].block).toBe(1)
})

it('锚点范围内的段落末尾被改过，退到前 24 个字再找一次', () => {
  // 40 个字的段落，改写后前 30 个字没动
  const saved = material('长段', [paragraph('零一二三四五六七八九'.repeat(4))], 0)
  const edited = '零一二三四五六七八九'.repeat(3) + '后面改成了别的'
  expect(resolveBodyMaterials([paragraph(edited)], [saved])).toEqual({ insertions: [{ ...saved, block: 0 }], lost: new Set() })
  // 前 24 个字里改了就对不上
  expect(resolveBodyMaterials([paragraph('开头改掉了' + edited.slice(5))], [saved]).lost).toEqual(new Set(['长段']))
})

it('不足 24 个字的短段落没有可退的余量：开头改了就算失效', () => {
  const saved = material('短段', [paragraph('一句话的段落')], 0)
  expect(resolveBodyMaterials([paragraph('一句话的段落，续写')], [saved]).lost.size).toBe(0)
  expect(resolveBodyMaterials([paragraph('改过的一句话的段落')], [saved]).lost).toEqual(new Set(['短段']))
})

it('重复段落取离原下标最近的一个，而不是第一个', () => {
  const blocks = [paragraph('同一段'), paragraph('同一段'), paragraph('别的'), paragraph('同一段')]
  const { insertions } = resolveBodyMaterials(blocks, [material('首', blocks, 0), material('末', blocks, 3), material('中', blocks, 2)])
  expect(insertions.map(insertion => [insertion.id, insertion.block])).toEqual([['首', 0], ['末', 3], ['中', 2]])
  // 前面又多了一段，两个候选距离相同，取靠前的那个
  expect(resolveBodyMaterials([paragraph('新的'), ...blocks], [material('末', blocks, 3)]).insertions[0].block).toBe(2)
})

it('没有文字的块只按下标对位，下标越界或段落找不到就算失效', () => {
  const blocks = [paragraph('一'), image, paragraph('三')]
  const besideImage = material('贴图', blocks, 1)
  expect(besideImage.anchor).toBe('')
  // 前面加了段落：没有文字可对，仍停在第 2 块的位置
  expect(resolveBodyMaterials([paragraph('新'), ...blocks], [besideImage]).insertions[0].block).toBe(1)
  const gone = material('没了', blocks, 0)
  const kept = material('还在', blocks, 2)
  expect(resolveBodyMaterials([paragraph('别的'), blocks[2]], [{ ...besideImage, index: 5 }, gone, kept])).toEqual({
    insertions: [{ ...kept, block: 1 }], lost: new Set(['贴图', '没了']),
  })
})
