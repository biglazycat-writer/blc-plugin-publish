import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Search, Star } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { headingFontCss, type HeadingImageSettings } from '../../../lib/wechat/heading-images'
import type { useSystemFonts } from './use-system-fonts'
import './heading-images.css'

export function WeChatHeadingImages({ settings = {}, library, onChange }: {
  settings?: HeadingImageSettings
  library: ReturnType<typeof useSystemFonts>
  onChange: (settings: HeadingImageSettings) => void
}) {
  const { t } = useTranslation('writing')
  const [expanded, setExpanded] = useState(false)
  const [query, setQuery] = useState('')
  const picker = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const family = settings.fontFamily || ''
  const preferred = ['楷体', 'KaiTi', 'STKaiti', '宋体', 'SimSun', 'Microsoft YaHei', 'Arial']
  const defaultFont = library.favorites.find(font => library.fonts.includes(font)) || preferred.find(font => library.fonts.includes(font)) || library.fonts[0] || ''
  useEffect(() => {
    if (!expanded) return
    input.current?.focus()
    const outside = (event: PointerEvent) => { if (!picker.current?.contains(event.target as Node)) setExpanded(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [expanded])
  const choose = (fontFamily: string) => { onChange({ ...settings, fontFamily }); setExpanded(false); setQuery('') }
  const available = library.fonts.filter(font => font.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  return <section className="wechatHeadingImages" aria-label={t('wechatPublish.headingDisplay')}>
    <div className="wechatHeadingMode">
      <span>{t('wechatPublish.headingDisplay')}</span>
      <div role="group" aria-label={t('wechatPublish.headingDisplay')}>
        <button type="button" aria-pressed={!settings.enabled} onClick={() => { onChange({ ...settings, enabled: false }); setExpanded(false) }}>{t('wechatPublish.headingText')}</button>
        <button type="button" aria-pressed={!!settings.enabled} disabled={!family && library.loading} onClick={() => onChange({ ...settings, enabled: true, fontFamily: family || defaultFont })}>{t('wechatPublish.headingPng')}</button>
      </div>
    </div>
    {settings.enabled && <>
      <div className="wechatHeadingFontRow">
        <div className="wechatFontPicker" ref={picker}>
          <button type="button" className="wechatFontTrigger" aria-haspopup="listbox" aria-expanded={expanded}
            aria-label={t('wechatPublish.localHeadingFont')} onClick={() => setExpanded(value => !value)}>
            <span style={family ? { fontFamily: headingFontCss(family) } : undefined}>{family || t('wechatPublish.chooseLocalFont')}</span><ChevronDown size={14} />
          </button>
          {expanded && <div className="wechatFontPopover" onKeyDown={event => { if (event.key === 'Escape') setExpanded(false) }}>
            <label className="wechatFontSearch"><Search size={14} /><input ref={input} type="search" value={query} placeholder={t('wechatPublish.searchFonts')}
              aria-label={t('wechatPublish.searchFonts')} onChange={event => setQuery(event.target.value)} /></label>
            <div className="wechatFontList" role="listbox" aria-label={t('wechatPublish.localHeadingFont')}>
              {available.map(font => <button type="button" key={font} role="option" aria-selected={family === font}
                style={{ fontFamily: headingFontCss(font) }} onClick={() => choose(font)}>{font}</button>)}
              {!available.length && <p>{library.loading ? t('wechatPublish.loadingFonts') : t('wechatPublish.noMatchingFonts')}</p>}
            </div>
          </div>}
        </div>
        <button type="button" className="wechatFontFavorite" aria-pressed={library.favorites.includes(family)}
          title={t('wechatPublish.favoriteFont')} aria-label={t('wechatPublish.favoriteFont')} disabled={!family || library.saving}
          onClick={() => void library.toggleFavorite(family)}><Star size={16} fill={library.favorites.includes(family) ? 'currentColor' : 'none'} /></button>
      </div>
      {library.favorites.length > 0 && <div className="wechatFontFavorites" role="group" aria-label={t('wechatPublish.favoriteFonts')}>
        {library.favorites.map(font => <button type="button" key={font} aria-pressed={family === font} onClick={() => choose(font)}>{font}</button>)}
      </div>}
      <div className="wechatHeadingScope" role="group" aria-label={t('wechatPublish.headingImageScope')}>
        <button type="button" aria-pressed={settings.levels !== 'all'} onClick={() => onChange({ ...settings, levels: 'primary' })}>{t('wechatPublish.primaryHeadings')}</button>
        <button type="button" aria-pressed={settings.levels === 'all'} onClick={() => onChange({ ...settings, levels: 'all' })}>{t('wechatPublish.allHeadings')}</button>
      </div>
      <p className="wechatHeadingHint">{t('wechatPublish.headingPngHint')}</p>
      {library.error && <p className="wechatHeadingFontError" role="alert">{library.error} <button type="button" onClick={library.reload}>{t('wechatPublish.reloadFonts')}</button></p>}
    </>}
  </section>
}
