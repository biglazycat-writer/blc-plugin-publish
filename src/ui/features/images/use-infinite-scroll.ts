import { useEffect, useRef } from 'react'

type Options = {
  /** False stops listening entirely (last page reached, request in flight, error). */
  enabled: boolean
  /** Called when the viewport gets close to the end of the list. */
  onLoad: () => void
  /** Bumped whenever the list grows so a short first page keeps filling the viewport. */
  revision: number
  /** Distance from the end, in pixels, that still counts as "near the end". */
  threshold?: number
}

/**
 * Scroll-driven pagination for a gallery: the next page is appended as the user
 * approaches the bottom, so the list never asks for a "load more" click.
 */
export function useInfiniteScroll({ enabled, onLoad, revision, threshold = 360 }: Options) {
  const element = useRef<HTMLDivElement>(null)
  const load = useRef(onLoad)
  load.current = onLoad

  useEffect(() => {
    const node = element.current
    // clientHeight is 0 before layout (and in tests), which would look like an
    // endless short page — never auto-load without a measured viewport.
    if (!node || !enabled) return
    let ticking = false
    const nearEnd = () => node.clientHeight > 0 &&
      node.scrollHeight - node.scrollTop - node.clientHeight < threshold
    const check = () => {
      ticking = false
      if (nearEnd()) load.current()
    }
    const onScroll = () => {
      if (ticking) return
      ticking = true
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(check)
      else check()
    }
    node.addEventListener('scroll', onScroll, { passive: true })
    // Thumbnails render asynchronously: measuring right after commit would see a
    // page that looks shorter than it is and pull the next one for no reason.
    const timer = window.setTimeout(check, 180)
    return () => {
      window.clearTimeout(timer)
      node.removeEventListener('scroll', onScroll)
    }
  }, [enabled, revision, threshold])

  return element
}
