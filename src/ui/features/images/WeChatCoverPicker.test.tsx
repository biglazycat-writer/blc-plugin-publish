import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WeChatCoverPicker } from './WeChatCoverPicker'

const bridge = vi.hoisted(() => ({ list: vi.fn(), listMaterials: vi.fn(), readImage: vi.fn(), preview: vi.fn(), close: vi.fn(), pick: vi.fn() }))
vi.mock('../../bridge/publishing-api', () => ({
  sdk: { images: { list: bridge.list } }, readImage: bridge.readImage,
  publishingApi: { listWeChatMPMaterial: bridge.listMaterials },
}))
vi.mock('./image-preview', () => ({ imagePreview: bridge.preview }))
vi.mock('react-i18next', async () => {
  const { default: { wechatPublish } } = await import('../../i18n/zh-CN/writing.json')
  return { useTranslation: () => ({ t: (key: string) => wechatPublish[key.replace('wechatPublish.', '') as keyof typeof wechatPublish] ?? key }) }
})

let root: Root, element: HTMLDivElement
const image = (id: string, name = id) => ({ id, name, src: `/creation-image/${id}.png`, width: 1200, height: 800 })
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.clearAllMocks()
  bridge.list.mockResolvedValue({ items: [image('cat', '猫咪封面'), image('dog', '狗狗封面')], total: 2 })
  bridge.readImage.mockImplementation(async src => src.startsWith('data:') ? src : `data:image/png;base64,original-${src}`)
  bridge.preview.mockResolvedValue({ url: 'data:image/png;base64,preview', width: 1200, height: 800 })
  bridge.listMaterials.mockResolvedValue({ items: [{ media_id: 'remote', name: '微信封面', url: 'https://mmbiz.qpic.cn/cover.png' }], total_count: 1 })
  vi.stubGlobal('Image', class {
    naturalWidth = 1200
    naturalHeight = 800
    onload: (() => void) | null = null
    set src(_value: string) { queueMicrotask(() => this.onload?.()) }
  })
  if (!HTMLDialogElement.prototype.showModal) {
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value(this: HTMLDialogElement) { this.open = true } })
    Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value(this: HTMLDialogElement) { this.open = false } })
  }
  element = document.createElement('div'); document.body.append(element); root = createRoot(element)
})
afterEach(async () => { await act(async () => root.unmount()); element.remove(); vi.unstubAllGlobals(); vi.useRealTimers() })
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('.coverPickerDialog button')]
const button = (text: string) => buttons().find(button => button.textContent?.trim() === text)!
const card = (name: string) => buttons().find(button => button.getAttribute('aria-label') === `预览 ${name}`)!
async function mount(open = true, articleImages?: { src: string; name: string }[]) {
  await act(async () => root.render(open ? <WeChatCoverPicker current={{ src: '', mediaID: '', ratio: '2.35_1', framing: {}, rotation: 0 }}
    articleImages={articleImages} onPick={bridge.pick} onClose={bridge.close} /> : null))
}
async function click(target: HTMLElement) { await act(async () => target.click()) }
async function search(value: string) {
  await act(async () => {
    const input = document.querySelector<HTMLInputElement>('input[type=search]')!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 280)) })
}
async function scrollToEnd() {
  const node = document.querySelector<HTMLElement>('.coverPickerScroll')!
  Object.defineProperty(node, 'clientHeight', { value: 400, configurable: true })
  Object.defineProperty(node, 'scrollHeight', { value: 1200, configurable: true })
  node.scrollTop = 760
  await act(async () => {
    node.dispatchEvent(new Event('scroll'))
    await new Promise(resolve => setTimeout(resolve, 40))
  })
}
async function upload(file: File) {
  await act(async () => {
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await new Promise(resolve => setTimeout(resolve, 20))
  })
}

describe('cover image picker', () => {
  it('mounts a gallery on the body and applies the original image only after confirmation', async () => {
    await mount()
    const dialog = document.querySelector('[role=dialog]')!
    expect(element.contains(dialog)).toBe(false)
    expect(document.querySelectorAll('.coverPickerThumb img')).toHaveLength(2)
    expect(button('使用此封面').disabled).toBe(true)
    await click(card('猫咪封面'))
    expect(card('猫咪封面').getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector('.coverEditImage img')?.getAttribute('alt')).toBe('猫咪封面')
    expect(document.querySelector('.coverEditSelection')).toBeTruthy()
    expect(bridge.pick).not.toHaveBeenCalled()
    bridge.readImage.mockClear()
    await click(button('使用此封面'))
    expect(bridge.readImage).not.toHaveBeenCalled()
    expect(bridge.pick).toHaveBeenCalledWith({ src: 'data:image/png;base64,original-/creation-image/cat.png', mediaID: '', ratio: '2.35_1', framing: {}, rotation: 0 })
    expect(bridge.close).toHaveBeenCalledOnce()
  })

  it('appends the next page when the gallery is scrolled to the end', async () => {
    bridge.list.mockResolvedValueOnce({ items: [image('cat', '猫咪封面')], total: 2 })
    await mount()
    expect(bridge.list).toHaveBeenCalledWith({ query: '', offset: 0, limit: 12 })
    // Nothing loads on a short, unscrolled page.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)) })
    expect(bridge.list).toHaveBeenCalledTimes(1)
    bridge.list.mockResolvedValueOnce({ items: [image('dog', '狗狗封面')], total: 2 })
    await scrollToEnd()
    expect(bridge.list).toHaveBeenLastCalledWith({ query: '', offset: 1, limit: 12 })
    expect(document.querySelectorAll('.coverPickerCard')).toHaveLength(2)
    expect(button('加载更多')).toBeUndefined()
    bridge.list.mockResolvedValueOnce({ items: [image('cat', '猫咪封面')], total: 1 })
    await search(' 猫咪 ')
    expect(bridge.list).toHaveBeenLastCalledWith({ query: '猫咪', offset: 0, limit: 12 })
    expect(document.querySelectorAll('.coverPickerCard')).toHaveLength(1)
    expect(card('狗狗封面')).toBeUndefined()
  })

  it('does not request the same page twice while it is still loading', async () => {
    bridge.list.mockResolvedValueOnce({ items: [image('cat', '猫咪封面')], total: 3 })
    await mount()
    let finish!: (page: unknown) => void
    bridge.list.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    await scrollToEnd()
    await scrollToEnd()
    await scrollToEnd()
    expect(bridge.list).toHaveBeenCalledTimes(2)
    // Any further page is empty, so the duplicate guard is what keeps this at 2.
    bridge.list.mockResolvedValue({ items: [], total: 3 })
    await act(async () => finish({ items: [image('dog', '狗狗封面')], total: 3 }))
    expect(document.querySelectorAll('.coverPickerCard')).toHaveLength(2)
  })

  it('shows article images first and deduplicates them in workspace results', async () => {
    const images = [
      { src: '/creation-image/cat.png', name: '文章里的猫咪' },
      { src: '/workasset/diagram.png', name: '文章插图' },
    ]
    await mount(true, images)
    const group = document.querySelector('.coverPickerArticle')!
    expect(group.querySelector('h3')?.textContent).toBe('当前文章')
    expect([...document.querySelectorAll('.coverPickerCard')].map(item => item.getAttribute('aria-label')))
      .toEqual(['预览 文章里的猫咪', '预览 文章插图', '预览 狗狗封面'])
    expect(bridge.readImage.mock.calls.filter(([src]) => src === images[0].src)).toHaveLength(1)
    bridge.list.mockResolvedValueOnce({ items: [], total: 0 })
    await search('插图')
    expect(document.querySelectorAll('.coverPickerCard')).toHaveLength(1)
    await click(card('文章插图'))
    await click(button('使用此封面'))
    expect(bridge.pick).toHaveBeenCalledWith(expect.objectContaining({ src: 'data:image/png;base64,original-/workasset/diagram.png' }))
  })

  it('ignores a stale response when a search changes before loading finishes', async () => {
    let finish!: (page: unknown) => void
    bridge.list.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    await mount()
    bridge.list.mockResolvedValueOnce({ items: [image('dog', '狗狗封面')], total: 1 })
    await search('狗狗')
    await act(async () => finish({ items: [image('cat', '猫咪封面')], total: 1 }))
    expect(card('狗狗封面')).toBeTruthy()
    expect(card('猫咪封面')).toBeUndefined()
  })

  it('shows empty results and recovers from a list failure', async () => {
    bridge.list.mockRejectedValueOnce(new Error('图片库暂时不可用'))
    await mount()
    expect(document.querySelector('[role=alert]')?.textContent).toContain('图片库暂时不可用')
    bridge.list.mockResolvedValueOnce({ items: [], total: 0 })
    await click(button('重试'))
    expect(document.querySelector('[role=alert]')).toBeNull()
    expect(document.body.textContent).toContain('工作区图片库暂无图片')
    bridge.list.mockResolvedValueOnce({ items: [], total: 0 })
    await search('不存在')
    expect(document.body.textContent).toContain('没有匹配的图片')
  })

  it('displays unreadable images and retries loading the original in the editor', async () => {
    bridge.readImage.mockRejectedValueOnce(new Error('图片已删除'))
    await mount()
    expect(card('猫咪封面').disabled).toBe(true)
    expect(card('猫咪封面').textContent).toContain('图片无法读取')
    bridge.readImage.mockRejectedValueOnce(new Error('原图读取失败'))
    await click(card('狗狗封面'))
    expect(document.querySelector('[role=alert]')?.textContent).toContain('原图读取失败')
    expect(bridge.pick).not.toHaveBeenCalled()
    expect(bridge.close).not.toHaveBeenCalled()
    expect(button('使用此封面').disabled).toBe(true)
    await click(button('重试'))
    expect(button('使用此封面').disabled).toBe(false)
  })

  it('previews local uploads before applying them and rejects invalid or oversized files', async () => {
    await mount()
    await upload(new File(['hello'], 'notes.txt', { type: 'text/plain' }))
    expect(document.querySelector('[role=alert]')?.textContent).toContain('请选择图片文件')
    const large = new File(['image'], 'large.png', { type: 'image/png' })
    Object.defineProperty(large, 'size', { value: 21 * 1048576 })
    await upload(large)
    expect(document.querySelector('[role=alert]')?.textContent).toContain('20 MiB')
    await upload(new File(['image'], 'cover.png', { type: 'image/png' }))
    expect(document.querySelector('.coverEditImage img')?.getAttribute('alt')).toBe('cover.png')
    expect(bridge.pick).not.toHaveBeenCalled()
    await click(button('使用此封面'))
    expect(bridge.pick).toHaveBeenCalledWith(expect.objectContaining({ src: 'data:image/png;base64,aW1hZ2U=', mediaID: '' }))
  })

  it('switches sources within the same dialog and applies rotation for a WeChat material', async () => {
    await mount()
    const dialog = document.querySelector('dialog')
    expect(bridge.listMaterials).not.toHaveBeenCalled()
    await click(button('微信素材库'))
    expect(bridge.listMaterials).toHaveBeenCalledWith(0, 20)
    await click(card('微信封面'))
    await click(button('旋转 90°'))
    expect(document.querySelector<HTMLImageElement>('.coverEditImage img')?.style.transform).toContain('rotate(90deg)')
    await click(button('工作区图片库'))
    expect(document.querySelector('dialog')).toBe(dialog)
    expect(bridge.list).toHaveBeenCalledOnce()
    expect(document.querySelector('.coverEditImage img')?.getAttribute('alt')).toBe('微信封面')
    await click(button('使用此封面'))
    expect(bridge.pick).toHaveBeenCalledWith(expect.objectContaining({ mediaID: 'remote', rotation: 90 }))
  })

  it('moves the crop on the full image and commits the resulting framing', async () => {
    await mount()
    await click(card('猫咪封面'))
    const crop = document.querySelector<HTMLButtonElement>('.coverEditSelection')!
    crop.setPointerCapture = vi.fn()
    vi.spyOn(document.querySelector('.coverEditImage')!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 400))
    await act(async () => {
      crop.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, clientX: 300, clientY: 200 }))
      crop.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: 300, clientY: 240 }))
    })
    expect(crop.setPointerCapture).toHaveBeenCalledWith(1)
    await click(button('使用此封面'))
    expect(bridge.pick).toHaveBeenCalledWith(expect.objectContaining({ framing: { '2.35_1': { x: .5, y: .6, zoom: 1 } } }))
  })

  it('switches between two crop previews and retains each framing', async () => {
    await mount()
    await click(card('猫咪封面'))
    expect(document.querySelector('.coverWorkbenchEditor select')).toBeNull()
    const ratios = [...document.querySelectorAll<HTMLButtonElement>('[aria-label="封面裁剪比例"] button')]
    expect(ratios.map(item => item.textContent)).toEqual(['横图 · 2.35:1', '方图 · 1:1'])
    const [landscape, square] = ratios
    const frame = () => document.querySelector<HTMLElement>('.coverEditFrame')!
    const resize = async (factor: number) => {
      const image = document.querySelector('.coverEditImage')!
      vi.spyOn(image, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 400))
      const handle = frame().querySelector<HTMLButtonElement>('[data-corner=se]')!
      handle.setPointerCapture = vi.fn()
      const { width, height } = frame().style
      await act(async () => {
        handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }))
        handle.dispatchEvent(new PointerEvent('pointermove', {
          bubbles: true, pointerId: 1,
          clientX: parseFloat(width) * 6 * (factor - 1), clientY: parseFloat(height) * 4 * (factor - 1),
        }))
        handle.dispatchEvent(new PointerEvent('lostpointercapture', { bubbles: true, pointerId: 1 }))
      })
      expect(handle.setPointerCapture).toHaveBeenCalledWith(1)
    }
    await resize(0.5)
    expect(parseFloat(frame().style.width)).toBeCloseTo(50)
    await click(square)
    expect(square.getAttribute('aria-pressed')).toBe('true')
    expect(parseFloat(frame().style.height)).toBeCloseTo(100)
    await resize(2 / 3)
    await click(landscape)
    expect(parseFloat(frame().style.width)).toBeCloseTo(50)
    await click(square)
    expect(parseFloat(frame().style.height)).toBeCloseTo(200 / 3)
    const canvas = document.querySelector('.coverEditStage')
    await click(button('成品预览'))
    expect(document.querySelector('.coverEditStage')).toBe(canvas)
    expect(canvas?.querySelector('.coverEditImage[data-preview=true] img')?.getAttribute('alt')).toBe('成品预览')
    expect(canvas?.querySelector('.coverEditFrame')).toBeNull()
    await click(button('返回裁剪'))
    expect(parseFloat(frame().style.height)).toBeCloseTo(200 / 3)
    await click(button('使用此封面'))
    expect(bridge.pick).toHaveBeenCalledWith({
      src: 'data:image/png;base64,original-/creation-image/cat.png', mediaID: '', ratio: '1_1', rotation: 0,
      framing: {
        '2.35_1': expect.objectContaining({ zoom: expect.closeTo(2) }),
        '1_1': expect.objectContaining({ zoom: expect.closeTo(1.5) }),
      },
    })
  })

  it('limits preview reads so a page of images cannot fill the plugin bridge', async () => {
    bridge.list.mockResolvedValueOnce({ items: Array.from({ length: 12 }, (_, i) => image(String(i))), total: 12 })
    let active = 0, maximum = 0
    bridge.readImage.mockImplementation(async () => {
      active++; maximum = Math.max(maximum, active)
      await new Promise(resolve => setTimeout(resolve, 5)); active--
      return 'data:image/png;base64,image'
    })
    await mount()
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 60)) })
    expect(maximum).toBeLessThanOrEqual(3)
    expect(document.querySelectorAll('.coverPickerThumb img')).toHaveLength(12)
  })

  it('cancels without changing the cover, resets on reopen, and restores the original focus', async () => {
    const previous = document.createElement('button'); document.body.append(previous); previous.focus()
    try {
      await mount()
      await click(card('猫咪封面'))
      await click(button('取消'))
      expect(bridge.pick).not.toHaveBeenCalled()
      await mount(false)
      expect(document.activeElement).toBe(previous)
      await mount()
      expect(button('使用此封面').disabled).toBe(true)
      expect(document.querySelectorAll('.coverPickerCard[aria-pressed=true]')).toHaveLength(0)
      await act(async () => document.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true, bubbles: true })))
      expect(bridge.close).toHaveBeenCalledTimes(2)
    } finally { previous.remove() }
  })
})
