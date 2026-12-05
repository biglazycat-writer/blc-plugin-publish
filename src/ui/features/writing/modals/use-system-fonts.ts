import { useCallback, useEffect, useState } from 'react'
import { publishingApi } from '../../../bridge/publishing-api'
import { normalizeFontFamilies } from '../../../lib/wechat/heading-images'

export function useSystemFonts(open: boolean) {
  const [state, setState] = useState({ fonts: [] as string[], favorites: [] as string[], ready: false, loading: false, error: '' })
  const [saving, setSaving] = useState(false)
  const [reloadVersion, setReloadVersion] = useState(0)
  useEffect(() => {
    if (!open) return
    let cancelled = false
    setState(current => ({ ...current, loading: true, error: '' }))
    void (async () => {
      const [fonts, favorites] = await Promise.allSettled([
        Promise.resolve().then(() => publishingApi.listSystemFonts()),
        Promise.resolve().then(() => publishingApi.readFavoriteFonts()),
      ])
      if (cancelled) return
      setState({ fonts: fonts.status === 'fulfilled' ? normalizeFontFamilies(fonts.value) : [],
        favorites: favorites.status === 'fulfilled' ? normalizeFontFamilies(favorites.value).slice(0, 20) : [],
        ready: true, loading: false,
        error: fonts.status === 'rejected' ? String(fonts.reason?.message ?? fonts.reason) : favorites.status === 'rejected' ? '无法读取常用字体，请重试' : '' })
    })()
    return () => { cancelled = true }
  }, [open, reloadVersion])
  const toggleFavorite = useCallback(async (font: string) => {
    if (!font || saving) return
    const favorites = state.favorites.includes(font) ? state.favorites.filter(name => name !== font) : normalizeFontFamilies([...state.favorites, font]).slice(0, 20)
    setSaving(true)
    try {
      await publishingApi.saveFavoriteFonts(favorites)
      setState(current => ({ ...current, favorites, error: '' }))
    } catch (error) { setState(current => ({ ...current, error: String((error as Error).message) })) }
    finally { setSaving(false) }
  }, [state.favorites, saving])
  return { ...state, saving, toggleFavorite, reload: () => setReloadVersion(value => value + 1) }
}
