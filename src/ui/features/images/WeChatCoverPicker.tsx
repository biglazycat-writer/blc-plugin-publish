import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Cloud, Crop, FolderOpen, Image as ImageIcon, Loader2, Search, Upload, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { publishingApi, readImage, sdk } from '../../bridge/publishing-api'
import type { WeChatMPMaterial } from '../../types/models'
import { orientCoverSize, rotateCoverFraming, type CoverFramings, type CoverRatio, type CoverRotation } from '../../../cover-crop'
import { WeChatCoverCropper } from '../writing/modals/WeChatCoverCropper'
import { imagePreview, type ImagePreview } from './image-preview'
import { useInfiniteScroll } from './use-infinite-scroll'
import './image-picker.css'

export type CoverChoice = {
  src: string
  mediaID: string
  ratio: CoverRatio
  framing: CoverFramings
  rotation: CoverRotation
}
export type ArticleCoverImage = { src: string; name: string }
type PickerProps = { current: CoverChoice; articleImages?: readonly ArticleCoverImage[]; onClose: () => void; onPick: (cover: CoverChoice) => void }
type CoverSource = ArticleCoverImage & { mediaID?: string }
type Source = 'workspace' | 'wechat'
type LibraryProps = { selected?: CoverSource; onSelect: (image: CoverSource) => void }
type LibraryImage = Awaited<ReturnType<typeof sdk.images.list>>['items'][number]
type Thumbnail = { image?: ImagePreview; error?: string }
const NO_ARTICLE_IMAGES: readonly ArticleCoverImage[] = []

export function WeChatCoverPicker(props: PickerProps) {
  return createPortal(<CoverPickerDialog {...props} />, document.body)
}

function CoverPickerDialog({ current, articleImages, onClose, onPick }: PickerProps) {
  const { t } = useTranslation(['writing', 'common'])
  const titleId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const [source, setSource] = useState<Source>(current.mediaID ? 'wechat' : 'workspace')
  const [visited, setVisited] = useState({ workspace: !current.mediaID, wechat: !!current.mediaID })
  const [pane, setPane] = useState<'images' | 'editor'>(current.src ? 'editor' : 'images')
  const [selection, setSelection] = useState<CoverSource | undefined>(() => current.src
    ? { src: current.src, mediaID: current.mediaID, name: t('wechatPublish.currentCover') }
    : undefined)
  const [ratio, setRatio] = useState(current.ratio)
  const [readingFile, setReadingFile] = useState(false)
  const [framing, setFraming] = useState(current.framing)
  const [rotation, setRotation] = useState(current.rotation)
  const [loaded, setLoaded] = useState<{ selection: CoverSource; src: string; width: number; height: number }>()
  const [error, setError] = useState<{ selection: CoverSource; message: string }>()
  const [reload, setReload] = useState(0)
  const image = loaded?.selection === selection ? loaded : undefined
  const readError = error?.selection === selection ? error : undefined

  useEffect(() => {
    const element = dialog.current
    const previous = document.activeElement
    element?.showModal()
    return () => {
      if (element?.open) element.close()
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])

  useEffect(() => {
    if (!selection) return
    let active = true
    const preview = new Image()
    preview.referrerPolicy = 'no-referrer'
    const fail = (message: string) => { if (active) setError({ selection, message }) }
    preview.onerror = () => fail('')
    void (selection.mediaID ? Promise.resolve(selection.src) : readImage(selection.src)).then(src => {
      if (!active) return
      preview.onload = () => {
        if (!preview.naturalWidth || !preview.naturalHeight) { fail(''); return }
        setLoaded({ selection, src, width: preview.naturalWidth, height: preview.naturalHeight })
      }
      preview.src = src
    }).catch(cause => fail(cause instanceof Error ? cause.message : String(cause)))
    return () => { active = false; preview.onload = null; preview.onerror = null }
  }, [selection, reload])

  const switchSource = (next: Source) => {
    setSource(next)
    setVisited(previous => previous[next] ? previous : { ...previous, [next]: true })
  }
  const select = (asset: CoverSource) => {
    if (asset.src !== selection?.src || asset.mediaID !== selection?.mediaID) {
      setSelection(asset)
      setFraming({})
      setRotation(0)
    }
    setPane('editor')
  }
  const rotate = () => {
    if (!image) return
    const size = orientCoverSize(image.width, image.height, rotation)
    setFraming(rotateCoverFraming(framing, size.width, size.height))
    setRotation(((rotation + 90) % 360) as CoverRotation)
  }
  const apply = () => {
    if (!image || readingFile) return
    onPick({ src: image.src, mediaID: image.selection.mediaID || '', ratio, framing, rotation })
    onClose()
  }

  return <dialog ref={dialog} className="coverPickerDialog coverWorkspaceDialog" role="dialog" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); onClose() }}>
    <header className="coverWorkbenchHeader">
      <h2 id={titleId}><ImageIcon size={18} />{t('wechatPublish.coverWorkbench')}</h2>
      <button type="button" className="lbModalClose" onClick={onClose} aria-label={t('common:actions.close')}><X size={18} /></button>
    </header>
    <div className="coverWorkbenchNav wechatPreviewDevices" role="group" aria-label={t('wechatPublish.coverWorkbench')}>
      <button type="button" aria-pressed={pane === 'images'} onClick={() => setPane('images')}>{t('wechatPublish.chooseCover')}</button>
      <button type="button" aria-pressed={pane === 'editor'} onClick={() => setPane('editor')}>{t('wechatPublish.cropCover')}</button>
    </div>
    <div className="coverPickerContent" data-pane={pane}>
      <section className="coverPickerLibrary" aria-label={t('wechatPublish.coverSources')}>
        <div className="coverPickerSources wechatPreviewDevices" role="group" aria-label={t('wechatPublish.coverSources')}>
          <button type="button" aria-pressed={source === 'workspace'} onClick={() => switchSource('workspace')}><FolderOpen size={15} />{t('wechatPublish.sourceLocal')}</button>
          <button type="button" disabled={readingFile} aria-pressed={source === 'wechat'} onClick={() => switchSource('wechat')}><Cloud size={15} />{t('wechatPublish.sourceMaterial')}</button>
        </div>
        {visited.workspace && <WorkspaceImages hidden={source !== 'workspace'} selected={selection} onSelect={select} articleImages={articleImages}
          reading={readingFile} onReading={setReadingFile} />}
        {visited.wechat && <MaterialImages hidden={source !== 'wechat'} selected={selection} onSelect={select} />}
      </section>
      <section className="coverWorkbenchEditor" aria-label={t('wechatPublish.cropCover')}>
        <header className="coverEditHeader">
          <h3>{t('wechatPublish.cropCover')}</h3>
          {selection && <small title={selection.name}>{selection.name}{image && ` · ${image.width} × ${image.height}`}</small>}
        </header>
        {image ? <>
          <div className="coverEditModes wechatPreviewDevices" role="group" aria-label={t('wechatPublish.modeAria')}>
            <button type="button" aria-pressed={ratio === '2.35_1'} onClick={() => setRatio('2.35_1')}>{t('wechatPublish.modeHeadline')}</button>
            <button type="button" aria-pressed={ratio === '1_1'} onClick={() => setRatio('1_1')}>{t('wechatPublish.modeSquare')}</button>
          </div>
          <p className="wechatThemeDesc">{t('wechatPublish.coverPlacementHint')}</p>
          <WeChatCoverCropper key={`${ratio}:${rotation}`} src={image.src} name={image.selection.name} width={image.width} height={image.height}
            ratio={ratio} rotation={rotation} framing={framing[ratio]} onRotate={rotate}
            onFraming={value => setFraming(previous => ({ ...previous, [ratio]: value }))} />
        </> : <div className="coverEditPlaceholder">
          {readError ? <><p role="alert">{readError.message || t('wechatPublish.coverReadFailed')}</p><button type="button" className="lbBtn" onClick={() => { setError(undefined); setReload(value => value + 1) }}>重试</button></>
            : selection ? <p role="status"><Loader2 size={18} className="wechatSpin" /> {t('wechatPublish.loadingCover')}</p>
              : <><Crop size={32} /><p>{t('wechatPublish.chooseCoverHint')}</p></>}
        </div>}
      </section>
    </div>
    <footer className="coverPickerFooter">
      <button type="button" className="lbBtn" onClick={onClose}>{t('wechatPublish.cancelCrop')}</button>
      <button type="button" className="lbBtn primary" disabled={!image || readingFile} onClick={apply}>{t('wechatPublish.useCover')}</button>
    </footer>
  </dialog>
}

const PAGE_SIZE = 12

export function WorkspaceImages({ hidden, selected, onSelect, reading, onReading, articleImages = NO_ARTICLE_IMAGES }: LibraryProps & {
  hidden: boolean; reading: boolean; onReading: (value: boolean) => void; articleImages?: readonly ArticleCoverImage[]
}) {
  const { t } = useTranslation('writing')
  const fileInput = useRef<HTMLInputElement>(null)
  const reader = useRef<FileReader | null>(null)
  const previewCache = useRef(new Map<string, Promise<Thumbnail>>())
  const [items, setItems] = useState<LibraryImage[]>([])
  const [total, setTotal] = useState(0)
  const [previews, setPreviews] = useState<Record<string, Thumbnail>>({})
  const [search, setSearch] = useState('')
  const [request, setRequest] = useState({ query: '', offset: 0 })
  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState('')
  const [fileError, setFileError] = useState('')
  // Offset of the page already requested, so rapid scroll events can't queue the
  // same page twice before the loading flag flips.
  const requested = useRef(-1)
  const galleries = useMemo(() => {
    const query = request.query.toLocaleLowerCase()
    const listed = new Set(items.map(image => image.src))
    const article = articleImages.filter(image => image.name.toLocaleLowerCase().includes(query) || listed.has(image.src))
    const articleSources = new Set(article.map(image => image.src))
    return { article, workspace: items.filter(image => !articleSources.has(image.src)) }
  }, [articleImages, items, request.query])

  useEffect(() => () => { if (reader.current?.readyState === FileReader.LOADING) reader.current.abort() }, [])
  useEffect(() => {
    const timer = setTimeout(() => setRequest(current => {
      const query = search.trim()
      if (current.query === query) return current
      requested.current = -1
      return { query, offset: 0 }
    }), 250)
    return () => clearTimeout(timer)
  }, [search])
  useEffect(() => {
    let active = true
    setLoading(true)
    setListError('')
    if (!request.offset) { setItems([]); setTotal(0) }
    void sdk.images.list({ ...request, limit: PAGE_SIZE }).then(page => {
      if (!active) return
      setItems(current => request.offset ? [...current, ...page.items] : page.items)
      setTotal(page.total)
    }).catch(error => { if (active) setListError(String(error)) }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [request])

  const more = !loading && !listError && items.length < total
  const loadMore = useCallback(() => {
    if (loading || !more || requested.current === items.length) return
    requested.current = items.length
    setRequest(current => ({ query: current.query, offset: items.length }))
  }, [items.length, loading, more])
  const scroll = useInfiniteScroll({ enabled: more, onLoad: loadMore, revision: items.length })
  const retry = () => { requested.current = -1; setRequest(current => ({ ...current })) }

  useEffect(() => {
    let active = true, next = 0
    const pending = [...galleries.article, ...galleries.workspace]
    // Keep thumbnails from occupying the whole plugin bridge.
    const worker = async () => {
      while (active && next < pending.length) {
        const item = pending[next++]
        let preview = previewCache.current.get(item.src)
        if (!preview) {
          preview = readImage(item.src).then(imagePreview).then(image => ({ image }), error => ({ error: String(error) }))
          previewCache.current.set(item.src, preview)
        }
        const result = await preview
        if (!active) return
        setPreviews(current => current[item.src] === result ? current : { ...current, [item.src]: result })
      }
    }
    void Promise.all(Array.from({ length: Math.min(3, pending.length) }, worker))
    return () => { active = false }
  }, [galleries])

  const selectFile = (file: File) => {
    setFileError('')
    if (!file.type.startsWith('image/')) { setFileError('请选择图片文件'); return }
    if (file.size > 20 * 1048576) { setFileError('图片不能超过 20 MiB'); return }
    const input = new FileReader()
    reader.current = input
    onReading(true)
    input.onload = () => { onReading(false); onSelect({ src: String(input.result), name: file.name }) }
    input.onerror = () => { onReading(false); setFileError('无法读取本地图片，请重新选择') }
    input.readAsDataURL(file)
  }
  const card = (item: ArticleCoverImage) => {
    const preview = previews[item.src]
    return <GalleryCard key={item.src} name={item.name} url={preview?.image?.url} selected={selected?.src === item.src}
      error={preview?.error} disabled={reading || !preview?.image} onSelect={() => { setFileError(''); onSelect(item) }}
      detail={preview?.image && `${preview.image.width} × ${preview.image.height}`} />
  }
  return <div className="coverPickerShelf" hidden={hidden}>
    <div className="coverPickerToolbar">
      <label className="coverPickerSearch"><Search size={15} /><input type="search" aria-label="搜索工作区图片" placeholder="搜索图片名称"
        value={search} onChange={event => setSearch(event.target.value)} /></label>
      <input ref={fileInput} type="file" hidden accept="image/*" aria-label="选择本地图片" disabled={reading}
        onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) selectFile(file) }} />
      <button type="button" className="lbBtn" disabled={reading} onClick={() => fileInput.current?.click()}>
        {reading ? <Loader2 size={14} className="wechatSpin" /> : <Upload size={14} />}上传本地图片
      </button>
    </div>
    {fileError && <p className="coverPickerError" role="alert">{fileError}</p>}
    <div className="coverPickerScroll" ref={scroll}>
      {galleries.article.length > 0 && <section className="coverPickerArticle">
        <h3>{t('wechatPublish.articleCoverImages')}</h3>
        <div className="coverPickerGrid">{galleries.article.map(card)}</div>
      </section>}
      <p className="coverPickerCount">{t('wechatPublish.imageCount', { n: total })}</p>
      {listError && <div className="coverPickerError" role="alert">{listError}<button type="button" className="lbBtn" onClick={retry}>重试</button></div>}
      {!items.length && !galleries.article.length && !loading && !listError && <div className="coverPickerEmpty"><ImageIcon size={28} /><span>{request.query ? '没有匹配的图片' : '工作区图片库暂无图片'}</span></div>}
      <div className="coverPickerGrid">{galleries.workspace.map(card)}</div>
      {loading && <p className="coverPickerLoading" role="status"><Loader2 size={15} className="wechatSpin" />{t('wechatPublish.loadingMore')}</p>}
      {!loading && !listError && total > PAGE_SIZE && items.length >= total && <p className="coverPickerEnd">{t('wechatPublish.allLoaded')}</p>}
    </div>
  </div>
}

function MaterialImages({ hidden, selected, onSelect }: LibraryProps & { hidden: boolean }) {
  const { t } = useTranslation('writing')
  const [items, setItems] = useState<WeChatMPMaterial[]>([])
  const [total, setTotal] = useState(0)
  const [request, setRequest] = useState({ offset: 0 })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const requested = useRef(-1)
  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    void publishingApi.listWeChatMPMaterial(request.offset, 20).then(page => {
      if (!active) return
      setItems(previous => request.offset ? [...previous, ...page.items] : page.items)
      setTotal(page.total_count)
    }).catch(error => { if (active) setError(String(error)) }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [request])
  const more = !loading && !error && items.length < total
  const loadMore = useCallback(() => {
    if (loading || !more || requested.current === items.length) return
    requested.current = items.length
    setRequest({ offset: items.length })
  }, [items.length, loading, more])
  const scroll = useInfiniteScroll({ enabled: more, onLoad: loadMore, revision: items.length })
  return <div className="coverPickerShelf" hidden={hidden}>
    <div className="coverPickerScroll" ref={scroll}>
      <p className="coverPickerCount">{t('wechatPublish.imageCount', { n: total })}</p>
      {error && <div className="coverPickerError" role="alert">{error}<button type="button" className="lbBtn"
        onClick={() => { requested.current = -1; setRequest({ ...request }) }}>重试</button></div>}
      {!items.length && !loading && !error && <div className="coverPickerEmpty"><ImageIcon size={28} /><span>{t('wechatPublish.materialEmpty')}</span></div>}
      <div className="coverPickerGrid">{items.map(item => {
        const name = item.name || t('wechatPublish.unnamedMaterial')
        return <GalleryCard key={item.media_id} name={name} url={item.url} selected={selected?.mediaID === item.media_id}
          onSelect={() => onSelect({ src: item.url, name, mediaID: item.media_id })} />
      })}</div>
      {loading && <p className="coverPickerLoading" role="status"><Loader2 size={15} className="wechatSpin" />{t('wechatPublish.loadingMaterials')}</p>}
      {!loading && !error && items.length > 0 && total > 20 && items.length >= total && <p className="coverPickerEnd">{t('wechatPublish.allLoaded')}</p>}
    </div>
  </div>
}

function GalleryCard({ name, url, selected, detail, error, disabled, onSelect }: {
  name: string; url?: string; selected: boolean; detail?: string; error?: string; disabled?: boolean; onSelect: () => void
}) {
  return <button type="button" className="coverPickerCard" aria-label={`预览 ${name}`} aria-pressed={selected}
    disabled={disabled} title={error || name} onClick={onSelect}>
    <span className="coverPickerThumb">
      {url ? <img src={url} alt="" loading="lazy" referrerPolicy="no-referrer" />
        : error ? <span><ImageIcon size={20} />图片无法读取</span> : <Loader2 size={18} className="wechatSpin" />}
      {selected && <i><Check size={13} /></i>}
    </span>
    <span className="coverPickerName">{name}</span>
    {detail && <small>{detail}</small>}
  </button>
}
