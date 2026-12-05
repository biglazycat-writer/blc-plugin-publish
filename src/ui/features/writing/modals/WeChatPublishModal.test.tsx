import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WeChatPublishModal } from './WeChatPublishModal'
import previewShell from '../../../lib/wechat/wechat-preview.htm?raw'
import type { WeChatMPMaterial } from '../../../types/models'

const calls = vi.hoisted(() => ({
  readChapterIcons: vi.fn(async () => ({ icons: [] as {id:string;name:string;dataUrl:string;width:number;height:number}[], revision: 'initial' })),
  saveChapterIcons: vi.fn(async (_icons: unknown[], _revision: string) => ({ saved: true })),
  copyWeChatHtml: vi.fn(),
  // app_id 让素材库认定账号已连接，正文素材的用例要列出素材。
  getWeChatMPConfig: vi.fn(async () => ({ app_id: 'wx-one', secret_configured: true, account_name: '大懒猫创作', authors: [] as string[], default_author: '' })),
  listWeChatMPMaterial: vi.fn(async () => ({ items: [] as WeChatMPMaterial[], total_count: 0 })),
  getMaterialCounts: vi.fn(async () => ({ image: 1, voice: 0, video: 0 })),
  readMaterial: vi.fn(async () => ({ blob: new Blob(['gif'], { type: 'image/gif' }) })),
  readImageAsDataURL: vi.fn(async (src: string) => src.startsWith('data:') ? src : 'data:image/png;base64,fixture'),
  listImages: vi.fn(async () => ({ items: [], total: 0 })),
  listSystemFonts: vi.fn(async () => ['宋体', 'Microsoft YaHei']),
  readFavoriteFonts: vi.fn(async () => [] as string[]),
  saveFavoriteFonts: vi.fn(async (_fonts: string[]) => undefined),
  collectHeadingPngs: vi.fn(async (_html: string, _settings: unknown, _options: unknown) => [] as unknown[]),
  schedulePublication: vi.fn(async (_draft: { content: string }, at: string) => ({ id: 'plan', state: 'queued', at })),
  listPublications: vi.fn(async () => []),
  cancelPublication: vi.fn(async (id: string) => ({ id, state: 'cancelled' })),
  createWeChatMPDraft: vi.fn(async (_draft: { title: string; author: string; content: string; images?: { placeholder: string; data_url: string }[] }) => ({
    failed_images: 0, media_id: 'mock-draft', message: 'ok',
  })),
}))
vi.mock('../../../bridge/publishing-api', () => ({
  publishingApi: calls, readImage: calls.readImageAsDataURL, sdk: { images: { list: calls.listImages } },
}))
vi.mock('../../../lib/wechat-html', async importOriginal => ({
  ...await importOriginal<typeof import('../../../lib/wechat-html')>(),
  copyWeChatHtml: calls.copyWeChatHtml,
}))
// 位图化要真实 canvas，jsdom 里跑不了；这里只替换采集步骤，applyHeadingPngs 保持真身。
vi.mock('../../../lib/wechat/heading-images', async importOriginal => ({
  ...await importOriginal<typeof import('../../../lib/wechat/heading-images')>(),
  collectHeadingPngs: calls.collectHeadingPngs,
}))
vi.mock('../../images/image-preview', () => ({
  imagePreview: async (url: string) => ({ url, width: 400, height: 200 }),
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

let root: Root
let element: HTMLDivElement
const nativeDialog = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
const nativeClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close')
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('Image', class {
    naturalWidth = 400
    naturalHeight = 200
    onload: (() => void) | null = null
    set src(_value: string) { queueMicrotask(() => this.onload?.()) }
  })
  vi.useFakeTimers()
  if (!nativeDialog) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true, value(this: HTMLDialogElement) { this.open = true },
  })
  if (!nativeClose) Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true, value(this: HTMLDialogElement) { this.open = false },
  })
  vi.clearAllMocks()
  localStorage.clear()
  element = document.createElement('div')
  document.body.append(element)
  root = createRoot(element)
})
afterEach(async () => {
  await act(async () => root.unmount())
  element.remove()
  if (!nativeDialog) Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  if (!nativeClose) Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function updatePreview() {
  // Parsing and export run on separate scheduled updates.
  for (let step = 0; step < 4; step++) {
    await act(async () => { await vi.advanceTimersByTimeAsync(100) })
  }
}

async function mountPreviewDocument(frame: HTMLIFrameElement) {
  expect(frame.getAttribute('src')).toMatch(/\/wechat-preview\.htm(?:\?.*)?$/)
  expect(frame.hasAttribute('srcdoc')).toBe(false)
  expect(frame.getAttribute('sandbox')).toBe('allow-same-origin')
  const preview = new DOMParser().parseFromString(previewShell, 'text/html')
  Object.defineProperty(frame, 'contentDocument', { configurable: true, value: preview })
  await act(async () => frame.dispatchEvent(new Event('load')))
  return preview
}

const GIF = 'https://mmbiz.qpic.cn/mmbiz_gif/abc/640?wx_fmt=gif'
const gifMaterial = { media_id: 'gif', name: '动图.gif', url: GIF, update_time: 1 }
/** 预览里从上到下的顶层块：图片块记地址，其余记文字。 */
const previewBlocks = (preview: Document) => [...preview.querySelectorAll<HTMLElement>('.wxArticleBody > section > section')]
  .map(block => block.querySelector('img')?.getAttribute('src') ?? block.textContent)
/** 在预览里的某个位置右键，返回这次事件和弹出来的菜单。 */
async function rightClick(target: Element) {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 80 })
  await act(async () => target.dispatchEvent(event))
  return { event, menu: element.querySelector<HTMLElement>('[role=menu]') }
}
const menuItems = (menu: HTMLElement) => [...menu.querySelectorAll('[role=menuitem]')].map(item => item.textContent)

it('uses the top bar through frame loading and source updates while retaining the displayed preview', async () => {
  const render = (markdownText: string, updating = false) => root.render(
    <WeChatPublishModal open title="公众号文章" markdownText={markdownText} updating={updating} />,
  )
  await act(async () => render('修改前的正文'))
  const bar = element.querySelector<HTMLElement>('.publisherLoadingBar')!
  expect(bar.getAttribute('role')).toBe('progressbar')
  await updatePreview()
  // 内容生成完仍需等待预览文档加载，进度条不能提前结束。
  expect(bar.dataset.loading).toBe('true')
  const frame = element.querySelector('iframe')!
  const preview = await mountPreviewDocument(frame)
  const body = preview.querySelector('.wxArticleBody')!
  expect(body.textContent).toBe('修改前的正文')
  expect(bar.dataset.loading).toBe('false')
  expect(bar.hasAttribute('role')).toBe(false)
  await act(async () => render('修改前的正文', true))
  expect(bar.dataset.loading).toBe('true')
  expect(body.textContent).toBe('修改前的正文')
  await act(async () => render('修改后的正文'))
  expect(bar.dataset.loading).toBe('true')
  expect(body.textContent).toBe('修改前的正文')
  await updatePreview()
  expect(element.querySelector('iframe')).toBe(frame)
  expect(preview.querySelector('.wxArticleBody')).toBe(body)
  expect(body.textContent).toBe('修改后的正文')
  expect(bar.dataset.loading).toBe('false')
})

it('puts the publish action right after the copy action in the preview bar', async () => {
  await act(async () => root.render(<WeChatPublishModal open title="公众号文章" markdownText="正文一段。" />))
  await updatePreview()
  const actions = element.querySelector('.wechatPreviewActions')!
  const labels = [...actions.querySelectorAll('button')].map(button => button.textContent?.trim())
  // 先复制排版正文，再发布到公众号：两个按钮同一组、紧挨着，发布靠右
  expect(labels).toEqual(['wechatPublish.copyHtml', 'wechatPublish.publish'])
  expect(actions.closest('.wechatPreviewBar')).not.toBeNull()
})

it('keeps the top bar active until article images finish loading', async () => {
  let finishImage!: (value: string) => void
  calls.readImageAsDataURL.mockReturnValueOnce(new Promise(resolve => { finishImage = resolve }))
  await act(async () => root.render(<WeChatPublishModal open title="图片文章" markdownText="正文\n\n![图片](/creation-image/loading.png)" />))
  const preview = await mountPreviewDocument(element.querySelector('iframe')!)
  await updatePreview()
  const bar = element.querySelector<HTMLElement>('.publisherLoadingBar')!
  expect(bar.dataset.loading).toBe('true')
  expect(element.querySelector<HTMLButtonElement>('.wechatPublishPrimary')?.disabled).toBe(true)
  await act(async () => finishImage('data:image/png;base64,fixture'))
  await updatePreview()
  expect(preview.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,fixture')
  expect(bar.dataset.loading).toBe('false')
  expect(element.querySelector<HTMLButtonElement>('.wechatPublishPrimary')?.disabled).toBe(false)
})

it.each([
  { mark: 'center-underline', label: 'wechatPublish.sectionMarkCenterUnderline', align: 'center' },
  { mark: 'bar', label: 'wechatPublish.sectionMarkBar', align: 'left' },
])('selects $mark and shares the saved style across preview, copy and draft', async ({ mark, label, align }) => {
  const changed = vi.fn()
  await act(async () => root.render(<WeChatPublishModal open markdownText={'开篇正文。\n\n# 第一节\n\n章节正文。\n\n## 子节\n\n子节正文。'}
    onDraftChange={changed} draft={{
      publishTitle: '居中标题文章', themeId: 'wechat-green',
      coverImage: 'https://mmbiz.qpic.cn/cover.png', coverMediaID: 'cover',
    }} />))
  await updatePreview()
  const frame = element.querySelector('iframe')!
  const preview = await mountPreviewDocument(frame)
  await updatePreview()
  expect(preview.querySelector('.wxArticleBody h1')?.textContent).toBe('01第一节')
  const options = element.querySelectorAll<HTMLButtonElement>('.wechatMarkOptions button')
  const selected = [...options].find(button => button.textContent === label)!
  expect(selected).toBeTruthy()
  await act(async () => selected.click())
  await updatePreview()
  expect(selected.getAttribute('aria-pressed')).toBe('true')
  expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ styleOverrides: { sectionMark: mark } }))
  const heading = preview.querySelector<HTMLElement>('.wxArticleBody h1')!
  expect(heading.textContent).toBe('第一节')
  expect(heading.style.textAlign).toBe(align)
  if (mark === 'bar') expect(heading.style.borderLeftWidth).toBe('4px')
  else expect((heading.firstElementChild as HTMLElement).style.borderBottomWidth).toBe('2px')
  expect(preview.querySelector('.wxArticleBody h2')?.textContent).toBe('子节')
  await act(async () => [...element.querySelectorAll('button')].find(button => button.textContent === 'wechatPublish.copyHtml')!.click())
  await act(async () => element.querySelector<HTMLButtonElement>('.wechatPublishPrimary')!.click())
  const [copied] = calls.copyWeChatHtml.mock.calls[0]
  expect(copied).toBe(preview.querySelector('.wxArticleBody')?.innerHTML)
  expect(calls.createWeChatMPDraft).toHaveBeenCalledWith(expect.objectContaining({ content: copied }))
  expect(new DOMParser().parseFromString(copied, 'text/html').querySelector('h1')?.style.textAlign).toBe(align)
  await act(async () => options[1].click())
  await updatePreview()
  expect(element.querySelector('iframe')).toBe(frame)
  expect(preview.querySelector('.wxArticleBody h1')?.textContent).toBe('01第一节')
  expect(preview.querySelector<HTMLElement>('.wxArticleBody h1')?.style.textAlign).not.toBe('center')
  expect(preview.querySelector<HTMLElement>('.wxArticleBody h1')?.style.borderLeftWidth).not.toBe('4px')
})

it('replaces existing heading numbers across preview, copy and draft and restores them when another mark is chosen', async () => {
  const markdownText = '开篇正文。\n\n# 8. **第一节**\n\n章节正文。\n\n# 二、第二节\n\n章节正文。\n\n## 1. 子节'
  await act(async () => root.render(<WeChatPublishModal open markdownText={markdownText} draft={{
    publishTitle: '章节编号文章', themeId: 'wechat-green',
    coverImage: 'https://mmbiz.qpic.cn/cover.png', coverMediaID: 'cover',
  }} />))
  await updatePreview()
  const frame = element.querySelector('iframe')!
  const preview = await mountPreviewDocument(frame)
  await updatePreview()
  const headings = () => [...preview.querySelectorAll('.wxArticleBody h1')].map(node => node.textContent)
  expect(headings()).toEqual(['01第一节', '02第二节'])
  expect(preview.querySelector('.wxArticleBody h2')?.textContent).toBe('1. 子节')
  await act(async () => [...element.querySelectorAll('button')].find(button => button.textContent === 'wechatPublish.copyHtml')!.click())
  await act(async () => element.querySelector<HTMLButtonElement>('.wechatPublishPrimary')!.click())
  const [copied] = calls.copyWeChatHtml.mock.calls[0]
  expect(copied).toBe(preview.querySelector('.wxArticleBody')?.innerHTML)
  expect(calls.createWeChatMPDraft).toHaveBeenCalledWith(expect.objectContaining({ content: copied }))
  const markOptions = [...element.querySelectorAll<HTMLButtonElement>('.wechatMarkOptions button')]
  await act(async () => markOptions.find(button => button.textContent === 'wechatPublish.sectionMarkBar')!.click())
  await updatePreview()
  expect(headings()).toEqual(['8. 第一节', '二、第二节'])
  await act(async () => markOptions.find(button => button.textContent === 'wechatPublish.sectionMarkNumber')!.click())
  await updatePreview()
  expect(headings()).toEqual(['01第一节', '02第二节'])
  expect(element.querySelector('iframe')).toBe(frame)
})

it('offers the badge heading next to the numbered mark and applies it to preview, copy and draft', async () => {
  const changed = vi.fn()
  const markdownText = '开篇正文。\n\n# 8. **第一节**\n\n章节正文。'
  await act(async () => root.render(<WeChatPublishModal open markdownText={markdownText} onDraftChange={changed} draft={{
    publishTitle: '色块标题文章', coverImage: 'https://mmbiz.qpic.cn/cover.png', coverMediaID: 'cover',
  }} />))
  await updatePreview()
  const preview = await mountPreviewDocument(element.querySelector('iframe')!)
  await updatePreview()
  expect(preview.querySelector('.wxArticleBody h1')?.textContent).toBe('8. 第一节')
  const markOptions = [...element.querySelectorAll<HTMLButtonElement>('.wechatMarkOptions button')]
  expect(markOptions.map(button => button.textContent)).toEqual([
    'wechatPublish.sectionMarkTheme', 'wechatPublish.sectionMarkNumber', 'wechatPublish.sectionMarkBadge', 'wechatPublish.sectionMarkSlash',
    'wechatPublish.sectionMarkBar', 'wechatPublish.sectionMarkCenterUnderline', 'wechatPublish.sectionMarkIcon',
  ])
  await act(async () => markOptions.find(button => button.textContent === 'wechatPublish.sectionMarkBadge')!.click())
  await updatePreview()
  expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ styleOverrides: { sectionMark: 'badge' } }))
  const heading = preview.querySelector<HTMLElement>('.wxArticleBody h1')!
  expect(heading.textContent).toBe('01·第一节')
  const badge = heading.firstElementChild as HTMLElement
  expect(badge.style.display).toBe('inline-block')
  expect(badge.style.borderRadius).toBe('6px')
  expect(badge.style.color).toBe('rgb(255, 255, 255)')
  expect(badge.querySelector('strong')?.style.color).toBe('rgb(255, 255, 255)')
  await act(async () => [...element.querySelectorAll('button')].find(button => button.textContent === 'wechatPublish.copyHtml')!.click())
  await act(async () => element.querySelector<HTMLButtonElement>('.wechatPublishPrimary')!.click())
  const [copied] = calls.copyWeChatHtml.mock.calls[0]
  expect(copied).toBe(preview.querySelector('.wxArticleBody')?.innerHTML)
  expect(calls.createWeChatMPDraft).toHaveBeenCalledWith(expect.objectContaining({ content: copied }))
  expect(copied).toContain('border-radius: 6px')
})

it('shares uploaded icon choices across preview and draft and uploads only the used PNGs once', async () => {
  const icons = ['reading', 'book', 'unused'].map(id => ({ id, name: `${id}.png`, dataUrl: `data:image/png;base64,${id}`, width: 256, height: 256 }))
  calls.readChapterIcons.mockResolvedValueOnce({ icons, revision: 'icons-revision' })
  const changed = vi.fn()
  await act(async () => root.render(<WeChatPublishModal open markdownText={'开篇正文。\n\n# 第一节\n\n正文。\n\n# 第二节'}
    onDraftChange={changed} draft={{ publishTitle: '图标标题文章', themeId: 'wechat-green', coverImage: 'cover.png', coverMediaID: 'cover',
      styleOverrides: { sectionMark: 'icon', chapterIcon: { mode: 'fixed', iconId: 'reading', position: 'left', opacity: 100 } },
    }} />))
  await updatePreview()
  const preview = await mountPreviewDocument(element.querySelector('iframe')!)
  await updatePreview()
  expect([...preview.querySelectorAll('.wxArticleBody h1 img')].map(image => image.getAttribute('src'))).toEqual([icons[0].dataUrl, icons[0].dataUrl])
  expect(element.querySelector('.wechatIconAssignments')).toBeNull()
  expect(element.querySelectorAll('.wechatChapterIcons select')).toHaveLength(0)
  expect([...element.querySelectorAll<HTMLElement>('.wechatIconPositions button')].map(button => button.dataset.position)).toEqual(['left', 'background', 'right'])
  const position = element.querySelector<HTMLButtonElement>('.wechatIconPositions button[data-position="right"]')!
  await act(async () => position.click())
  await updatePreview()
  expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ styleOverrides: expect.objectContaining({ chapterIcon: expect.objectContaining({ position: 'right' }) }) }))
  expect(preview.querySelector('.wxArticleBody h1')?.lastElementChild?.tagName).toBe('IMG')
  await act(async () => element.querySelectorAll<HTMLButtonElement>('.wechatIconPick')[1].click())
  await updatePreview()
  expect(element.querySelectorAll('.wechatIconCard[data-selected="true"]')).toHaveLength(1)
  expect([...preview.querySelectorAll('.wxArticleBody h1 img')].map(image => image.getAttribute('src'))).toEqual([icons[1].dataUrl, icons[1].dataUrl])
  await act(async () => [...element.querySelectorAll('button')].find(button => button.textContent === 'wechatPublish.copyHtml')!.click())
  expect(calls.copyWeChatHtml.mock.calls[0][0]).toBe(preview.querySelector('.wxArticleBody')?.innerHTML)
  await act(async () => element.querySelector<HTMLButtonElement>('.wechatPublishPrimary')!.click())
  expect(calls.createWeChatMPDraft).toHaveBeenCalledWith(expect.objectContaining({
    images: [{ placeholder: '/wechat-chapter-icon/book-100.png', data_url: icons[1].dataUrl }],
  }))
  expect(calls.createWeChatMPDraft.mock.calls[0][0].content).toContain('/wechat-chapter-icon/book-100.png')
  expect(calls.createWeChatMPDraft.mock.calls[0][0].content).not.toContain('/wechat-chapter-icon/reading')
  expect(calls.createWeChatMPDraft.mock.calls[0][0].content).not.toContain('/wechat-chapter-icon/unused')
})

it('moves a leading Markdown heading into the title and uses the Official Account theme for preview, copy and draft', async () => {
  const bodyHeading = '花了半年，我做了个写作软件'
  const publishTitle = '好久没有写公众号了，花了半年我做了个写作软件'
  const text = `# ${bodyHeading}\n\n写作软件叫大懒猫写作，我把在 Obsidian 里攒了多年的笔记搬到了大懒猫里面。\n\n## 第一节\n\n### 小节\n\n###### 更深层级\n`
  vi.setSystemTime(new Date('2026-12-01T04:45:00Z'))
  localStorage.setItem('publish-theme', 'wechat-ink')
  await act(async () => root.render(
    <WeChatPublishModal open markdownText={text} draft={{
      publishTitle: '', authorName: '大懒猫写作', openComment: true,
      coverImage: 'https://mmbiz.qpic.cn/cover.png', coverMediaID: 'cover', coverMode: 'both',
    }} />
  ))
  await updatePreview()
  const picker = element.querySelector<HTMLSelectElement>('.themePicker select')!
  expect(picker.value).toBe('wechat-ink')
  expect([...picker.options].map(option => option.value)).toEqual(['wechat-clean', 'wechat-green', 'wechat-ink', 'wechat-monochrome'])
  await act(async () => {
    picker.value = 'wechat-green'
    picker.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(localStorage.getItem('wechat-publish-theme')).toBe('wechat-green')
  await updatePreview()
  const title = element.querySelector<HTMLInputElement>('input[aria-label="wechatPublish.publishTitleAria"]')!
  // 文首一级标题自动填进发布标题，并从正文里删掉，避免正文重复出现大标题
  expect(title.value).toBe(bodyHeading)
  const screen = element.querySelector('iframe')!
  const shell = screen.src
  const preview = await mountPreviewDocument(screen)
  const bodyNode = preview.querySelector('.wxArticleBody h1')
  // 「清绿分节」给一级标题编号：`01 │ 第一节`，序号是导出时写进去的真实节点
  expect(bodyNode?.textContent).toBe('01第一节')
  expect(bodyNode?.getAttribute('style')).toContain('display: flex')
  expect(preview.querySelector('.wxArticleBody')?.textContent).not.toContain(bodyHeading)
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, publishTitle)
    title.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await updatePreview()
  expect(screen.src).toBe(shell)
  expect(preview.querySelector('.wxArticleBody h1')).toBe(bodyNode)
  expect(preview.querySelector('.wxArticleTitle')?.textContent).toBe(publishTitle)
  expect(preview.querySelector('.wxArticleMeta .wxAuthor')?.textContent).toBe('大懒猫写作')
  expect(preview.querySelector('.wxArticleMeta .wxAccount')?.textContent).toBe('大懒猫创作')
  expect(preview.querySelector('.wxArticleMeta time')?.textContent).toBe('2026年12月1日 12:45')
  expect(preview.querySelector('.wxArticleMeta time')?.getAttribute('title')).toBe('预览时间')
  expect(preview.querySelector('.wxReaderAccount .wxReaderName')?.textContent).toBe('大懒猫创作')
  expect(preview.querySelector('.wxReaderAccount .wxReaderAvatar')).not.toBeNull()
  expect([...preview.querySelectorAll('.wxReaderAction > span')].map(node => node.textContent)).toEqual(['赞', '分享', '推荐', '写留言'])
  expect(preview.querySelectorAll('.wxReaderAction svg')).toHaveLength(4)
  expect([...preview.querySelectorAll('.wxArticleBody :is(h1,h2,h3,h4,h5,h6)')].map(node => [node.tagName, node.textContent])).toEqual([
    ['H1', '01第一节'], ['H2', '小节'], ['H2', '更深层级'],
  ])
  expect(preview.querySelector('.wxArticleBody h1')?.getAttribute('style')).toContain('display: flex')
  expect(preview.querySelector('.wxArticleBody h2')?.getAttribute('style')).toContain('1px solid #e2f0eb')
  const coverActions = [...element.querySelectorAll<HTMLButtonElement>('.wccCoverActions button')]
  expect(coverActions.map(button => button.textContent)).toEqual(['wechatPublish.chooseCover', 'wechatPublish.removeCover'])
  await act(async () => coverActions[0].click())
  const dialog = document.querySelector('dialog.coverPickerDialog')!
  const ratios = [...dialog.querySelectorAll<HTMLButtonElement>('.coverEditModes button')]
  expect(ratios[0].getAttribute('aria-pressed')).toBe('true')
  await act(async () => ratios[1].click())
  const image = dialog.querySelector('.coverEditImage')!
  vi.spyOn(image, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 200))
  const resize = dialog.querySelector<HTMLButtonElement>('.coverEditHandle[data-corner=se]')!
  resize.setPointerCapture = vi.fn()
  await act(async () => {
    resize.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, clientX: 300, clientY: 200 }))
    resize.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: 200, clientY: 100 }))
  })
  await act(async () => [...dialog.querySelectorAll('button')].find(button => button.textContent === 'wechatPublish.useCover')!.click())
  expect(document.querySelector('dialog.coverPickerDialog')).toBeNull()
  const buttons = [...element.querySelectorAll('button')]
  await act(async () => buttons.find(button => button.textContent?.includes('wechatPublish.copyHtml'))!.click())
  const publish = element.querySelector<HTMLButtonElement>('.wechatPublishPrimary')!
  expect(publish.textContent).toBe('wechatPublish.publish')
  await act(async () => publish.click())
  expect(calls.copyWeChatHtml).toHaveBeenCalledOnce()
  expect(calls.createWeChatMPDraft).toHaveBeenCalledOnce()
  const [body] = calls.copyWeChatHtml.mock.calls[0]
  const exported = new DOMParser().parseFromString(body, 'text/html')
  expect(body).toBe(preview.querySelector('.wxArticleBody')?.innerHTML)
  expect(exported.querySelector('h1')?.textContent).toBe('01第一节')
  expect(body).not.toContain(bodyHeading)
  expect(exported.querySelector('.wxArticleHeader, .wxReaderBar, time')).toBeNull()
  expect(body).not.toContain(publishTitle)
  expect(calls.createWeChatMPDraft).toHaveBeenCalledWith(expect.objectContaining({
    title: publishTitle, author: '大懒猫写作', content: body,
    cover_crops: [
      expect.objectContaining({ ratio: '2.35_1', x1: 0, x2: 1 }),
      { ratio: '1_1', x1: 0.25, y1: 0, x2: 0.5, y2: 0.5 },
    ],
  }))
})

it('drops Markdown emphasis from the article title when the article opens with an h2', async () => {
  const heading = '下午三点的那杯咖啡，偷走了你多少睡眠？'
  // 文章第一块是加粗的二级标题：插件不去动正文里的 h2，标题取宿主给的文章名，
  // 但文章名里带着 Markdown 标记，填进公众号标题时必须清掉。
  const text = `## **${heading}**\n\n下午三点喝下的那杯咖啡，到了半夜还在起作用。\n`
  await act(async () => root.render(
    <WeChatPublishModal open title={`**${heading}**`} markdownText={text} />,
  ))
  await updatePreview()
  const title = element.querySelector<HTMLInputElement>('input[aria-label="wechatPublish.publishTitleAria"]')!
  expect(title.value).toBe(heading)
  expect(title.value).not.toContain('**')
  const frame = element.querySelector('iframe')!
  const preview = await mountPreviewDocument(frame)
  expect(preview.querySelector('.wxArticleTitle')?.textContent).toBe(heading)
  // 二级标题属于正文，不能被当成标题从正文里摘掉（导出时首块标题会提到 h1）
  expect(preview.querySelector('.wxArticleBody :is(h1,h2)')?.textContent).toBe(heading)
})

it('cleans Markdown emphasis out of a title saved by an older version', async () => {
  await act(async () => root.render(
    <WeChatPublishModal open title="" markdownText="正文一段。"
      draft={{ publishTitle: '**下午三点的那杯咖啡**', authorName: '大懒猫写作' }} />,
  ))
  await updatePreview()
  const title = element.querySelector<HTMLInputElement>('input[aria-label="wechatPublish.publishTitleAria"]')!
  expect(title.value).toBe('下午三点的那杯咖啡')
})

it('opens the cover picker when the cover preview itself is clicked', async () => {
  await act(async () => root.render(<WeChatPublishModal open markdownText="正文一段。" draft={{ authorName: '大懒猫写作' }} />))
  await updatePreview()
  const preview = element.querySelector<HTMLButtonElement>('.wccCoverPick')!
  // 空封面时框里只有一个图标，点它和点「选封面」是同一件事
  expect(preview.getAttribute('aria-label')).toBe('wechatPublish.chooseCover')
  expect(preview.querySelector('.wccBanner.empty')).not.toBeNull()
  await act(async () => preview.click())
  expect(document.querySelector('dialog.coverPickerDialog')).not.toBeNull()
})

it('keeps the comment switch without the explanation text', async () => {
  await act(async () => root.render(<WeChatPublishModal open markdownText="正文一段。" />))
  await updatePreview()
  const rows = [...element.querySelectorAll<HTMLElement>('.wccSwitchRow')]
  expect(rows.map(row => row.textContent)).toEqual(['wechatPublish.openComment', 'wechatPublish.fansOnly'])
  expect(rows[0].querySelector('small')).toBeNull()
})

it('offers the saved authors and reloads them after returning from account settings', async () => {
  calls.getWeChatMPConfig.mockResolvedValueOnce({
    app_id: '', secret_configured: true, account_name: '大懒猫创作', authors: ['大懒猫', '编辑部'], default_author: '编辑部',
  })
  const render = (accountSettingsOpen = false) => root.render(
    <WeChatPublishModal open markdownText="正文一段。" accountSettingsOpen={accountSettingsOpen} />,
  )
  await act(async () => render())
  await updatePreview()
  const chips = [...element.querySelectorAll<HTMLButtonElement>('.wccAuthorChip')]
  expect(chips.map(chip => chip.textContent)).toEqual(['大懒猫', '编辑部'])
  const input = element.querySelector<HTMLInputElement>('input[aria-label="wechatPublish.authorLabel"]')!
  expect(input.value).toBe('编辑部')
  await act(async () => chips[0].click())
  expect(input.value).toBe('大懒猫')
  expect(chips[0].getAttribute('aria-pressed')).toBe('true')
  const frame = element.querySelector('iframe')
  await act(async () => render(true))
  calls.getWeChatMPConfig.mockResolvedValueOnce({
    app_id: '', secret_configured: true, account_name: '大懒猫写作', authors: ['大懒猫', '新编辑部'], default_author: '新编辑部',
  })
  await act(async () => render())
  expect(element.querySelector('iframe')).toBe(frame)
  expect([...element.querySelectorAll('.wccAuthorChip')].map(chip => chip.textContent)).toEqual(['大懒猫', '新编辑部'])
  expect(input.value).toBe('大懒猫')
})

it('switches preview devices and compact panes without rebuilding or editing the preview', async () => {
  let reportWidth: (width: number) => void = () => {}
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) {
      reportWidth = width => callback([{ contentRect: { width } } as ResizeObserverEntry], this as unknown as ResizeObserver)
    }
    observe() {}
    disconnect() {}
  })
  await act(async () => root.render(<WeChatPublishModal open markdownText="测试一段正文。" />))
  await updatePreview()
  const screen = element.querySelector('iframe')!
  const shell = screen.src
  const preview = await mountPreviewDocument(screen)
  const viewport = element.querySelector<HTMLElement>('.wechatPreviewViewport')!
  const frame = element.querySelector<HTMLElement>('.wechatPreviewFrame')!
  const buttons = element.querySelectorAll<HTMLButtonElement>('.wechatPreviewDevices button')
  expect(viewport.dataset.device).toBe('mobile')
  await act(async () => reportWidth(300))
  expect(frame.style.width).toBe('300px')
  expect(screen.style.width).toBe('393px')
  await act(async () => buttons[1].click())
  expect(viewport.dataset.device).toBe('desktop')
  expect(buttons[1].getAttribute('aria-pressed')).toBe('true')
  expect(element.querySelector('iframe')).toBe(screen)
  expect(screen.style.width).toBe('780px')
  expect(screen.src).toBe(shell)
  expect(preview.querySelectorAll('.wxReaderAction')).toHaveLength(3)
  const compact = element.querySelectorAll<HTMLButtonElement>('.wechatCompactNav button')
  await act(async () => compact[1].click())
  expect(element.querySelector<HTMLElement>('.wechatPublishBody')?.dataset.compactPane).toBe('settings')
  expect(element.querySelector('.wechatArticleSource')).toBeNull()
})

it('updates the article body in the same frame when the source editor changes', async () => {
  const render = (text: string) => root.render(<WeChatPublishModal open title="公众号文章" markdownText={text} />)
  await act(async () => render('修改前的正文'))
  await updatePreview()
  const frame = element.querySelector('iframe')!
  const shell = frame.src
  const preview = await mountPreviewDocument(frame)
  const body = preview.querySelector('.wxArticleBody')!
  expect(body.textContent).toContain('修改前的正文')
  await act(async () => render('修改后的正文'))
  await updatePreview()
  expect(frame.src).toBe(shell)
  expect(preview.querySelector('.wxArticleBody')).toBe(body)
  expect(body.textContent).toContain('修改后的正文')
})

it('makes an image from the current article available as a cover', async () => {
  const markdownText = '# 文稿\n\n![设计图](/creation-image/design.png)'
  await act(async () => root.render(<WeChatPublishModal open markdownText={markdownText} />))
  await updatePreview()
  await act(async () => element.querySelector<HTMLButtonElement>('.wccCoverActions button')!.click())
  const article = document.querySelector('.coverPickerArticle')!
  await act(async () => article.querySelector<HTMLButtonElement>('[aria-label="预览 设计图"]')!.click())
  const dialog = document.querySelector('dialog.coverWorkspaceDialog')!
  expect(dialog.querySelector('.coverEditImage img')?.getAttribute('alt')).toBe('设计图')
})

it('keeps legacy story blocks in the export and schedules the draft with its article image', async () => {
  vi.setSystemTime(new Date('2026-12-01T04:45:00Z'))
  const story = { layout: 'text-top', src: '/creation-image/story.png', text: '图文说明 <标记>', alt: '示例图' }
  const text = `原正文\n\n\`\`\`wechat-story\n${JSON.stringify(story)}\n\`\`\`\n`
  await act(async () => root.render(<WeChatPublishModal open markdownText={text} draft={{
    publishTitle: '计划文章', coverImage: 'https://mmbiz.qpic.cn/cover.png', coverMediaID: 'cover',
  }} />))
  await updatePreview()
  const button = (root: ParentNode, name: string) => [...root.querySelectorAll('button')].find(item => item.textContent === name)!
  const preview = await mountPreviewDocument(element.querySelector('iframe')!)
  expect(preview.querySelector('img[alt="示例图"]')?.getAttribute('src')).toBe('data:image/png;base64,fixture')
  expect(preview.querySelector('.wxArticleBody')?.textContent).toContain('图文说明 <标记>')

  await act(async () => element.querySelectorAll<HTMLButtonElement>('.wpsModes button[role=radio]')[1].click())
  // Switching to scheduled mode pre-fills a valid future time.
  const shown = element.querySelector('.wpsTimeText b')!.textContent!
  expect(shown).toMatch(/\d{1,2}:\d{2}/)
  await act(async () => button(element, '安排定时发表').click())
  expect(calls.createWeChatMPDraft).not.toHaveBeenCalled()
  const [, at] = calls.schedulePublication.mock.calls[0]
  expect(Date.parse(at)).toBeGreaterThan(Date.now())
  expect(calls.schedulePublication).toHaveBeenCalledWith(expect.objectContaining({
    content: expect.stringContaining('src="/creation-image/story.png"'),
    images: [{ placeholder: '/creation-image/story.png', data_url: 'data:image/png;base64,fixture' }],
  }), at)
})

it('renders headings as PNG in the preview and ships them as upload placeholders in the draft', async () => {
  calls.collectHeadingPngs.mockImplementation(async (html: string) => {
    const h1 = new DOMParser().parseFromString(html, 'text/html').querySelector('h1')
    return h1 ? [{
      key: 'k1', source: '/wechat-heading/k1.png', heading: h1.outerHTML,
      dataUrl: 'data:image/png;base64,HEADING', width: 300, height: 40,
    }] : []
  })
  await act(async () => root.render(<WeChatPublishModal open markdownText={'开篇正文。\n\n# 第一节\n\n章节正文。'}
   
    draft={{
      publishTitle: '标题图文章', coverImage: 'https://mmbiz.qpic.cn/cover.png', coverMediaID: 'cover',
      styleOverrides: { headingImage: { enabled: true, fontFamily: '宋体', levels: 'primary' } },
    }} />))
  const preview = await mountPreviewDocument(element.querySelector('iframe')!)
  await updatePreview()
  await updatePreview()
  expect(calls.collectHeadingPngs).toHaveBeenCalledWith(expect.any(String),
    expect.objectContaining({ enabled: true, fontFamily: '宋体' }), expect.anything())
  // 预览把标题换成位图，读起来和成品一致。
  expect(preview.querySelector<HTMLImageElement>('.wxArticleBody h1 img')?.getAttribute('src')).toBe('data:image/png;base64,HEADING')

  await act(async () => element.querySelector<HTMLButtonElement>('.wechatPublishPrimary')!.click())
  const [draft] = calls.createWeChatMPDraft.mock.calls.at(-1)!
  // 草稿里只留占位符，字节走 images 通道交给 uploadimg 换成 mmbiz 地址。
  expect(draft.content).toContain('src="/wechat-heading/k1.png"')
  expect(draft.content).not.toContain('data:image/png;base64,HEADING')
  expect(draft.images).toContainEqual({ placeholder: '/wechat-heading/k1.png', data_url: 'data:image/png;base64,HEADING' })
})

it('defaults to the theme mark and falls back to it after an explicit override', async () => {
  const changed = vi.fn()
  await act(async () => root.render(<WeChatPublishModal open markdownText={'开篇正文。\n\n# 第一节\n\n章节正文。'}
    onDraftChange={changed}
    draft={{ publishTitle: '主题默认文章', themeId: 'wechat-green', coverImage: 'https://mmbiz.qpic.cn/cover.png', coverMediaID: 'cover' }} />))
  await updatePreview()
  const chips = () => [...element.querySelectorAll<HTMLButtonElement>('.wechatMarkOptions button')]
  const pressed = () => chips().filter(chip => chip.getAttribute('aria-pressed') === 'true').map(chip => chip.textContent)
  // 「无」已经换成「主题默认」，两者不会同时存在。
  expect(chips().map(chip => chip.textContent)).not.toContain('wechatPublish.sectionMarkNone')
  expect(chips()[0].textContent).toBe('wechatPublish.sectionMarkTheme')
  // 主题默认时只点亮自己：清绿分节自带的 01 不跟着选中。
  expect(pressed()).toEqual(['wechatPublish.sectionMarkTheme'])

  await act(async () => chips().find(chip => chip.textContent === 'wechatPublish.sectionMarkBar')!.click())
  await updatePreview()
  expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ styleOverrides: { sectionMark: 'bar' } }))
  expect(pressed()).toEqual(['wechatPublish.sectionMarkBar'])

  await act(async () => chips().find(chip => chip.textContent === 'wechatPublish.sectionMarkTheme')!.click())
  await updatePreview()
  expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ styleOverrides: {} }))
  expect(pressed()).toEqual(['wechatPublish.sectionMarkTheme'])
})

it('inserts a material-library image below the right-clicked paragraph and ships it in the copy and the draft', async () => {
  const onDraftChange = vi.fn()
  calls.listWeChatMPMaterial.mockResolvedValue({ items: [gifMaterial], total_count: 1 })
  // 素材详情要给原文件生成一个对象地址
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:fixture'), revokeObjectURL: vi.fn() }))
  // JS 字符串才是真换行：JSX 属性字符串里的 \n 是字面量，整篇会被当成一个段落。
  const text = '第一段。\n\n第二段。\n\n第三段。'
  await act(async () => root.render(
    <WeChatPublishModal open title="公众号文章" markdownText={text} onDraftChange={onDraftChange}
      draft={{ authorName: '大懒猫写作', coverImage: 'https://mmbiz.qpic.cn/cover.png', coverMediaID: 'cover' }} />,
  ))
  await updatePreview()
  const preview = await mountPreviewDocument(element.querySelector('iframe')!)
  const paragraphs = preview.querySelectorAll<HTMLElement>('.wxArticleBody > section > section > p')
  expect([...paragraphs].map(paragraph => paragraph.textContent)).toEqual(['第一段。', '第二段。', '第三段。'])
  // 点在正文之外（标题栏）：不拦浏览器自己的菜单
  const outside = await rightClick(preview.querySelector('.wxArticleTitle')!)
  expect(outside.event.defaultPrevented).toBe(false)
  expect(outside.menu).toBeNull()
  // 右键第二段：菜单画在插件页面里，位置就是右键的位置
  const first = await rightClick(paragraphs[1])
  expect(first.event.defaultPrevented).toBe(true)
  expect(menuItems(first.menu!)).toEqual(['wechatPublish.previewInsertBelow', 'wechatPublish.previewInsertAbove'])
  expect(first.menu!.style.left).toBe('120px')
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
  expect(element.querySelector('[role=menu]')).toBeNull()
  const second = await rightClick(paragraphs[1])
  await act(async () => second.menu!.querySelectorAll('button')[0].click())
  expect(element.querySelector('[role=menu]')).toBeNull()
  await act(async () => { await import('../../materials/WeChatMaterialLibrary') })
  const library = document.querySelector<HTMLElement>('.materialDialog')!
  expect(library.textContent).toContain('选择要插入的素材')
  await act(async () => library.querySelector<HTMLButtonElement>('[aria-label="预览 动图.gif"]')!.click())
  await act(async () => [...library.querySelectorAll('button')].find(button => button.textContent === '插入到正文')!.click())
  expect(document.querySelector('.materialDialog')).toBeNull()
  // 素材和它的位置只记在发布配置里，靠段落文字对位
  const draft = onDraftChange.mock.calls.at(-1)![0]
  expect(draft.bodyMaterials).toEqual([expect.objectContaining({
    media_id: 'gif', url: GIF, name: '动图.gif', side: 'after', anchor: '第二段。', index: 1,
  })])
  expect(draft.bodyMaterials[0].id).not.toBe('')
  expect(draft.articleText).toBeUndefined()
  await updatePreview()
  expect(previewBlocks(preview)).toEqual(['第一段。', '第二段。', GIF, '第三段。'])
  const buttons = () => [...element.querySelectorAll('button')]
  await act(async () => buttons().find(button => button.textContent?.includes('wechatPublish.copyHtml'))!.click())
  await act(async () => element.querySelector<HTMLButtonElement>('.wechatPublishPrimary')!.click())
  expect(element.querySelector('.settingsErr')).toBeNull()
  const copied = calls.copyWeChatHtml.mock.calls[0][0]
  expect(copied.split(GIF).length - 1).toBe(1)
  // 素材已经在微信图床上：原样进草稿，不走正文图片的上传
  expect(calls.createWeChatMPDraft).toHaveBeenCalledWith(expect.objectContaining({ content: copied }))
  expect(JSON.stringify(calls.createWeChatMPDraft.mock.calls[0][0].images)).not.toContain(GIF)
  expect(calls.readImageAsDataURL).not.toHaveBeenCalled()
})

it('keeps a saved material next to its paragraph when paragraphs are added above it and removes it from its own block', async () => {
  const draft = { authorName: '大懒猫写作', bodyMaterials: [{ id: 'm1', media_id: 'gif', url: GIF, name: '动图.gif', side: 'after' as const, anchor: '第二段。', index: 1 }] }
  const render = (markdownText: string) => root.render(<WeChatPublishModal open title="公众号文章" markdownText={markdownText} draft={draft} />)
  await act(async () => render('第一段。\n\n第二段。\n\n第三段。'))
  await updatePreview()
  const preview = await mountPreviewDocument(element.querySelector('iframe')!)
  expect(previewBlocks(preview)).toEqual(['第一段。', '第二段。', GIF, '第三段。'])
  // 文稿前面加了一段：素材跟着原来的段落走
  await act(async () => render('新加的开头。\n\n第一段。\n\n第二段。\n\n第三段。'))
  await updatePreview()
  expect(previewBlocks(preview)).toEqual(['新加的开头。', '第一段。', '第二段。', GIF, '第三段。'])
  // 「正文素材」卡片列出它排在哪一段
  const card = element.querySelector('.wechatBodyMaterials')!
  expect(card.querySelector('li')?.textContent).toContain('wechatPublish.bodyMaterialsAfter')
  expect(card.querySelector('img')?.getAttribute('src')).toBe(GIF)
  // 右键素材自己：只给删除
  const { menu } = await rightClick(preview.querySelector('.wxArticleBody img')!)
  expect(menuItems(menu!)).toEqual(['wechatPublish.previewRemoveMaterial'])
  await act(async () => menu!.querySelector('button')!.click())
  expect(element.querySelector('.wechatBodyMaterialList')).toBeNull()
  await updatePreview()
  expect(previewBlocks(preview)).toEqual(['新加的开头。', '第一段。', '第二段。', '第三段。'])
})

it('reports a saved material whose paragraph is gone and keeps it out of the article', async () => {
  const text = '第一段。\n\n这一段被重写了。'
  await act(async () => root.render(<WeChatPublishModal open title="公众号文章" markdownText={text} draft={{
    authorName: '大懒猫写作', bodyMaterials: [{ id: 'm1', media_id: 'gif', url: GIF, name: '动图.gif', side: 'after', anchor: '第二段。', index: 1 }],
  }} />))
  await updatePreview()
  const preview = await mountPreviewDocument(element.querySelector('iframe')!)
  expect(previewBlocks(preview)).toEqual(['第一段。', '这一段被重写了。'])
  const card = element.querySelector('.wechatBodyMaterials')!
  expect(card.querySelector('[role=status]')?.textContent).toBe('wechatPublish.bodyMaterialsLostNotice')
  const entry = card.querySelector('li')!
  expect(entry.hasAttribute('data-lost')).toBe(true)
  expect(entry.textContent).toContain('wechatPublish.bodyMaterialsLost')
  // 位置失效不挡发布：卡片里直接删掉它
  await act(async () => entry.querySelector<HTMLButtonElement>('button')!.click())
  expect(element.querySelector('.wechatBodyMaterials')?.textContent).toContain('wechatPublish.bodyMaterialsEmpty')
})
