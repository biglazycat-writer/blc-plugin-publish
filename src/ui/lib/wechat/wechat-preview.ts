function escapeText(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

const previewDate = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'long',
  timeStyle: 'short',
  hourCycle: 'h23',
  timeZone: 'Asia/Shanghai',
})

function readerAction(label: string, path: string) {
  return `<span class="wxReaderAction">
<svg class="wxReaderIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>
<span>${label}</span></span>`
}

const readerActions = [
  readerAction('赞', 'M7 10v11H3V10h4Zm0 0 4.4-6.5c.8-1.3 2.6-.6 2.4.9l-.6 4.6h5.9a2 2 0 0 1 2 2.4l-1.5 7.8a2 2 0 0 1-2 1.8H7'),
  readerAction('分享', 'M13 4v5C7.2 9.5 4 13 3 19c2.4-3.2 5.6-4.7 10-4.8V19l8-7.5L13 4Z'),
  readerAction('推荐', 'M12 20.5 4.7 13.2a4.9 4.9 0 0 1 6.9-6.9l.4.5.4-.5a4.9 4.9 0 0 1 6.9 6.9L12 20.5Z'),
].join('')
const commentAction = readerAction('写留言', 'M21 11.5a8.9 8.9 0 0 1-9 8.5c-1.2 0-2.4-.2-3.5-.7L4 21l1.2-4a8 8 0 0 1-2.2-5.5A8.9 8.9 0 0 1 12 3a8.9 8.9 0 0 1 9 8.5Z M8 11.5h8')

function previewParts(
  html: string,
  { title, author, account, previewTime, comments, emptyText }: {
    title: string
    author: string
    account: string
    previewTime: Date
    comments: boolean
    emptyText: string
  },
) {
  const accountText = escapeText(account)
  const dateText = previewDate.format(previewTime)
  return {
    header: title || author || account || html ? `
${title ? `<h1 class="wxArticleTitle">${escapeText(title)}</h1>` : ''}
<div class="wxArticleMeta">
${author ? `<span class="wxAuthor">${escapeText(author)}</span>` : ''}
${account ? `<span class="wxAccount">${accountText}</span>` : ''}
<time class="wxPreviewTime" datetime="${previewTime.toISOString()}" title="预览时间" aria-label="预览时间 ${dateText}">${dateText}</time>
</div>
` : '',
    body: html || `<p class="wxEmpty">${escapeText(emptyText)}</p>`,
    account: account ? `
<svg class="wxReaderAvatar" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="12" cy="8" r="3.5"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/></svg>
<span class="wxReaderName">${accountText}</span>` : '',
    actions: readerActions + (comments ? commentAction : ''),
  }
}

type PreviewParts = ReturnType<typeof previewParts>
type PreviewDetails = Parameters<typeof previewParts>[1]
const previewSelectors = { header: '.wxArticleHeader', body: '.wxArticleBody', account: '.wxReaderAccount', actions: '.wxReaderActions' } as const
const appliedParts = new WeakMap<Document, PreviewParts>()

// Keep the sandbox and its scroll position alive across live preview updates.
export function updateWeChatPreview(doc: Document, html: string, details: PreviewDetails) {
  const next = previewParts(html, details)
  const previous = appliedParts.get(doc)
  for (const key of Object.keys(previewSelectors) as (keyof PreviewParts)[]) {
    if (next[key] === previous?.[key]) continue
    const node = doc.querySelector<HTMLElement>(previewSelectors[key])
    if (!node) continue
    node.innerHTML = next[key]
    if (key === 'header') node.hidden = !next.header
  }
  appliedParts.set(doc, next)
}
