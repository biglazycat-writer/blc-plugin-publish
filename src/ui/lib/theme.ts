import { useSyncExternalStore } from 'react'
import { getWeChatTheme } from './wechat/wechat-themes'

const key = 'wechat-publish-theme'
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
const selectedTheme = () => getWeChatTheme(localStorage.getItem(key), localStorage.getItem('publish-theme'))

export function setThemeId(id: string) {
  localStorage.setItem(key, getWeChatTheme(id).id)
  listeners.forEach(listener => listener())
}

export function useWeChatTheme() {
  return useSyncExternalStore(subscribe, selectedTheme)
}
