import sharp from 'sharp'
import { MAX_CHAPTER_ICONS, MAX_CHAPTER_ICON_BYTES, type ChapterIcon } from './chapter-icon-types.js'

/** Decode and normalize actual PNG bytes; store a square canvas with transparency. */
export async function normalizeChapterIcons(input: unknown): Promise<ChapterIcon[]> {
  if (!Array.isArray(input) || input.length > MAX_CHAPTER_ICONS) throw Error(`最多保存 ${MAX_CHAPTER_ICONS} 个章节图标`)
  const ids = new Set<string>()
  const icons: ChapterIcon[] = []
  for (const item of input) {
    if (!item || typeof item.id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(item.id) || ids.has(item.id)
      || typeof item.name !== 'string' || !item.name.trim() || typeof item.dataUrl !== 'string') throw Error('章节图标数据无效')
    ids.add(item.id)
    const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(item.dataUrl)
    if (!match || match[1].length > Math.ceil(MAX_CHAPTER_ICON_BYTES / 3) * 4) throw Error('请选择 2 MiB 以内的 PNG 图标')
    const bytes = Buffer.from(match[1], 'base64')
    if (!bytes.length || bytes.length > MAX_CHAPTER_ICON_BYTES) throw Error('请选择 2 MiB 以内的 PNG 图标')
    const image = sharp(bytes, { limitInputPixels: 16_000_000 })
    let normalized: Buffer
    try {
      const metadata = await image.metadata()
      if (metadata.format !== 'png' || (metadata.pages ?? 1) > 1) throw Error('invalid PNG')
      normalized = await image.resize(256, 256, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .ensureAlpha().png({ compressionLevel: 9 }).toBuffer()
    } catch { throw Error(`无法读取 PNG 图标：${item.name.slice(0, 80)}`) }
    icons.push({ id: item.id, name: item.name.trim().slice(0, 80), dataUrl: `data:image/png;base64,${normalized.toString('base64')}`, width: 256, height: 256 })
  }
  return icons
}
