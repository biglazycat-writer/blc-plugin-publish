import type { ChapterIcon, ChapterIconSettings } from '../../../chapter-icon-types'

export function chapterIconSettings(settings?: ChapterIconSettings) {
  const bounded = (value: number | undefined, fallback: number, min: number, max: number) =>
    typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : fallback
  // Older articles may still store the retired above-heading position.
  const storedPosition = settings?.position as string | undefined
  const position = storedPosition === 'top' ? 'left' : ['background', 'left', 'right'].includes(storedPosition ?? '') ? settings!.position! : 'background'
  return {
    mode: settings?.mode === 'fixed' ? 'fixed' as const : 'random' as const,
    iconId: settings?.iconId ?? '', position,
    size: bounded(settings?.size, 64, 20, 160),
    opacity: bounded(settings?.opacity, position === 'background' ? 12 : 100, 5, 100),
    gap: bounded(settings?.gap, 8, 0, 32),
    underline: settings?.underline ?? true,
    seed: bounded(settings?.seed, 1, 0, 0xffffffff),
  }
}

/** A seeded shuffle stays identical across preview updates, copy and draft export. */
export function chapterIconOrder(icons: readonly ChapterIcon[], settings?: ChapterIconSettings): ChapterIcon[] {
  const ordered = [...icons]
  let seed = chapterIconSettings(settings).seed || 0x9e3779b9
  for (let index = ordered.length - 1; index > 0; index--) {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5
    const target = (seed >>> 0) % (index + 1)
    ;[ordered[index], ordered[target]] = [ordered[target], ordered[index]]
  }
  return ordered
}

export function chapterIconSource(icon: ChapterIcon, opacity: number): string {
  return `/wechat-chapter-icon/${icon.id}-${opacity}.png`
}

/** Encode opacity into PNG alpha so the decoration survives CSS filtering. */
export async function chapterIconImages(icons: readonly ChapterIcon[], settings?: ChapterIconSettings): Promise<Record<string, string>> {
  const { opacity } = chapterIconSettings(settings)
  const images: Record<string, string> = {}
  for (const icon of icons) {
    const src = chapterIconSource(icon, opacity)
    if (opacity === 100) { images[src] = icon.dataUrl; continue }
    const image = new Image()
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(Error(`无法读取章节图标：${icon.name}`))
      image.src = icon.dataUrl
    })
    const canvas = document.createElement('canvas')
    canvas.width = icon.width; canvas.height = icon.height
    const context = canvas.getContext('2d')
    if (!context) throw Error('无法生成章节图标')
    context.globalAlpha = opacity / 100
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    images[src] = canvas.toDataURL('image/png')
  }
  return images
}
