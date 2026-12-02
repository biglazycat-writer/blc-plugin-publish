import { describe, expect, it } from 'vitest'
import { weChatPreviewDocument } from './wechat-preview'

const base = {
  title: '标题', author: '作者', account: '大懒猫写作',
  previewTime: new Date('2026-12-02T04:00:00Z'), emptyText: '正文为空',
}

describe('weChatPreviewDocument', () => {
  it('renders the three reader actions and adds the comment entry only when enabled', () => {
    const closed = weChatPreviewDocument('<p>正文</p>', { ...base, comments: false })
    expect(closed.match(/<span class="wxReaderAction">/g)?.length).toBe(3)
    expect(closed).not.toContain('写留言')
    const open = weChatPreviewDocument('<p>正文</p>', { ...base, comments: true })
    expect(open.match(/<span class="wxReaderAction">/g)?.length).toBe(4)
    expect(open).toContain('写留言')
  })

  it('shows icon-over-label actions on desktop instead of bare text', () => {
    const doc = weChatPreviewDocument('<p>正文</p>', { ...base, comments: true })
    // 底部操作条在 PC 上也要有图标：早先这里把图标整体 display:none，只剩一行灰字。
    expect(doc).not.toMatch(/\.wxReaderAvatar\s*,\s*\.wxReaderIcon\s*\{\s*display\s*:\s*none/)
    expect(doc).toMatch(/\.wxReaderAction\{[^}]*display:grid[^}]*justify-items:center/)
    expect(doc).toMatch(/\.wxReaderIcon\{[^}]*width:21px/)
  })

  it('keeps the article clear of the fixed reader bar', () => {
    const doc = weChatPreviewDocument('<p>正文</p>', { ...base, comments: true })
    expect(doc).toMatch(/\.wxArticle\{[^}]*padding:22px 0 92px/)
  })
})
