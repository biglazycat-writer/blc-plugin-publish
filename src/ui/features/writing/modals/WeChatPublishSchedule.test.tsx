import React, { useState, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WeChatPublishSchedule, defaultScheduleTime } from './WeChatPublishSchedule'

const bridge = vi.hoisted(() => ({ list: vi.fn(), cancel: vi.fn() }))
vi.mock('../../../bridge/publishing-api', () => ({
  publishingApi: { listPublications: bridge.list, cancelPublication: bridge.cancel },
}))
vi.mock('react-i18next', async () => {
  const { default: { wechatPublish } } = await import('../../../i18n/zh-CN/writing.json')
  const t = (key: string, options?: Record<string, unknown>) => {
    if (key.startsWith('common:')) return key.slice(7)
    const template = String(wechatPublish[key.replace('wechatPublish.', '') as keyof typeof wechatPublish] ?? key)
    return options ? template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options[name] ?? '')) : template
  }
  return { useTranslation: () => ({ t, i18n: { language: 'zh-CN' } }) }
})

let root: Root
let element: HTMLDivElement
let time = ''
const schedule = (at: string) => ({ id: `plan-${at}`, title: '计划中的文章', draftID: 'draft', at, state: 'queued' as const })

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.clearAllMocks()
  time = ''
  bridge.list.mockResolvedValue([])
  bridge.cancel.mockImplementation(async (id: string) => ({ id, state: 'cancelled' }))
  if (!HTMLDialogElement.prototype.showModal) {
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value(this: HTMLDialogElement) { this.open = true } })
    Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value(this: HTMLDialogElement) { this.open = false } })
  }
  element = document.createElement('div')
  document.body.append(element)
  root = createRoot(element)
})
afterEach(async () => { await act(async () => root.unmount()); element.remove(); document.body.innerHTML = ''; vi.useRealTimers() })

function Harness() {
  const [scheduled, setScheduled] = useState(false)
  const [at, setAt] = useState('')
  time = at
  return <WeChatPublishSchedule scheduled={scheduled} at={at} disabled={false}
    onScheduled={setScheduled} onTime={setAt} />
}
async function mount() { await act(async () => root.render(<Harness />)) }
const click = async (target: Element | null | undefined) => { await act(async () => (target as HTMLElement).click()) }
const byText = (name: string) => [...document.querySelectorAll<HTMLElement>('button')].find(item => item.textContent?.trim() === name)
const mode = (name: string) => [...document.querySelectorAll<HTMLElement>('.wpsModes button')].find(item => item.textContent?.includes(name))

describe('publish schedule', () => {
  it('rounds the default time up to a half hour boundary', () => {
    expect(defaultScheduleTime(new Date(2026, 11, 2, 10, 0)).getTime()).toBe(new Date(2026, 11, 2, 11, 0).getTime())
    expect(defaultScheduleTime(new Date(2026, 11, 2, 10, 45)).getTime()).toBe(new Date(2026, 11, 2, 12, 0).getTime())
  })

  it('pre-fills a valid future time when switching to scheduled mode', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 2, 10, 0))
    await mount()
    expect(document.querySelector('.wpsTime')).toBeNull()
    await click(mode('定时发表'))
    expect(mode('定时发表')?.getAttribute('aria-checked')).toBe('true')
    expect(time).toBe(new Date(2026, 11, 2, 11, 0).toISOString())
    expect(document.querySelector('.wpsTimeText b')?.textContent).toBe('2026年12月2日 周三 11:00')
  })

  it('picks a custom day from the calendar and clears it again', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 2, 10, 0))
    await mount()
    await click(mode('定时发表'))
    await click(document.querySelector('.wpsTimeValue'))
    const calendar = document.querySelector('.wpsCal')!
    expect(calendar).toBeTruthy()
    const day = [...calendar.querySelectorAll<HTMLElement>('.wpsCalDay')]
      .find(item => item.textContent === '15' && !item.hasAttribute('data-outside'))!
    await click(day)
    expect(day.getAttribute('aria-pressed')).toBe('true')
    await click(byText('确定'))
    expect(document.querySelector('.wpsCal')).toBeNull()
    expect(time).toBe(new Date(2026, 11, 15, 11, 0).toISOString())
    await click(document.querySelector('.wpsTimeValue'))
    await click(byText('清除'))
    expect(time).toBe('')
  })

  it('lists pending plans in a dedicated drawer and cancels one', async () => {
    bridge.list.mockResolvedValue([schedule(new Date(2026, 11, 10, 9, 58).toISOString())])
    await mount()
    expect(document.querySelector('.wpsPlans')?.textContent).toContain('发表计划')
    expect(document.querySelector('.wpsPlans em')?.textContent).toBe('1 项待发表')
    expect(document.querySelector('.pubDrawer')).toBeNull()
    await click(document.querySelector('.wpsPlans'))
    const drawer = document.querySelector('.pubDrawer')!
    expect(drawer).toBeTruthy()
    expect(drawer.querySelector('.pubRowTitle')?.textContent).toBe('计划中的文章')
    expect(drawer.querySelector('.pubPill')?.textContent).toBe('等待发表')
    expect(drawer.querySelector('.pubDrawerCount')?.textContent).toBe('1')
    await click(byText('取消计划'))
    expect(bridge.cancel).toHaveBeenCalledWith('plan-' + new Date(2026, 11, 10, 9, 58).toISOString())
  })

  it('shows the empty state when no plan exists yet', async () => {
    await mount()
    await click(document.querySelector('.wpsPlans'))
    expect(document.querySelector('.pubEmpty')?.textContent).toContain('还没有发表计划')
  })
})
