import { useScheduledValue } from '../../../lib/use-scheduled-value'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Copy, Image as ImageIcon, ImagePlus, Loader2, Monitor, Send, SlidersHorizontal, Smartphone, Trash2 } from 'lucide-react'
import type { JSONContent } from '@tiptap/core'
import type { WeChatMPDraftImage, WeChatMPDraftInput, WeChatMPMaterial, WeChatPublication } from '../../../types/models'
import { WeChatCoverPicker, type ArticleCoverImage, type CoverChoice } from '../../images/WeChatCoverPicker'
import { docFromMarkdown } from '../../../lib/content-model'
import { publishingApi } from '../../../bridge/publishing-api'
import { cleanTitleText, exportWechatHtmlFromJson, splitLeadingTitle } from '../../../lib/wechat/wechat-export'
import { chapterIconImages, chapterIconSettings } from '../../../lib/wechat/chapter-icons'
import { applyHeadingPngs, collectHeadingPngs, type HeadingImageSettings, type HeadingPng } from '../../../lib/wechat/heading-images'
import { useSystemFonts } from './use-system-fonts'
import { WeChatHeadingImages } from './WeChatHeadingImages'
import type { ChapterIcon } from '../../../../chapter-icon-types'
import { useChapterIconLibrary } from './use-chapter-icon-library'
import { WeChatChapterIcons } from './WeChatChapterIcons'
import { collectMermaidPngsFromJson, mermaidImageSrc } from '../../../lib/mermaid-inline'
import type { MermaidPng } from '../../../lib/mermaid-render'
import type { WeChatStyleOverrides } from '../../../lib/editor-themes/overrides'
import { getWeChatTheme, getWeChatThemeStyle } from '../../../lib/wechat/wechat-themes'
import { setThemeId, useWeChatTheme } from '../../../lib/theme'
import ThemePicker from '../../../ThemePicker'
import { copyWeChatHtml, toWeChatPlain } from '../../../lib/wechat-html'
import { updateWeChatPreview } from '../../../lib/wechat/wechat-preview'
import previewFrameUrl from '../../../lib/wechat/wechat-preview.htm?url&no-inline'
import { parseStory, STORY_LANGUAGE } from '../../../lib/wechat/wechat-story'
import { COVER_RATIOS, fitCoverCrop, orientCoverSize, type CoverCrop, type CoverFramings, type CoverRatio, type CoverRotation } from '../../../../cover-crop'
import { WeChatCoverImage } from './WeChatCoverCropper'
import { WeChatPublishSchedule } from './WeChatPublishSchedule'
import { WeChatBodyMaterials } from './WeChatBodyMaterials'
import { blockAnchor, bodyMaterialLayout, resolveBodyMaterials, type BodyLayoutEntry } from '../../../lib/wechat/body-materials'
import { isWeChatCdnImage, normalizeBodyMaterials, type BodyMaterial } from '../../../../body-materials'
import { wt } from '../wt'
import { LoadingBar } from '../../../LoadingBar'
import './modal.css'

export type PublishDraft = {publishTitle?:string;authorName?:string;coverImage?:string;coverMediaID?:string;coverMode?:CoverRatio | 'both';coverFraming?:CoverFramings;coverRotation?:CoverRotation;openComment?:boolean;onlyFansCanComment?:boolean;digest?:string;styleOverrides?:WeChatStyleOverrides;themeId?:string;bodyMaterials?:BodyMaterial[]}
type Props = {
  draft?: PublishDraft & { coverArtwork?: { src: string } }
  onDraftChange?: (draft: PublishDraft) => void
  open: boolean
  markdownText: string
  updating?: boolean
  checkCurrent?: () => Promise<boolean>
  title?: string
  author?: string
  settingsAction?: ReactNode
  materialsAction?: ReactNode
  accountSettingsOpen?: boolean
}

const EMPTY_IMAGES: Record<string, string> = {}
const EMPTY_CHAPTER_ICONS: readonly ChapterIcon[] = []
const WeChatMaterialLibrary = lazy(() => import('../../materials/WeChatMaterialLibrary').then(module => ({ default: module.WeChatMaterialLibrary })))
const EMPTY_IMAGE_ERRORS: string[] = []
const EMPTY_MERMAID = new Map<string, MermaidPng>()
const EMPTY_HEADING: HeadingImageSettings = {}

// LOCAL_IMG_RE matches an in-editor image that lives in the local library.
const LOCAL_IMG_RE = /^\/(?:creation-image|workasset)\/[^"'\s?#]+/

function shouldUploadToWechat(src: string): boolean {
  if (!src) return false
  if (LOCAL_IMG_RE.test(src) || /^data:image\//i.test(src)) return true
  if (!/^https?:\/\//i.test(src)) return false
  // Images already served by WeChat are usable in the editor and do not need a
  // duplicate material upload.
  return !isWeChatCdnImage(src)
}

// WECHAT_SAFE_RE matches data URLs whose MIME is one WeChat accepts as-is. The
// library can hold webp/bmp/svg; WeChat rejects those with 40113, so anything
// else must be re-encoded (the browser decodes them where Go's stdlib cannot).
const WECHAT_SAFE_RE = /^data:image\/(jpeg|png|gif)[;,]/i

// wechatSafeImage keeps jpeg/png/gif untouched, and re-encodes every other
// format via <canvas> to a type WeChat will accept. Transparent sources stay
// PNG (JPEG would composite alpha onto black); opaque ones become JPEG.
export function wechatSafeImage(dataUrl: string, label = wt('wechatPublish.labelImage')): Promise<string> {
  if (WECHAT_SAFE_RE.test(dataUrl)) return Promise.resolve(dataUrl)
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = img.naturalWidth
        canvas.height = img.naturalHeight
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          reject(new Error(wt('wechatPublish.imageProcessFailed', { label })))
          return
        }
        ctx.drawImage(img, 0, 0)
        const hasAlpha = hasTransparency(canvas, ctx)
        resolve(hasAlpha ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.92))
      } catch (e) {
        reject(e instanceof Error ? e : new Error(wt('wechatPublish.imageEncodeFailed', { label })))
      }
    }
    img.onerror = () => reject(new Error(wt('wechatPublish.imageLoadFailed', { label })))
    img.src = dataUrl
  })
}

function hasTransparency(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D): boolean {
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 255) return true
  }
  return false
}

function collectArticleImages(doc: JSONContent | null): ArticleCoverImage[] {
  const found = new Map<string, ArticleCoverImage>()
  const add = (src: string, alt?: string) => {
    if ((!LOCAL_IMG_RE.test(src) && !/^(?:https?:\/\/|data:image\/)/i.test(src)) || found.has(src)) return
    const filename = src.startsWith('data:') ? '' : src.split(/[?#]/, 1)[0].split('/').pop()
    found.set(src, { src, name: alt?.trim() || filename || `文章图片 ${found.size + 1}` })
  }
  const walk = (node: JSONContent) => {
    if (node.type === 'image') {
      add(String(node.attrs?.src || ''), typeof node.attrs?.alt === 'string' ? node.attrs.alt : undefined)
    }
    if (node.type === 'codeBlock' && node.attrs?.language === STORY_LANGUAGE) {
      const story = parseStory(node.content?.map(child => child.text ?? '').join('') ?? '')
      if (story) add(story.src, story.alt)
    }
    node.content?.forEach(walk)
  }
  doc?.content?.forEach(walk)
  return [...found.values()]
}

// batchget_material 每页最多 20 条，超出会被接口直接拒绝。
const PREVIEW_WIDTHS = { mobile: 393, desktop: 780 } as const

type CoverDigestCardProps = {
  title?: string
  onTitleChange: (value: string) => void
  author: string
  authors: readonly string[]
  digest: string
  coverImage: string
  coverRatio: CoverRatio
  crops: CoverCrop[]
  coverAspect?: number
  coverRotation: CoverRotation
  coverReadError: boolean
  openComment: boolean
  onlyFansCanComment: boolean
  onChangeAuthor: (value: string) => void
  onChangeDigest: (value: string) => void
  onToggleComment: (open: boolean) => void
  onToggleFansOnly: (fansOnly: boolean) => void
  onChooseCover: () => void
  onRemoveCover: () => void
}

function CoverDigestCard(props: CoverDigestCardProps) {
  const { t } = useTranslation(['writing', 'common'])
  const landscape = props.coverRatio === '2.35_1'
  const titleText = props.title?.trim() || t('wechatPublish.untitledArticle')

  return (
    <div className="wccCard">
      <div className="wccHead">
        <span>{t('wechatPublish.coverDigestTitle')}</span>
      </div>

      <label className="wccField">
        <span>{t('wechatPublish.publishTitleAria')}</span>
        <input
          className="wccTitleInput"
          value={props.title || ''}
          aria-label={t('wechatPublish.publishTitleAria')}
          placeholder={t('wechatPublish.untitledArticle')}
          onChange={(event) => props.onTitleChange(event.target.value)}
        />
      </label>

      {/* 封面预览本身就是入口：点图也能换图，不必非去点下面的「选封面」。 */}
      <button type="button" className="wccCoverPick" onClick={props.onChooseCover} aria-label={t('wechatPublish.chooseCover')}>
        {landscape ? (
          props.coverImage ? (
            <span className="wccFeedCard">
              <span className="wccBanner"><WeChatCoverImage src={props.coverImage} alt={t('wechatPublish.bannerCoverAlt')} crop={props.crops.find(crop => crop.ratio === '2.35_1')} aspect={props.coverAspect} rotation={props.coverRotation} /></span>
              <span className="wccFeedTitle">{titleText}</span>
            </span>
          ) : (
            <span className="wccBanner empty"><ImageIcon size={21} aria-hidden="true" /></span>
          )
        ) : (
          <span className="wccRowItem">
            {props.coverImage ? (
              <span className="wccRowThumb"><WeChatCoverImage src={props.coverImage} alt={t('wechatPublish.rowCoverAlt')} crop={props.crops.find(crop => crop.ratio === '1_1')} aspect={props.coverAspect} rotation={props.coverRotation} /></span>
            ) : (
              <span className="wccRowThumb empty"><ImageIcon size={15} aria-hidden="true" /></span>
            )}
            <span className="wccRowBody">
              <span className="wccRowTitle">{titleText}</span>
              <span className="wccRowSub">{t('wechatPublish.rowSub')}</span>
            </span>
          </span>
        )}
      </button>

      <div className="wccCoverActions">
        <button type="button" className="lbBtn" onClick={props.onChooseCover}><ImageIcon size={15} />{t('wechatPublish.chooseCover')}</button>
        <button type="button" className="lbBtn" disabled={!props.coverImage} onClick={props.onRemoveCover}><Trash2 size={14} />{t('wechatPublish.removeCover')}</button>
      </div>
      {props.coverReadError && <p className="wccNote" role="alert">{t('wechatPublish.coverReadFailed')}</p>}

      <label className="wccField wccDigest">
        <span>{t('wechatPublish.digestLabel')}<small aria-hidden="true">{Array.from(props.digest).length}/120</small></span>
        <textarea
          value={props.digest}
          rows={2}
          maxLength={120}
          placeholder={t('wechatPublish.digestPlaceholder')}
          onChange={(event) => props.onChangeDigest(event.target.value)}
        />
      </label>

      <div className="wccField">
        <span>{t('wechatPublish.authorLabel')}</span>
        <input value={props.author} maxLength={40} placeholder={t('wechatPublish.authorPlaceholder')}
          aria-label={t('wechatPublish.authorLabel')}
          onChange={(event) => props.onChangeAuthor(event.target.value)} />
        {props.authors.length > 0 && <div className="wccAuthorChips" role="group" aria-label={t('wechatPublish.authorPresets')}>
          {props.authors.map(name => <button type="button" key={name} className="wccAuthorChip"
            aria-pressed={props.author.trim() === name} onClick={() => props.onChangeAuthor(name)}>{name}</button>)}
        </div>}
      </div>

      {/* 留言是 draft/add 官方字段（need_open_comment / only_fans_can_comment）；
          原创声明、赞赏等没有 API，保持后台手动操作。 */}
      <div className="wccSwitches">
        <label className="wccSwitchRow">
          <input type="checkbox" checked={props.openComment} onChange={(event) => props.onToggleComment(event.target.checked)} />
          <span>{t('wechatPublish.openComment')}</span>
        </label>
        <label className={`wccSwitchRow ${props.openComment ? '' : 'off'}`}>
          <input
            type="checkbox"
            disabled={!props.openComment}
            checked={props.openComment && props.onlyFansCanComment}
            onChange={(event) => props.onToggleFansOnly(event.target.checked)}
          />
          <span>{t('wechatPublish.fansOnly')}</span>
        </label>
      </div>
    </div>
  )
}

/**
 * WeChat MP publish helper. Renders the current chapter to themed, inline-styled
 * HTML via the ported markdown-nice pipeline (lib/wechat), shows a phone-width
 * live preview, converts article images to data URLs, then submits the draft
 * through the plugin backend and the official MP API, which uploads the
 * images and rewrites their URLs. It never auto-publishes — the final
 * "publish" step stays manual in the WeChat backend.
 */
export function WeChatPublishModal(props: Props) {
  const { t } = useTranslation(['writing', 'common'])
  const { open, markdownText, title, author } = props
  const defaultTheme = useWeChatTheme()
  const [selectedTheme, setSelectedTheme] = useState(props.draft?.themeId)
  const theme = selectedTheme ? getWeChatTheme(selectedTheme) : defaultTheme
  const [authorName, setAuthorName] = useState(props.draft?.authorName ?? author ?? '')
  // 存下来的标题也要清一遍：老版本可能把 `**标题**` 原样存进了发布设置。
  const [titleOverride, setTitleOverride] = useState(() => cleanTitleText(props.draft?.publishTitle ?? ''))
  const leading = useMemo(() => splitLeadingTitle(markdownText), [markdownText])
  const articleText = leading?.body ?? markdownText
  // 标题有三个来源：作者改过的标题、文首一级标题、宿主给的文章标题（章节名）。
  // 后两者常常带着 Markdown 标记 —— 文章第一块是加粗标题（`# **标题**`）时，
  // 或者章节名本身就存成了 `**标题**` 时。公众号标题是纯文本字段，统一清一遍；
  // 作者自己敲进输入框的内容保持原样，不做二次编辑。
  const publishTitle = titleOverride.trim() || cleanTitleText(leading?.title || title || '')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const publishInFlight = useRef(false)
  const [schedule, setSchedule] = useState(false)
  const [scheduledAt, setScheduledAt] = useState('')
  const [lastPublication, setLastPublication] = useState<WeChatPublication>()
  const [previewDevice, setPreviewDevice] = useState<'mobile' | 'desktop'>('mobile')
  const previewViewport = useRef<HTMLDivElement>(null)
  const [previewDocument, setPreviewDocument] = useState<Document | null>(null)
  const [previewWidth, setPreviewWidth] = useState<number>(PREVIEW_WIDTHS.desktop)
  const [previewTime] = useState(() => new Date())
  const deviceWidth = PREVIEW_WIDTHS[previewDevice]
  const previewScale = Math.min(1, previewWidth / deviceWidth)
  const [compactPane, setCompactPane] = useState<'preview' | 'settings'>('preview')
  // An already applied cover remains usable as a regular image in a saved draft.
  const savedArtwork = props.draft?.coverArtwork?.src
  const [coverImage, setCoverImage] = useState(savedArtwork ?? props.draft?.coverImage ?? '')
  // 封面来源。coverMediaID 非空表示选自公众号素材库（发布时直接引用
  // media_id）；为空则按本地图片处理，发布时上传并换取永久 media_id。
  const [coverMediaID, setCoverMediaID] = useState(savedArtwork ? '' : props.draft?.coverMediaID ?? '')
  const [coverFraming, setCoverFraming] = useState<CoverFramings>(savedArtwork ? {} : props.draft?.coverFraming ?? {})
  const [coverRotation, setCoverRotation] = useState<CoverRotation>(savedArtwork ? 0 : props.draft?.coverRotation ?? 0)
  const [coverDimensions, setCoverDimensions] = useState<{ src: string; width: number; height: number }>()
  const [accountName, setAccountName] = useState('')
  const [savedAuthors, setSavedAuthors] = useState<string[]>([])
  const [coverPickerOpen, setCoverPickerOpen] = useState(false)
  const [coverRatio, setCoverRatio] = useState<CoverRatio>(props.draft?.coverMode === '1_1' ? '1_1' : '2.35_1')
  const coverSize = coverDimensions?.src === coverImage ? coverDimensions : undefined
  const orientedCover = coverSize?.width && coverSize.height ? orientCoverSize(coverSize.width, coverSize.height, coverRotation) : undefined
  const coverCrops = orientedCover
    ? COVER_RATIOS.map(ratio => fitCoverCrop(ratio, orientedCover.width, orientedCover.height, coverFraming[ratio]))
    : []
  const chooseCover = (cover: CoverChoice) => {
    setCoverImage(cover.src)
    setCoverMediaID(cover.mediaID)
    setCoverRatio(cover.ratio)
    setCoverFraming(cover.framing)
    setCoverRotation(cover.rotation)
  }
  // 留言配置直接对应 draft/add 的 need_open_comment / only_fans_can_comment。
  const [openComment, setOpenComment] = useState(props.draft?.openComment ?? false)
  const [onlyFansCanComment, setOnlyFansCanComment] = useState(props.draft?.onlyFansCanComment ?? false)
  const [digest, setDigest] = useState(props.draft?.digest ?? '')
  // 正文素材：从公众号素材库插进正文的图片。只记在发布配置里，不进文稿；位置按锚点段落的文字对位。
  const [bodyMaterials, setBodyMaterials] = useState<BodyMaterial[]>(() => normalizeBodyMaterials(props.draft?.bodyMaterials))
  // 预览里右键段落选好的落点，等素材库里选定一张后写进 bodyMaterials。
  const [materialTarget, setMaterialTarget] = useState<{ side: BodyMaterial['side']; index: number } | null>(null)
  const [materialPickerOpen, setMaterialPickerOpen] = useState(false)
  // Article image src → base64 data URL, resolved lazily when the modal opens.
  // Used to show images in the preview and carry bytes into the draft.
  const [images, setImages] = useState<{ key: string; data: Record<string, string>; errors: string[] }>()
  // 位图化后的 mermaid 图表，按源码索引。图表在公众号里只能是图片，所以它们
  // 之后完全按正文图片处理：预览内联 data URL，发草稿时随图片一起上传。
  const [diagrams, setDiagrams] = useState<{ doc: JSONContent; pngs: Map<string, MermaidPng>; error?: string }>()
  // Keep the initial state empty so each selected theme can expose its own
  // authored defaults. A slider writes an explicit override only after the
  // user adjusts it.
  const [styleOverrides, setStyleOverrides] = useState<WeChatStyleOverrides>(props.draft?.styleOverrides ?? {})
  const usingIcons = styleOverrides.sectionMark === 'icon'
  const iconLibrary = useChapterIconLibrary(open && usingIcons)
  const icons = iconLibrary.library?.icons ?? EMPTY_CHAPTER_ICONS
  const iconOpacity = chapterIconSettings(styleOverrides.chapterIcon).opacity
  const [readingIcons, setReadingIcons] = useState(false)
  const [preparedIcons, setPreparedIcons] = useState<{ icons: readonly ChapterIcon[]; opacity: number; data: Record<string, string>; error?: string }>()
  const currentIcons = preparedIcons?.icons === icons && preparedIcons.opacity === iconOpacity ? preparedIcons : undefined
  const iconImageData = usingIcons ? currentIcons?.data ?? EMPTY_IMAGES : EMPTY_IMAGES
  // 标题文字转 PNG：微信不认本机字体，所以把标题按主题排版画成位图再贴进正文。
  // settings 的引用要稳定，否则每动一次滑杆都会重画一遍标题。
  const headingSettings = useMemo(() => styleOverrides.headingImage ?? EMPTY_HEADING, [styleOverrides.headingImage])
  const usingHeadingPngs = !!headingSettings.enabled
  const fontLibrary = useSystemFonts(open)
  useEffect(() => {
    if (!open || !usingIcons || !iconLibrary.library) return
    let active = true
    void chapterIconImages(icons, { opacity: iconOpacity }).then(data => {
      if (active) setPreparedIcons({ icons, opacity: iconOpacity, data })
    }).catch(error => {
      if (active) setPreparedIcons({ icons, opacity: iconOpacity, data: {}, error: String(error instanceof Error ? error.message : error) })
    })
    return () => { active = false }
  }, [open, usingIcons, icons, iconOpacity, !!iconLibrary.library])
  useEffect(() => {
    if (!open) return
    setAuthorName(props.draft?.authorName ?? author ?? '')
  }, [open, author])

  useEffect(() => {
    props.onDraftChange?.({ publishTitle: titleOverride, authorName, coverImage, coverMediaID, coverMode: coverRatio, coverFraming, coverRotation, openComment, onlyFansCanComment, digest, styleOverrides, themeId: selectedTheme, bodyMaterials })
  }, [titleOverride, authorName, coverImage, coverMediaID, coverFraming, coverRatio, coverRotation, openComment, onlyFansCanComment, digest, styleOverrides, selectedTheme, bodyMaterials, props.onDraftChange])

  useEffect(() => {
    if (!open || !coverImage) return
    const image = new Image()
    image.referrerPolicy = 'no-referrer'
    image.onload = () => setCoverDimensions({ src: coverImage, width: image.naturalWidth, height: image.naturalHeight })
    image.onerror = () => setCoverDimensions({ src: coverImage, width: 0, height: 0 })
    image.src = coverImage
    return () => { image.onload = null; image.onerror = null }
  }, [open, coverImage])

  useEffect(() => {
    if (!open || props.accountSettingsOpen) return
    let active = true
    void publishingApi.getWeChatMPConfig().then(config => {
      if (!active) return
      setAccountName(config.account_name || '')
      setSavedAuthors(config.authors ?? [])
      // 账号里配好的默认作者只在本地草稿还没写过作者时补位。
      if (config.default_author) setAuthorName(current => current.trim() ? current : config.default_author)
    }).catch(() => {})
    return () => { active = false }
  }, [open, props.accountSettingsOpen])

  useEffect(() => {
    const viewport = previewViewport.current
    if (!open || !viewport || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setPreviewWidth(entry.contentRect.width)
    })
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [open])

  const parsed = useScheduledValue<JSONContent | null>(() => {
    if (!open) return null
    return docFromMarkdown(articleText || '') as JSONContent
  }, [open, articleText], null)
  const doc = parsed.value

  const articleImages = useMemo(() => collectArticleImages(doc), [doc])
  // 正文素材按锚点文字对位到正文块；对不上的进 lost，预览和发布内容里都不带。
  const bodyBlocks = useMemo(() => (doc?.content as JSONContent[] | undefined) ?? [], [doc])
  const bodyResolution = useMemo(() => resolveBodyMaterials(bodyBlocks, bodyMaterials), [bodyBlocks, bodyMaterials])
  // 正文和素材块混排后的顺序：渲染按它输出，预览右键也按它把被点的顶层块反查回来。
  const bodyLayout = useMemo(() => bodyMaterialLayout(bodyBlocks.length, bodyResolution.insertions), [bodyBlocks, bodyResolution])
  const imageKey = JSON.stringify([...new Set(articleImages.map(image => image.src).filter(shouldUploadToWechat))].sort())
  const imageSrcs = useMemo(() => JSON.parse(imageKey) as string[], [imageKey])
  const currentImages = images?.key === imageKey ? images : undefined
  const imageData = currentImages?.data ?? EMPTY_IMAGES
  const imageErrors = currentImages?.errors ?? EMPTY_IMAGE_ERRORS
  const imgLoading = imageSrcs.length > 0 && !currentImages
  const currentDiagrams = diagrams && diagrams.doc === doc ? diagrams : undefined
  const mermaidPngs = currentDiagrams?.pngs ?? EMPTY_MERMAID

  // 图表渲染是异步的，导出管线是同步的：开面板时先全部位图化备好。
  useEffect(() => {
    if (!open || !doc) return
    let cancelled = false
    void (async () => {
      const rendered = await collectMermaidPngsFromJson(doc as never)
      if (!cancelled) setDiagrams({ doc, pngs: rendered })
    })().catch(error => { if (!cancelled) setDiagrams({ doc, pngs: EMPTY_MERMAID, error: String(error) }) })
    return () => {
      cancelled = true
    }
  }, [open, doc])

  // 图表位图的假 src → data URL，和 imageData 合成同一张解析表。
  const mermaidImageData = useMemo(() => {
    const map: Record<string, string> = {}
    for (const [source, png] of mermaidPngs) map[mermaidImageSrc(source)] = png.dataUrl
    return map
  }, [mermaidPngs])

  // Resolve article images before handing the draft to the native page. Remote
  // URLs are fetched by the desktop backend, which avoids browser CORS limits.
  useEffect(() => {
    if (!open || imageSrcs.length === 0) return
    let cancelled = false
    ;(async () => {
      const map: Record<string, string> = {}
      const results = await Promise.all(
        imageSrcs.map(async (src) => {
          try {
            return { src, dataUrl: await publishingApi.readImageAsDataURL(src) }
          } catch {
            return { src, dataUrl: '' }
          }
        }),
      )
      const failed: string[] = []
      results.forEach(({ src, dataUrl }) => {
        if (dataUrl) map[src] = dataUrl
        else failed.push(src)
      })
      if (!cancelled) {
        setImages({ key: imageKey, data: map, errors: failed })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [open, imageKey, imageSrcs])

  // The preview, clipboard and draft share the body renderer. Only image URLs differ.
  const buildHtml = useCallback(
    (resolveImage: (src: string) => string): string => {
      if (!doc) return ''
      return exportWechatHtmlFromJson(doc, theme, styleOverrides, {
        resolveImage,
        mermaidPngs,
        chapterIcons: usingIcons ? icons : EMPTY_CHAPTER_ICONS,
        bodyMaterials: bodyResolution.insertions,
      })
    },
    [doc, theme, styleOverrides, mermaidPngs, usingIcons, icons, bodyResolution],
  )

  const rendered = useScheduledValue(
    () => open ? buildHtml(src => imageData[src] || mermaidImageData[src] || iconImageData[src] || src) : '',
    [open, imageData, mermaidImageData, iconImageData, buildHtml],
    '',
  )
  const html = rendered.value
  // 标题 PNG 与正文图片共用同一份「图片仍是占位符」的正文：预览和发草稿都从它
  // 派生，标题的 outerHTML 在两个阶段才完全一致，画出来的 PNG 才对得上号。
  // 章节图标会进 h1，所以不能拿已解析成 data URL 的 html 去比。
  const headingHtml = useMemo(
    () => open && usingHeadingPngs ? buildHtml(src => src) : '',
    [open, usingHeadingPngs, buildHtml],
  )
  const [preparedHeadings, setPreparedHeadings] = useState<{ html: string; pngs: HeadingPng[]; error?: string }>()
  const headingResolver = useCallback(
    (src: string) => imageData[src] || mermaidImageData[src] || iconImageData[src] || src,
    [imageData, mermaidImageData, iconImageData],
  )
  useEffect(() => {
    if (!open || !usingHeadingPngs || !headingHtml || !fontLibrary.ready) return
    const controller = new AbortController()
    void collectHeadingPngs(headingHtml, headingSettings, {
      fonts: fontLibrary.fonts,
      resolveImage: headingResolver,
      signal: controller.signal,
    }).then(pngs => {
      if (!controller.signal.aborted) setPreparedHeadings({ html: headingHtml, pngs })
    }).catch(error => {
      if (controller.signal.aborted) return
      setPreparedHeadings({ html: headingHtml, pngs: [], error: error instanceof Error ? error.message : String(error) })
    })
    return () => controller.abort()
  }, [open, usingHeadingPngs, headingHtml, headingSettings, fontLibrary.ready, fontLibrary.fonts, headingResolver])
  const currentHeadings = preparedHeadings?.html === headingHtml ? preparedHeadings : undefined
  // 标题位图的假 src → data URL，只供预览用；发草稿时留着占位符让后端换成 mmbiz 地址。
  const headingImageData = useMemo(() => {
    const map: Record<string, string> = {}
    for (const png of currentHeadings?.pngs ?? []) map[png.source] = png.dataUrl
    return map
  }, [currentHeadings])
  const headingsPending = usingHeadingPngs && !currentHeadings
  const previewHtml = useMemo(() => {
    if (!currentHeadings?.pngs.length) return html
    return applyHeadingPngs(headingHtml, currentHeadings.pngs, src => headingImageData[src] || headingResolver(src))
  }, [currentHeadings, headingHtml, headingImageData, headingResolver, html])
  const iconsPending = usingIcons && (readingIcons || iconLibrary.busy || !iconLibrary.library || !currentIcons)
  const previewPending = !!props.updating || parsed.pending || rendered.pending || imgLoading || (!!doc && !currentDiagrams) || iconsPending || headingsPending;
  const previewError = parsed.error || rendered.error || currentDiagrams?.error || (usingIcons && (iconLibrary.error || currentIcons?.error)) || (usingHeadingPngs && currentHeadings?.error)

  const [previewMenu, setPreviewMenu] = useState<PreviewMenuTarget | null>(null)
  const previewFrame = useRef<HTMLIFrameElement>(null)
  // 监听器只在预览文档换掉时重挂；处理逻辑走 ref，读到的始终是最新一次的排列结果。
  const previewContextMenu = useRef<(event: MouseEvent) => void>(() => {})
  previewContextMenu.current = event => {
    const frame = previewFrame.current
    const root = previewDocument?.querySelector('.wxArticleBody')?.firstElementChild
    const target = event.target
    // 预览文档是另一个 realm，不能用 instanceof Element，按 nodeType 认元素。
    const element = target && 'nodeType' in target && target.nodeType === 1 ? target as Element : null
    if (!frame || !root || !element) return
    const index = Array.from(root.children).findIndex(section => section.contains(element))
    // 点在正文块之外（标题栏、读者栏）：不拦浏览器自己的菜单。
    if (index < 0) return
    event.preventDefault()
    const entry = bodyLayout[index]
    if (!entry) return
    // 预览 iframe 被 CSS 缩放过：预览里的坐标要按缩放比换算回插件页面。
    const rect = frame.getBoundingClientRect()
    setPreviewMenu({ x: rect.left + event.clientX * previewScale, y: rect.top + event.clientY * previewScale, ...entry })
  }
  useEffect(() => {
    if (!previewDocument) return
    const handler = (event: MouseEvent) => previewContextMenu.current(event)
    previewDocument.addEventListener('contextmenu', handler)
    return () => previewDocument.removeEventListener('contextmenu', handler)
  }, [previewDocument])

  const emptyText = t('wechatPublish.previewEmpty')
  useLayoutEffect(() => {
    if (open && previewDocument) updateWeChatPreview(previewDocument, previewHtml, {
      title: publishTitle.trim(), author: authorName.trim(), account: accountName, previewTime, comments: openComment, emptyText,
    })
  }, [open, previewDocument, previewHtml, publishTitle, authorName, accountName, previewTime, openComment, emptyText])

  if (!open) return null

  const handleCopy = async () => {
    if (!previewHtml || previewPending || previewError) return;
    setError('')
    setStatus('')
    try {
      if (props.checkCurrent && !await props.checkCurrent()) return
      await copyWeChatHtml(previewHtml, toWeChatPlain(previewHtml))
      setCopied(true)
      setStatus(t('wechatPublish.copyOk'))
      window.setTimeout(() => setCopied(false), 1800)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }

  const chooseMaterial = (side: BodyMaterial['side'], index: number) => {
    setPreviewMenu(null)
    setError('')
    setMaterialTarget({ side, index })
    setMaterialPickerOpen(true)
  }
  const insertBodyMaterial = (material: WeChatMPMaterial) => {
    setMaterialPickerOpen(false)
    const target = materialTarget
    setMaterialTarget(null)
    if (!target) return
    // 素材没有微信图床地址就进不了正文（接口偶尔不回链接）。
    if (!isWeChatCdnImage(material.url)) { setError(t('wechatPublish.bodyMaterialNoUrl')); return }
    setBodyMaterials(current => [...current, {
      id: crypto.randomUUID(), media_id: material.media_id, url: material.url, name: material.name,
      side: target.side, anchor: blockAnchor(bodyBlocks[target.index]), index: target.index,
    }])
  }
  const removeBodyMaterial = (id: string) => {
    setPreviewMenu(null)
    setBodyMaterials(current => current.filter(material => material.id !== id))
  }

  const handlePublishToWeChat = async () => {
    if (publishInFlight.current) return
    if (previewPending || previewError) { setError('请等待预览生成完成'); return }
    if (!previewHtml.trim()) { setError(t('wechatPublish.noContent')); return }
    if (!publishTitle.trim()) { setCompactPane('settings'); setError(t('wechatPublish.titleRequired')); return }
    // Narrowed once here so the draft payload below doesn't repeat the guard.
    const articleTitle = publishTitle.trim()
    if (!coverImage.trim()) { setCompactPane('settings'); setError(t('wechatPublish.coverRequired')); return }
    if (!coverCrops.length) { setCompactPane('settings'); setError(t('wechatPublish.coverReadFailed')); return }
    const time = new Date(scheduledAt)
    if (schedule && (!Number.isFinite(time.getTime()) || time.getTime() <= Date.now())) {
      setCompactPane('settings')
      setError('请选择未来的发表时间')
      return
    }

    publishInFlight.current = true
    setPublishing(true)
    setError('')
    setStatus('')

    try {
      // 1. 检查配置
      const config = await publishingApi.getWeChatMPConfig()
      if (props.checkCurrent && !await props.checkCurrent()) return
      if (!config.secret_configured) {
        setCompactPane('settings')
        setError(t('wechatPublish.configMissing'))
        return
      }

      // 2. 封面两条通道：选自公众号素材库的封面直接引用永久 media_id，不搬
      //    字节；本地选择的必须转成 data URL（/creation-image/ 路径由后端读成
      //    base64，再把微信不支持的 webp/bmp/svg 等重编码为 jpg/png，避免
      //    40113 unsupported file type），上传换取永久 media_id。
      let thumbMediaID = ''
      let thumbDataURL = ''
      if (coverMediaID) {
        thumbMediaID = coverMediaID
      } else {
        let coverDataURL = coverImage.trim()
        if (!/^data:image\//i.test(coverDataURL)) {
          coverDataURL = await publishingApi.readImageAsDataURL(coverDataURL)
        }
        thumbDataURL = await wechatSafeImage(coverDataURL, t('wechatPublish.labelCover'))
        if (!thumbDataURL) {
          setError(t('wechatPublish.coverReadFailed'))
          return
        }
      }

      // Unreadable article images would stay as /creation-image/... links in the draft
      // body, which WeChat never renders — a "success" with dead images. Block
      // here instead of letting the user ship a broken draft.
      if (imageErrors.length > 0) {
        setError(t('wechatPublish.imageErrorsBlocked', { n: imageErrors.length }))
        return
      }

      // 3. 正文图片保持原始 src（后端据此替换成微信 CDN 地址），但字节也要
      //    转成微信接受的格式后再上传。
      setStatus(imageSrcs.length > 0 || mermaidPngs.size > 0 || (currentHeadings?.pngs.length ?? 0) > 0 ? t('wechatPublish.uploadingImages') : t('wechatPublish.creatingDraft'))

      const images: WeChatMPDraftImage[] = await Promise.all(
        imageSrcs
          .filter((src) => imageData[src])
          .map(async (src) => ({ placeholder: src, data_url: await wechatSafeImage(imageData[src]) })),
      )

      // 图表位图同样要上传：正文里留的是它的假 src，后端按 placeholder 替换成
      // mmbiz 地址。少了这一步，图表在发出去的文章里就是死图。
      images.push(
        ...(await Promise.all(
          Object.entries(mermaidImageData).map(async ([src, dataUrl]) => ({
            placeholder: src,
            data_url: await wechatSafeImage(dataUrl),
          })),
        )),
      )

      const draftContent = currentHeadings?.pngs.length
        ? applyHeadingPngs(headingHtml, currentHeadings.pngs, (src) => src)
        : buildHtml((src) => src)
      images.push(...Object.entries(iconImageData).filter(([src]) => draftContent.includes(src)).map(([src, data_url]) => ({ placeholder: src, data_url })))
      // 标题位图走和正文图片同一条 uploadimg 通道（1 MiB 上限由 collectHeadingPngs 保证）。
      // 正文里只留占位符，后端上传后换成 mmbiz 地址。
      images.push(...(currentHeadings?.pngs ?? [])
        .filter((png) => draftContent.includes(png.source))
        .map((png) => ({ placeholder: png.source, data_url: png.dataUrl })))

      const payload: WeChatMPDraftInput = {
        title: articleTitle,
        author: authorName.trim(),
        content: draftContent,
        // Array.from splits by code point so a trailing emoji isn't cut into
        // an orphan surrogate pair (substring would send half a glyph).
        digest: digest.trim() || Array.from(articleTitle).slice(0, 54).join(''),
        thumb_media_id: thumbMediaID,
        thumb_data_url: thumbDataURL,
        cover_rotation: coverRotation,
        cover_crops: coverCrops,
        need_open_comment: openComment,
        only_fans_can_comment: openComment && onlyFansCanComment,
        images,
      }

      if (schedule) {
        const plan = await publishingApi.schedulePublication(payload, time.toISOString())
        setLastPublication(plan)
        setSchedule(false)
        setScheduledAt('')
        setStatus(`已安排定时发表 · ${new Date(plan.at).toLocaleString('zh-CN', { hour12: false })}`)
        return
      }
      const result = await publishingApi.createWeChatMPDraft(payload)
      setStatus(
        result.failed_images > 0
          ? t('wechatPublish.draftFailedImages', { message: result.message, n: result.failed_images })
          : t('wechatPublish.draftOk', { message: result.message, mediaId: result.media_id }),
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      publishInFlight.current = false
      setPublishing(false)
    }
  }

  const themeStyle = getWeChatThemeStyle(theme, styleOverrides)
  // 主题自带默认记号（清绿分节=01、暖墨随笔=///、黑白留白=堆叠序号）。面板第一项
  // 「主题默认」表示不覆盖，让主题自己决定标题样式；只有选了具体记号才写进 styleOverrides。
  const sectionMark = styleOverrides.sectionMark ?? theme.sectionMark ?? 'none'
  const usingThemeMark = styleOverrides.sectionMark === undefined
  const markOptions = [
    ['theme', t('wechatPublish.sectionMarkTheme')],
    ['number', t('wechatPublish.sectionMarkNumber')],
    ['badge', t('wechatPublish.sectionMarkBadge')],
    ['slash', t('wechatPublish.sectionMarkSlash')],
    ['bar', t('wechatPublish.sectionMarkBar')],
    ['center-underline', t('wechatPublish.sectionMarkCenterUnderline')],
    ['icon', t('wechatPublish.sectionMarkIcon')],
  ] as const
  const rangeFields = [
    ['fontSize', t('wechatPublish.fieldFontSize'), 'px', 13, 20, 1],
    ['lineHeight', t('wechatPublish.fieldLineHeight'), '', 1.4, 2.4, 0.1],
    ['letterSpacing', t('wechatPublish.fieldLetterSpacing'), 'px', -1, 2, 0.1],
    ['paragraphSpacing', t('wechatPublish.fieldParagraphSpacing'), 'em', 0, 1.4, 0.1],
    ['headingScale', t('wechatPublish.fieldHeadingScale'), '', 0.8, 1.3, 0.05],
    ['contentPadding', t('wechatPublish.fieldContentPadding'), 'px', 0, 32, 1],
  ] as const

  const previewBusy = previewPending || !!previewError

  return (
    <section className="wechatPublishWorkspace" aria-label={t('wechatPublish.ariaLabel')}>
      <LoadingBar active={!props.accountSettingsOpen && !previewError && (previewPending || !previewDocument)} label="正在加载公众号预览" />
      <div className="wechatCompactNav" role="group" aria-label={t('wechatPublish.workspacePanes')}>
        <button type="button" aria-pressed={compactPane === 'preview'} onClick={() => setCompactPane('preview')}>{t('wechatPublish.previewTitle')}</button>
        <button type="button" aria-pressed={compactPane === 'settings'} onClick={() => setCompactPane('settings')}>{t('wechatPublish.settingsTitle')}</button>
      </div>
      <div className="wechatPublishBody" data-compact-pane={compactPane}>
        <section className="wechatPublishPreview" data-pane="preview" aria-label={t('wechatPublish.previewTitle')}>
          <div className="wechatPaneHeader wechatPreviewBar">
            <span className="wechatPreviewHeading">{t('wechatPublish.previewTitle')}</span>
            <div className="wechatPreviewDevices" role="group" aria-label={t('wechatPublish.previewDevices')}>
              <button type="button" aria-pressed={previewDevice === 'mobile'} onClick={() => setPreviewDevice('mobile')}><Smartphone size={14} />{t('wechatPublish.previewMobile')}</button>
              <button type="button" aria-pressed={previewDevice === 'desktop'} onClick={() => setPreviewDevice('desktop')}><Monitor size={15} />{t('wechatPublish.previewDesktop')}</button>
            </div>
            <ThemePicker value={theme.id} onChange={id => { setSelectedTheme(id); setThemeId(id) }} />
            <div className="wechatPreviewActions">
              <button type="button" className="publisherUtility wechatPreviewCopy" disabled={!previewHtml || previewBusy} onClick={() => void handleCopy()}>
                {copied ? <Check size={14} /> : <Copy size={14} />}
                {copied ? t('wechatPublish.copied') : t('wechatPublish.copyHtml')}
              </button>
              {/* 发布放在「复制排版正文」后面：先复制、再发草稿，是面板里的固定顺序。 */}
              <button type="button" className="lbBtn primary wechatPublishPrimary" onClick={() => void handlePublishToWeChat()} disabled={publishing || imgLoading || previewBusy}>
                {publishing ? <Loader2 size={15} className="wechatSpin" /> : <Send size={15} />}
                {publishing ? t('wechatPublish.publishing') : schedule ? '安排定时发表' : t('wechatPublish.publish')}
              </button>
            </div>
          </div>
          <div className="wechatPreviewViewport" ref={previewViewport} data-device={previewDevice} aria-busy={previewPending}>
            <div className="wechatPreviewFrame" style={{ width: deviceWidth * previewScale }}>
              {/* The native WebKit navigation policy requires a same-origin URL. */}
              <iframe className="wechatPreviewScreen" ref={previewFrame} title={t('wechatPublish.previewFrameTitle')} src={previewFrameUrl} sandbox="allow-same-origin"
                onLoad={event => {
                  const doc = event.currentTarget.contentDocument
                  setPreviewDocument(doc?.querySelector('.wxArticleBody') ? doc : null)
                }}
                style={{ width: deviceWidth, height: `${100 / previewScale}%`, transform: `scale(${previewScale})` }} />
            </div>
          </div>
        </section>

        <aside className="wechatPublishSettings" data-pane="settings" aria-label={t('wechatPublish.settingsTitle')}>
          <div className="wechatPaneHeader">
            <span><SlidersHorizontal size={14} /> {t('wechatPublish.settingsTitle')}</span>
            <div className="publisherUtilities">{props.materialsAction}{props.settingsAction}</div>
          </div>

          <div className="wechatPublishSettingsBody">
            {/* 封面与摘要卡片：公众号后台同款视觉，卡片即表单、所见即所得。 */}
            <CoverDigestCard
              title={publishTitle}
              onTitleChange={setTitleOverride}
              author={authorName}
              authors={savedAuthors}
              digest={digest}
              coverImage={coverImage}
              coverRatio={coverRatio}
              crops={coverCrops}
              coverAspect={orientedCover && orientedCover.width / orientedCover.height}
              coverRotation={coverRotation}
              coverReadError={coverSize?.width === 0}
              openComment={openComment}
              onlyFansCanComment={onlyFansCanComment}
              onChangeAuthor={setAuthorName}
              onChangeDigest={setDigest}
              onToggleComment={setOpenComment}
              onToggleFansOnly={setOnlyFansCanComment}
              onChooseCover={() => setCoverPickerOpen(true)}
              onRemoveCover={() => chooseCover({ src: '', mediaID: '', ratio: coverRatio, framing: {}, rotation: 0 })}
            />

            {coverPickerOpen && (
              <WeChatCoverPicker current={{ src: coverImage, mediaID: coverMediaID, ratio: coverRatio, framing: coverFraming, rotation: coverRotation }}
                articleImages={articleImages}
                onClose={() => setCoverPickerOpen(false)} onPick={chooseCover} />
            )}

            <WeChatBodyMaterials materials={bodyMaterials} lost={bodyResolution.lost}
              onRemove={id => setBodyMaterials(current => current.filter(material => material.id !== id))} />

            {imageSrcs.length > 0 && (
              <div className="wechatImageNote">
                <ImageIcon size={14} />
                <span>
                  {imgLoading
                    ? t('wechatPublish.preparingImages', { n: imageSrcs.length })
                    : imageErrors.length > 0
                      ? t('wechatPublish.brokenImages', { n: imageErrors.length })
                      : t('wechatPublish.imagesWillUpload', { n: imageSrcs.length })}
                </span>
              </div>
            )}

            <WeChatPublishSchedule scheduled={schedule} at={scheduledAt} onScheduled={setSchedule} onTime={setScheduledAt}
              newest={lastPublication} disabled={publishing} />
            <section className="wechatStyleSection" aria-label={t('wechatPublish.styleSectionLabel')}>
              <h2>{t('wechatPublish.styleSectionLabel')}</h2>
              <p className="wechatThemeDesc">{t('wechatPublish.themeInToolbarHint')}</p>
              <div className="wechatStyleGrid">
                {rangeFields.map(([key, label, unit, min, max, step]) => {
                  const value = themeStyle[key]
                return (
                  <label className="wechatRangeField" key={key}>
                    <span>{label} <b>{key === 'lineHeight' || key === 'headingScale' ? value.toFixed(2) : value}{unit}</b></span>
                    <input
                      type="range"
                      min={min}
                      max={max}
                      step={step}
                      value={value}
                      onChange={(event) => setStyleOverrides((current) => ({ ...current, [key]: Number(event.target.value) }))}
                    />
                  </label>
                )
                })}
              </div>
              <div className="wechatMarkField">
                <span>{t('wechatPublish.sectionMarkLabel')}</span>
                <div className="wechatMarkOptions" role="group" aria-label={t('wechatPublish.sectionMarkLabel')}>
                  {markOptions.map(([mark, label]) => (
                    <button key={mark} type="button"
                      aria-pressed={mark === 'theme' ? usingThemeMark : !usingThemeMark && sectionMark === mark}
                      onClick={() => setStyleOverrides(current => {
                        if (mark !== 'theme') return { ...current, sectionMark: mark }
                        // 「主题默认」= 删掉这条覆盖，回落到主题自己的标题样式。
                        const next = { ...current }
                        delete next.sectionMark
                        return next
                      })}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <WeChatHeadingImages settings={headingSettings} library={fontLibrary}
                onChange={headingImage => setStyleOverrides(current => ({ ...current, headingImage }))} />
              {usingIcons && <WeChatChapterIcons icons={icons} settings={styleOverrides.chapterIcon}
                busy={iconLibrary.busy || publishing} error={iconLibrary.error} onReload={() => void iconLibrary.reload()} onSave={iconLibrary.save}
                onReading={setReadingIcons} onChange={chapterIcon => setStyleOverrides(current => ({ ...current, chapterIcon }))} />}
            </section>
          </div>
        </aside>
      </div>

      {/* 素材库的选择模式：由预览右键菜单打开，选定一张后插到右键的那一段旁边。 */}
      {materialPickerOpen && <Suspense fallback={<LoadingBar label="正在打开素材库" />}>
        <WeChatMaterialLibrary onClose={() => { setMaterialPickerOpen(false); setMaterialTarget(null) }} onPick={insertBodyMaterial} />
      </Suspense>}
      {previewMenu && <PreviewMenu target={previewMenu} onClose={() => setPreviewMenu(null)}
        onInsert={chooseMaterial} onRemove={removeBodyMaterial} />}

      {(status || error || previewError) && (
        <div className="wechatPublishMsg">
          {previewError && <p role="alert" className="settingsErr">{previewError}</p>}
          {status && <div role="status" className="settingsOk">{status}</div>}
          {error && <div role="alert" className="settingsErr">{error}</div>}
        </div>
      )}
    </section>
  )
}

/** 预览里被右键的位置：换算到插件页面坐标系，并记下它是文章的第几块或哪条素材。 */
type PreviewMenuTarget = { x: number; y: number } & BodyLayoutEntry

/**
 * 预览里的右键菜单：正文块给出「上/下方插入素材」，素材块给出「删除」。
 * 预览文档只放文章内容，菜单画在插件页面上，坐标已按 iframe 的缩放比换算过。
 */
function PreviewMenu({ target, onClose, onInsert, onRemove }: {
  target: PreviewMenuTarget
  onClose: () => void
  onInsert: (side: BodyMaterial['side'], index: number) => void
  onRemove: (id: string) => void
}) {
  const { t } = useTranslation(['writing', 'common'])
  const menu = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  // 贴近视口边缘时往回收，别让菜单被裁掉。
  useLayoutEffect(() => {
    const node = menu.current
    if (!node) return
    const rect = node.getBoundingClientRect()
    const shiftX = Math.max(0, rect.right - window.innerWidth + 8)
    const shiftY = Math.max(0, rect.bottom - window.innerHeight + 8)
    if (shiftX || shiftY) node.style.transform = `translate(${-shiftX}px, ${-shiftY}px)`
  }, [target])
  return (
    <div className="wechatPreviewMenuLayer" onContextMenu={event => { event.preventDefault(); onClose() }}
      onPointerDown={event => { if (event.target === event.currentTarget) onClose() }}>
      <div className="wechatPreviewMenu" role="menu" ref={menu} style={{ left: target.x, top: target.y }}>
        {target.kind === 'material'
          ? <button type="button" role="menuitem" onClick={() => onRemove(target.material.id)}>
              <Trash2 size={14} />{t('wechatPublish.previewRemoveMaterial')}
            </button>
          : <>
            <button type="button" role="menuitem" onClick={() => onInsert('after', target.index)}>
              <ImagePlus size={14} />{t('wechatPublish.previewInsertBelow')}
            </button>
            <button type="button" role="menuitem" onClick={() => onInsert('before', target.index)}>
              <ImagePlus size={14} />{t('wechatPublish.previewInsertAbove')}
            </button>
          </>}
      </div>
    </div>
  )
}
