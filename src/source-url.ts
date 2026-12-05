export type SourceUrlError = 'invalid' | 'tooLong'

export function sourceUrlError(value: unknown): SourceUrlError | undefined {
  if (value == null) return
  if (typeof value !== 'string') return 'invalid'
  const address = value.trim()
  if (!address) return
  if (new TextEncoder().encode(address).byteLength > 1024) return 'tooLong'
  if (!/^https?:\/\//i.test(address) || /\s/.test(address)) return 'invalid'
  try {
    const url = new URL(address)
    if (!url.hostname) return 'invalid'
  } catch {
    return 'invalid'
  }
}

export function normalizeSourceUrl(value: unknown): string {
  const error = sourceUrlError(value)
  if (error === 'invalid') throw Error('阅读原文地址必须是完整的 HTTP(S) 网址')
  if (error === 'tooLong') throw Error('阅读原文地址不能超过 1 KB')
  return typeof value === 'string' ? value.trim() : ''
}
