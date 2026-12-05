import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, RefreshCw, Shuffle, Trash2, Upload } from 'lucide-react'
import { MAX_CHAPTER_ICONS, MAX_CHAPTER_ICON_BYTES, type ChapterIcon, type ChapterIconPosition, type ChapterIconSettings } from '../../../../chapter-icon-types'
import { chapterIconSettings } from '../../../lib/wechat/chapter-icons'

type Props = {
  icons: readonly ChapterIcon[]; settings?: ChapterIconSettings
  busy: boolean; error: string; onReload: () => void
  onSave: (icons: ChapterIcon[]) => Promise<void>; onChange: (settings: ChapterIconSettings) => void
  onReading: (reading: boolean) => void
}

const readFile = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result))
  reader.onerror = () => reject(Error('无法读取本地图标'))
  reader.readAsDataURL(file)
})

export function WeChatChapterIcons({ icons, settings, busy, error, onReload, onSave, onChange, onReading }: Props) {
  const { t } = useTranslation('writing')
  const input = useRef<HTMLInputElement>(null)
  const [reading, setReading] = useState(false)
  const [fileError, setFileError] = useState('')
  const value = chapterIconSettings(settings)
  const disabled = reading || busy
  const update = (change: ChapterIconSettings) => onChange({ ...value, ...change })
  const fixedIconId = icons.some(icon => icon.id === value.iconId) ? value.iconId : icons[0]?.id
  const upload = async (files: File[]) => {
    setFileError('')
    if (icons.length + files.length > MAX_CHAPTER_ICONS) { setFileError(t('wechatPublish.iconLimit', { n: MAX_CHAPTER_ICONS })); return }
    if (files.some(file => !/\.png$/i.test(file.name) || file.type && file.type !== 'image/png' || file.size > MAX_CHAPTER_ICON_BYTES)) {
      setFileError(t('wechatPublish.iconFileError')); return
    }
    setReading(true)
    onReading(true)
    try {
      const uploaded: ChapterIcon[] = []
      for (const file of files) uploaded.push({ id: crypto.randomUUID(), name: file.name, dataUrl: await readFile(file), width: 0, height: 0 })
      await onSave([...icons, ...uploaded])
    } catch (error) { setFileError(String(error instanceof Error ? error.message : error)) }
    finally { setReading(false); onReading(false) }
  }
  const ranges = [
    ['size', t('wechatPublish.iconSize'), 20, 160, 'px'],
    ['opacity', t('wechatPublish.iconOpacity'), 5, 100, '%'],
    ['gap', t('wechatPublish.iconGap'), 0, 32, 'px'],
  ] as const
  return <div className="wechatChapterIcons" aria-label={t('wechatPublish.iconSettings')}>
    <input ref={input} type="file" accept="image/png,.png" multiple hidden aria-label={t('wechatPublish.iconUpload')} disabled={disabled}
      onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ''; if (files.length) void upload(files) }} />
    {(fileError || error) && <p className="wechatIconError" role="alert">{fileError || error}</p>}
    <section className="wechatIconGroup" aria-label={t('wechatPublish.iconLibrary')}>
      <div className="wechatIconGroupHead">
        <h3>{t('wechatPublish.iconLibrary')} <span className="wechatIconCount">{t('wechatPublish.iconCount', { n: icons.length, max: MAX_CHAPTER_ICONS })}</span></h3>
        <div className="wechatIconToolbar">
          <button type="button" className="wechatIconAction" disabled={disabled} onClick={() => input.current?.click()}><Upload size={13} />{t('wechatPublish.iconUpload')}</button>
          <button type="button" className="wechatIconAction icon" disabled={disabled} aria-label={t('wechatPublish.iconReload')} title={t('wechatPublish.iconReload')} onClick={onReload}><RefreshCw size={13} /></button>
        </div>
      </div>
      {busy && <p className="wechatIconHint" role="status">{t('wechatPublish.iconLoading')}</p>}
      {!icons.length && !busy ? <div className="wechatIconEmpty"><Upload size={20} /><p>{t('wechatPublish.iconEmpty')}</p></div> : <>
        <div className="wechatIconGrid">
          {icons.map(icon => {
            const selected = value.mode === 'fixed' && fixedIconId === icon.id
            return <div key={icon.id} className="wechatIconCard" data-selected={selected}>
              <button type="button" className="wechatIconPick" disabled={disabled} aria-label={t('wechatPublish.iconPick', { name: icon.name })}
                aria-pressed={selected} onClick={() => update({ mode: 'fixed', iconId: icon.id })}>
                <span className="wechatIconThumbnail"><img src={icon.dataUrl} alt="" /></span><span title={icon.name}>{icon.name}</span>
              </button>
              {selected && <span className="wechatIconSelected" aria-hidden="true"><Check size={10} /></span>}
              <button type="button" className="wechatIconRemove" disabled={disabled} aria-label={t('wechatPublish.iconRemove', { name: icon.name })}
                title={t('wechatPublish.iconRemove', { name: icon.name })}
                onClick={() => { setFileError(''); void onSave(icons.filter(item => item.id !== icon.id)).catch(() => {}) }}><Trash2 size={12} /></button>
            </div>
          })}
        </div>
        <p className="wechatIconHint">{t('wechatPublish.iconLibraryHint')}</p>
      </>}
    </section>
    <section className="wechatIconGroup" aria-label={t('wechatPublish.iconMode')}>
      <div className="wechatIconGroupHead">
        <h3>{t('wechatPublish.iconMode')}</h3>
        {value.mode === 'random' && <button type="button" className="wechatIconAction subtle" disabled={disabled || icons.length < 2}
          onClick={() => update({ seed: Math.floor(Math.random() * 0xffffffff) })}><Shuffle size={13} />{t('wechatPublish.iconReshuffle')}</button>}
      </div>
      <div className="wechatIconModes" role="group" aria-label={t('wechatPublish.iconMode')}>
        {(['random', 'fixed'] as const).map(mode => <button type="button" key={mode} data-mode={mode} disabled={disabled} aria-pressed={value.mode === mode}
          onClick={() => update({ mode })}>{mode === 'random' ? <Shuffle size={13} /> : <Check size={13} />}{t(mode === 'random' ? 'wechatPublish.iconRandom' : 'wechatPublish.iconFixed')}</button>)}
      </div>
      <p className="wechatIconHint">{t(value.mode === 'random' ? 'wechatPublish.iconRandomHint' : 'wechatPublish.iconFixedHint')}</p>
    </section>
    <section className="wechatIconGroup" aria-label={t('wechatPublish.iconPosition')}>
      <h3>{t('wechatPublish.iconPosition')}</h3>
      <div className="wechatIconPositions" role="group" aria-label={t('wechatPublish.iconPosition')}>
        {(['left', 'background', 'right'] satisfies ChapterIconPosition[]).map(position => <button type="button" key={position} data-position={position} disabled={disabled}
          aria-pressed={value.position === position} onClick={() => update({ position, opacity: position === 'background' ? 12 : 100 })}>
          <span className="wechatIconPositionSample" aria-hidden="true"><span className="wechatIconPositionGlyph" /><span className="wechatIconPositionLine" /></span>
          {t(`wechatPublish.iconPosition_${position}`)}
        </button>)}
      </div>
    </section>
    <div className="wechatIconAdjustments">
      {ranges.map(([key, label, min, max, unit]) => <label className="wechatIconRange" key={key}><span>{label}</span>
        <input type="range" aria-label={label} disabled={disabled} value={value[key]} min={min} max={max} step={1} onChange={event => update({ [key]: Number(event.target.value) })} />
        <output>{value[key]}<span>{unit}</span></output>
      </label>)}
      <label className="wechatIconUnderline"><span>{t('wechatPublish.iconUnderline')}</span>
        <input type="checkbox" role="switch" aria-label={t('wechatPublish.iconUnderline')} disabled={disabled} checked={value.underline} onChange={event => update({ underline: event.target.checked })} />
        <span className="wechatIconSwitch" aria-hidden="true" />
      </label>
    </div>
  </div>
}
