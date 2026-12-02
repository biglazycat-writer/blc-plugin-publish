export const STORY_LANGUAGE = 'wechat-story'
export const STORY_LAYOUTS = {
  'text-left': '左文右图',
  'image-left': '左图右文',
  'text-top': '上文下图',
  'image-top': '上图下文',
} as const
export type StoryLayout = keyof typeof STORY_LAYOUTS
export type WeChatStory = { layout: StoryLayout; text: string; src: string; alt: string }

/**
 * 只保留解析：图文块曾经由发布页的「图文布局」生成，功能已移除，
 * 但已有发布稿里可能还留着这种代码块，导出时仍要认出来。
 */
export function parseStory(source: string): WeChatStory | undefined {
  try {
    const value = JSON.parse(source)
    if (!value || !Object.hasOwn(STORY_LAYOUTS, value.layout) || typeof value.text !== 'string' ||
      !value.text.trim() || typeof value.src !== 'string' ||
      !/^(?:\/(?:creation-image|workasset)\/|https?:\/\/|data:image\/)/i.test(value.src)) return
    return { layout: value.layout, text: value.text, src: value.src, alt: typeof value.alt === 'string' ? value.alt : '' }
  } catch {
    return
  }
}

