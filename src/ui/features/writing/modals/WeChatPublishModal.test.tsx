import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WeChatPublishModal } from './WeChatPublishModal'

const calls = vi.hoisted(() => ({
  copyWeChatHtml: vi.fn(),
  getWeChatMPConfig: vi.fn(async () => ({ secret_configured: true, account_name: '大懒猫创作', authors: [] as string[], default_author: '' })),
  listWeChatMPMaterial: vi.fn(async () => ({ items: [], total_count: 0 })),
  readImageAsDataURL: vi.fn(async (src: string) => src.startsWith('data:') ? src : 'data:image/png;base64,fixture'),
  listImages: vi.fn(async () => ({ items: [], total: 0 })),
  schedulePublication: vi.fn(async (_draft: { content: string }, at: string) => ({ id: 'plan', state: 'queued', at })),
  listPublications: vi.fn(async () => []),
  cancelPublication: vi.fn(async (id: string) => ({ id, state: 'cancelled' })),
  createWeChatMPDraft: vi.fn(async (_draft: { title: string; author: string; content: string }) => ({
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
vi.mock('../../images/image-preview', () => ({
  imagePreview: async (url: string) => ({ url, width: 400, height: 200 }),
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

let root: Root
let element: HTMLDivElement
let header: HTMLElement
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
  header = document.createElement('header')
  document.body.append(header, element)
  root = createRoot(element)
})
afterEach(async () => {
  await act(async () => root.unmount())
  element.remove()
  header.remove()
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

it('moves a leading Markdown heading into the title and uses the Official Account theme for preview, copy and draft', async () => {
  const bodyHeading = '花了半年，我做了个写作软件'
  const publishTitle = '好久没有写公众号了，花了半年我做了个写作软件'
  const text = `# ${bodyHeading}\n\n写作软件叫大懒猫写作，我把在 Obsidian 里攒了多年的笔记搬到了大懒猫里面。\n\n## 第一节\n\n### 小节\n\n###### 更深层级\n`
  vi.setSystemTime(new Date('2026-12-01T04:45:00Z'))
  localStorage.setItem('publish-theme', 'wechat-ink')
  await act(async () => root.render(
    <WeChatPublishModal open markdownText={text} publishActionTarget={header} draft={{
      articleText: text, publishTitle: '', authorName: '大懒猫写作', openComment: true,
      coverImage: 'https://mmbiz.qpic.cn/cover.png', coverMediaID: 'cover', coverMode: 'both',
    }} />
  ))
  await updatePreview()
  const picker = element.querySelector<HTMLSelectElement>('.themePicker select')!
  expect(picker.value).toBe('wechat-ink')
  expect([...picker.options].map(option => option.value)).toEqual(['wechat-clean', 'wechat-green', 'wechat-ink'])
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
  const beforeEdit = new DOMParser().parseFromString(screen.srcdoc, 'text/html')
  // 「清绿分节」给一级标题编号：`01 │ 第一节`，序号是导出时写进去的真实节点
  expect(beforeEdit.querySelector('.wxArticleBody h1')?.textContent).toBe('01第一节')
  expect(beforeEdit.querySelector('.wxArticleBody h1')?.getAttribute('style')).toContain('display: flex')
  expect(beforeEdit.querySelector('.wxArticleBody')?.textContent).not.toContain(bodyHeading)
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, publishTitle)
    title.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await updatePreview()
  const preview = new DOMParser().parseFromString(screen.srcdoc, 'text/html')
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
  const publish = header.querySelector('button')!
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

it('offers the authors saved in the account and starts from the default one', async () => {
  calls.getWeChatMPConfig.mockResolvedValueOnce({
    secret_configured: true, account_name: '大懒猫创作', authors: ['大懒猫', '编辑部'], default_author: '编辑部',
  })
  await act(async () => root.render(<WeChatPublishModal open markdownText="正文一段。" publishActionTarget={header} />))
  await updatePreview()
  const chips = [...element.querySelectorAll<HTMLButtonElement>('.wccAuthorChip')]
  expect(chips.map(chip => chip.textContent)).toEqual(['大懒猫', '编辑部'])
  const input = element.querySelector<HTMLInputElement>('input[aria-label="wechatPublish.authorLabel"]')!
  expect(input.value).toBe('编辑部')
  await act(async () => chips[0].click())
  expect(input.value).toBe('大懒猫')
  expect(chips[0].getAttribute('aria-pressed')).toBe('true')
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
  await act(async () => root.render(<WeChatPublishModal open markdownText="测试一段正文。" publishActionTarget={header} />))
  await updatePreview()
  const screen = element.querySelector('iframe')!
  const doc = screen.srcdoc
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
  expect(screen.srcdoc).toBe(doc)
  expect(new DOMParser().parseFromString(doc, 'text/html').querySelectorAll('.wxReaderAction')).toHaveLength(3)
  const compact = element.querySelectorAll<HTMLButtonElement>('.wechatCompactNav button')
  await act(async () => compact[2].click())
  expect(element.querySelector<HTMLElement>('.wechatPublishBody')?.dataset.compactPane).toBe('settings')
  expect(element.querySelector('textarea.wechatArticleSource')?.textContent).toBe('测试一段正文。')
})

it('makes an image from the current article available as a cover', async () => {
  const markdownText = '# 文稿\n\n![设计图](/creation-image/design.png)'
  await act(async () => root.render(<WeChatPublishModal open markdownText={markdownText} publishActionTarget={header} />))
  await updatePreview()
  await act(async () => element.querySelector<HTMLButtonElement>('.wccCoverActions button')!.click())
  const article = document.querySelector('.coverPickerArticle')!
  await act(async () => article.querySelector<HTMLButtonElement>('[aria-label="预览 设计图"]')!.click())
  const dialog = document.querySelector('dialog.coverWorkspaceDialog')!
  expect(dialog.querySelector('.coverEditImage img')?.getAttribute('alt')).toBe('设计图')
})

it('formats the markdown source from the quick formatting toolbar', async () => {
  const text = '写作的价值\n\n第二段'
  await act(async () => root.render(<WeChatPublishModal open markdownText={text} publishActionTarget={header} />))
  const source = element.querySelector<HTMLTextAreaElement>('.wechatArticleSource')!
  const click = async (label: string) => {
    const tool = element.querySelector<HTMLButtonElement>(`.wechatSourceToolbar button[aria-label="${label}"]`)
    expect(tool).toBeTruthy()
    await act(async () => tool!.click())
  }
  const heading = '写作的价值'
  const second = '第二段'

  source.setSelectionRange(0, heading.length)
  await click('wechatPublish.toolbarBold')
  expect(source.value).toBe(`**${heading}**\n\n${second}`)
  // 已经包着标记时再点一次是取消，而不是叠加
  source.setSelectionRange(2, 2 + heading.length)
  await click('wechatPublish.toolbarBold')
  expect(source.value).toBe(text)

  source.setSelectionRange(0, 0)
  await click('wechatPublish.toolbarHeading')
  expect(source.value).toBe(`## ${heading}\n\n${second}`)
  await click('wechatPublish.toolbarHeading')
  expect(source.value).toBe(text)

  source.setSelectionRange(0, source.value.length)
  await click('wechatPublish.toolbarOrdered')
  expect(source.value).toBe(`1. ${heading}\n\n2. ${second}`)
  await click('wechatPublish.toolbarOrdered')
  expect(source.value).toBe(text)

  const at = text.indexOf(second)
  source.setSelectionRange(at, at + second.length)
  await click('wechatPublish.toolbarLink')
  expect(source.value).toBe(`${heading}\n\n[${second}](url)`)
  // 光标停在 url 上，粘贴即用
  expect(source.value.slice(source.selectionStart, source.selectionEnd)).toBe('url')
})

it('keeps the return action in the header and drops the story layout entry', async () => {
  await act(async () => root.render(
    <WeChatPublishModal open markdownText="正文一段。" publishActionTarget={header}
      headerAction={<button type="button">返回原文章</button>} />,
  ))
  expect([...header.querySelectorAll('button')].map(node => node.textContent)).toEqual(['返回原文章', 'wechatPublish.publish'])
  expect(element.querySelector('.wechatArticleSourcePane .wechatPaneHeader')).toBeNull()
  expect(element.querySelector('.wechatSourceActions')).toBeNull()
  expect(element.textContent).not.toContain('图文布局')
})

it('keeps legacy story blocks in the export and schedules the draft with its article image', async () => {
  vi.setSystemTime(new Date('2026-12-01T04:45:00Z'))
  const story = { layout: 'text-top', src: '/creation-image/story.png', text: '图文说明 <标记>', alt: '示例图' }
  const text = `原正文\n\n\`\`\`wechat-story\n${JSON.stringify(story)}\n\`\`\`\n`
  await act(async () => root.render(<WeChatPublishModal open markdownText={text} publishActionTarget={header} draft={{
    articleText: text, publishTitle: '计划文章', coverImage: 'https://mmbiz.qpic.cn/cover.png', coverMediaID: 'cover',
  }} />))
  await updatePreview()
  const button = (root: ParentNode, name: string) => [...root.querySelectorAll('button')].find(item => item.textContent === name)!
  const preview = new DOMParser().parseFromString(element.querySelector('iframe')!.srcdoc, 'text/html')
  expect(preview.querySelector('img[alt="示例图"]')?.getAttribute('src')).toBe('data:image/png;base64,fixture')
  expect(preview.querySelector('.wxArticleBody')?.textContent).toContain('图文说明 <标记>')

  await act(async () => element.querySelectorAll<HTMLButtonElement>('.wpsModes button[role=radio]')[1].click())
  // Switching to scheduled mode pre-fills a valid future time.
  const shown = element.querySelector('.wpsTimeText b')!.textContent!
  expect(shown).toMatch(/\d{1,2}:\d{2}/)
  await act(async () => button(header, '安排定时发表').click())
  expect(calls.createWeChatMPDraft).not.toHaveBeenCalled()
  const [, at] = calls.schedulePublication.mock.calls[0]
  expect(Date.parse(at)).toBeGreaterThan(Date.now())
  expect(calls.schedulePublication).toHaveBeenCalledWith(expect.objectContaining({
    content: expect.stringContaining('src="/creation-image/story.png"'),
    images: [{ placeholder: '/creation-image/story.png', data_url: 'data:image/png;base64,fixture' }],
  }), at)
})
