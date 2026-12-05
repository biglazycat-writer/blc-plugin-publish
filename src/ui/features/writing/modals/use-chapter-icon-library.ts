import { useCallback, useEffect, useRef, useState } from 'react'
import { publishingApi } from '../../../bridge/publishing-api'
import type { ChapterIcon, ChapterIconLibrary } from '../../../../chapter-icon-types'

export function useChapterIconLibrary(active: boolean) {
  const [library, setLibrary] = useState<ChapterIconLibrary>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = useRef(0)
  useEffect(() => () => { request.current++ }, [])
  const reload = useCallback(async () => {
    const id = ++request.current
    setBusy(true); setError('')
    try {
      const value = await publishingApi.readChapterIcons()
      if (id === request.current) setLibrary(value)
    } catch (error) { if (id === request.current) setError(String(error instanceof Error ? error.message : error)) }
    finally { if (id === request.current) setBusy(false) }
  }, [])
  useEffect(() => { if (active && !library && !error && !busy) void reload() }, [active, library, error, busy, reload])
  const save = useCallback(async (icons: ChapterIcon[]) => {
    if (!library || busy) throw Error('请等待图标列表加载完成')
    const id = ++request.current
    setBusy(true); setError('')
    try {
      await publishingApi.saveChapterIcons(icons, library.revision)
      const value = await publishingApi.readChapterIcons()
      if (id === request.current) setLibrary(value)
    } catch (error) {
      if (id === request.current) setError(String(error instanceof Error ? error.message : error))
      throw error
    } finally { if (id === request.current) setBusy(false) }
  }, [library, busy])
  return { library, busy, error, reload, save }
}
