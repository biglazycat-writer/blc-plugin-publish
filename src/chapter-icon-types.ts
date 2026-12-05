export const MAX_CHAPTER_ICONS = 24
export const MAX_CHAPTER_ICON_BYTES = 2 * 1048576

export type ChapterIcon = { id: string; name: string; dataUrl: string; width: number; height: number }
export type ChapterIconLibrary = { icons: ChapterIcon[]; revision: string }
export type ChapterIconPosition = 'background' | 'left' | 'right'
export type ChapterIconSettings = {
  mode?: 'random' | 'fixed'
  iconId?: string
  position?: ChapterIconPosition
  size?: number
  opacity?: number
  gap?: number
  underline?: boolean
  seed?: number
}
