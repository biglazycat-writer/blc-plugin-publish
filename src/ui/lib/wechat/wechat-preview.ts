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

export function weChatPreviewDocument(html: string, details: PreviewDetails) {
  const parts = previewParts(html, details)
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><style>
*{box-sizing:border-box}
html,body{margin:0;background:#fff;color:#191919;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Segoe UI","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased}
.wxArticle{width:min(calc(100% - 40px),677px);margin:0 auto;padding:22px 0 92px;overflow-wrap:anywhere}
.wxArticleHeader{margin-bottom:30px}
.wxArticleTitle{margin:0;font-size:24px;line-height:1.4;font-weight:700;letter-spacing:0}
.wxArticleMeta{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 8px;margin-top:11px;font-size:15px;line-height:1.45;color:#808080}
.wxAccount{color:#576b95}
.wxPreviewTime{white-space:nowrap}
.wxMobileBar{display:none}
.wxReaderBar{position:fixed;bottom:0;left:0;right:0;background:#fff;border-top:1px solid #ededed}
.wxReaderInner{width:min(calc(100% - 40px),677px);min-height:66px;margin:0 auto;display:flex;align-items:center;gap:20px;font-size:13px}
.wxReaderAccount{display:flex;flex:1;min-width:0;align-items:center;gap:9px;font-size:14px;color:#576b95}
.wxReaderName{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wxReaderAvatar{display:block;flex:none;width:30px;height:30px;padding:6px;border-radius:50%;background:#f2f2f2;color:#9a9a9a}
.wxReaderActions{display:flex;align-items:center;gap:22px;white-space:nowrap}
.wxReaderAction{display:grid;justify-items:center;gap:3px;font-size:12px;line-height:1.25;color:#7a7a7a}
.wxReaderIcon{display:block;width:21px;height:21px}
.wxEmpty{margin:42px 0;color:#777;text-align:center;font-size:14px}
/* 预览里的滚动条是模拟器自己的，别用系统那条粗的 */
html{scrollbar-width:thin;scrollbar-color:#dcdcdc transparent}
::-webkit-scrollbar{width:8px;height:8px}
::-webkit-scrollbar-thumb{background:#dcdcdc;border-radius:4px}
::-webkit-scrollbar-track{background:transparent}
@media(max-width:519px){
  html{scrollbar-width:none}
  .wxMobileBar{position:sticky;top:0;display:flex;align-items:center;justify-content:space-between;padding:0 16px;height:45px;background:#fff;font-size:25px;z-index:1}
  .wxArticle{width:calc(100% - 32px);padding-top:16px;padding-bottom:90px}
  .wxArticleTitle{font-size:24px;line-height:1.4;font-weight:500}
  .wxArticleMeta{margin-top:12px}
  .wxArticleHeader{margin-bottom:32px}
  .wxReaderInner{width:calc(100% - 32px);min-height:59px;gap:8px}
  .wxReaderAccount{font-size:14px;font-weight:600}
  .wxReaderAvatar{display:block;flex:none;width:32px;height:32px;padding:6px;border-radius:50%;background:#f2f2f2;color:#999}
  .wxReaderActions{display:grid;grid-auto-flow:column;grid-auto-columns:44px;gap:3px;font-size:11px;line-height:16px}
  .wxReaderAction{display:grid;justify-items:center;gap:2px}
  .wxReaderIcon{display:block;width:24px;height:24px}
}
</style></head><body>
<div class="wxMobileBar" aria-hidden="true"><span>‹</span><span>···</span></div>
<main class="wxArticle">
<header class="wxArticleHeader"${parts.header ? '' : ' hidden'}>${parts.header}</header>
<div class="wxArticleBody">${parts.body}</div>
</main>
<footer class="wxReaderBar" aria-hidden="true"><div class="wxReaderInner">
<span class="wxReaderAccount">${parts.account}</span>
<span class="wxReaderActions">${parts.actions}</span>
</div></footer>
</body></html>`
}
