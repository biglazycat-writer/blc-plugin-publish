import { describe, expect, it } from 'vitest'
import { updateWeChatPreview } from './wechat-preview'
import shell from './wechat-preview.htm?raw'

const base = {
  title: '标题', author: '作者', account: '大懒猫写作',
  previewTime: new Date('2026-12-02T04:00:00Z'), emptyText: '正文为空',
}

describe('the WeChat preview document', () => {
  it('renders the three reader actions and adds the comment entry only when enabled', () => {
    const doc = new DOMParser().parseFromString(shell, 'text/html')
    updateWeChatPreview(doc, '<p>正文</p>', { ...base, comments: false })
    expect(doc.querySelectorAll('.wxReaderAction')).toHaveLength(3)
    expect(doc.querySelector('.wxReaderActions')?.textContent).not.toContain('写留言')
    updateWeChatPreview(doc, '<p>正文</p>', { ...base, comments: true })
    expect(doc.querySelectorAll('.wxReaderAction')).toHaveLength(4)
    expect(doc.querySelector('.wxReaderActions')?.textContent).toContain('写留言')
  })

  it('shows icon-over-label actions on desktop instead of bare text', () => {
    // 底部操作条在 PC 上也要有图标：早先这里把图标整体 display:none，只剩一行灰字。
    expect(shell).not.toMatch(/\.wxReaderAvatar\s*,\s*\.wxReaderIcon\s*\{\s*display\s*:\s*none/)
    expect(shell).toMatch(/\.wxReaderAction\{[^}]*display:grid[^}]*justify-items:center/)
    expect(shell).toMatch(/\.wxReaderIcon\{[^}]*width:21px/)
  })

  it('keeps the article clear of the fixed reader bar', () => {
    expect(shell).toMatch(/\.wxArticle\{[^}]*padding:22px 0 92px/)
  })
})
