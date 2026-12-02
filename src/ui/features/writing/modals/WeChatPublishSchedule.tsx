import { useCallback, useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import {
  CalendarClock, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Inbox,
  Loader2, RefreshCw, Send, X,
} from 'lucide-react'
import { publishingApi } from '../../../bridge/publishing-api'
import type { WeChatPublication } from '../../../types/models'

type Props = {
  scheduled: boolean
  at: string
  onScheduled: (value: boolean) => void
  onTime: (value: string) => void
  newest?: WeChatPublication
  disabled: boolean
}

const MINUTES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]
const STATE_KEYS = {
  queued: 'stateQueued', submitting: 'stateSubmitting', processing: 'stateProcessing',
  published: 'statePublished', failed: 'stateFailed', uncertain: 'stateUncertain', cancelled: 'stateCancelled',
} as const
const PENDING: readonly WeChatPublication['state'][] = ['queued', 'submitting', 'processing']

const pad = (value: number) => String(value).padStart(2, '0')
const startOfDay = (date: Date) => { const copy = new Date(date); copy.setHours(0, 0, 0, 0); return copy }
const addDays = (date: Date, days: number) => { const copy = new Date(date); copy.setDate(copy.getDate() + days); return copy }
const atTime = (day: Date, hour: number, minute: number) => { const copy = new Date(day); copy.setHours(hour, minute, 0, 0); return copy }
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
const formatClock = (date: Date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`

/** 默认发表时间：一小时后，向上取整到整点或半点。 */
export function defaultScheduleTime(now = new Date()): Date {
  const next = new Date(now.getTime() + 3_600_000)
  next.setSeconds(0, 0)
  const minutes = next.getMinutes()
  next.setMinutes(minutes === 0 ? 0 : minutes <= 30 ? 30 : 60)
  return next
}

/** 周一为一周第一天的 6×7 日历格。 */
function monthCells(month: Date): Date[] {
  const first = new Date(month.getFullYear(), month.getMonth(), 1)
  const lead = (first.getDay() + 6) % 7
  return Array.from({ length: 42 }, (_, index) => addDays(first, index - lead))
}

function useLocale() {
  const { i18n } = useTranslation('writing')
  return i18n?.language === 'en-US' ? 'en-US' : 'zh-CN'
}

function formatDay(date: Date, locale: string) {
  const day = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', day: 'numeric' }).format(date)
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(date)
  return `${day} ${weekday}`
}

export function WeChatPublishSchedule({ scheduled, at, onScheduled, onTime, newest, disabled }: Props) {
  const { t } = useTranslation('writing')
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<WeChatPublication[]>([])
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      setItems(await publishingApi.listPublications())
      setError('')
    } catch (cause) {
      setError(String(cause))
    } finally {
      setReady(true)
    }
  }, [])

  useEffect(() => { void load() }, [load, newest])
  useEffect(() => {
    if (!open) return
    const timer = window.setInterval(() => void load(), 10_000)
    return () => window.clearInterval(timer)
  }, [open, load])
  // A freshly created plan belongs in the list, not only in the status line.
  useEffect(() => { if (newest) setOpen(true) }, [newest?.id])

  const plans = useMemo(
    () => newest && !items.some(item => item.id === newest.id) ? [newest, ...items] : items,
    [items, newest],
  )
  const pending = plans.filter(item => PENDING.includes(item.state)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const finished = plans.filter(item => !PENDING.includes(item.state))

  return <>
    <section className="wpsCard" aria-label={t('wechatPublish.timingTitle')}>
      <h2 className="wpsHead"><CalendarClock size={15} />{t('wechatPublish.timingTitle')}</h2>
      <div className="wpsModes" role="radiogroup" aria-label={t('wechatPublish.timingTitle')}>
        <button type="button" role="radio" className="wpsMode" aria-checked={!scheduled} disabled={disabled}
          onClick={() => onScheduled(false)}>
          <i className="wpsDot" aria-hidden="true" />
          <b><Inbox size={14} />{t('wechatPublish.modeDraft')}</b>
          <small>{t('wechatPublish.modeDraftHint')}</small>
        </button>
        <button type="button" role="radio" className="wpsMode" aria-checked={scheduled} disabled={disabled}
          onClick={() => { onScheduled(true); if (!at) onTime(defaultScheduleTime().toISOString()) }}>
          <i className="wpsDot" aria-hidden="true" />
          <b><Send size={14} />{t('wechatPublish.modeScheduled')}</b>
          <small>{t('wechatPublish.modeScheduledHint')}</small>
        </button>
      </div>
      {scheduled && <ScheduleTimeField value={at} onChange={onTime} disabled={disabled} />}
      <button type="button" className="wpsPlans" onClick={() => setOpen(true)}>
        <CalendarDays size={15} />
        <span>{t('wechatPublish.planTitle')}</span>
        {pending.length > 0
          ? <em>{t('wechatPublish.planPendingCount', { n: pending.length })}</em>
          : ready && !error ? <small>{t('wechatPublish.planNone')}</small> : <small aria-hidden="true">—</small>}
        <ChevronRight size={15} className="wpsPlansArrow" />
      </button>
    </section>
    {open && <PlanDrawer items={plans} pending={pending} finished={finished} ready={ready} error={error}
      onReload={() => void load()} onClose={() => setOpen(false)} />}
  </>
}

type Anchor = { top: number; left: number; width: number }

function ScheduleTimeField({ value, onChange, disabled }: { value: string; onChange: (value: string) => void; disabled: boolean }) {
  const { t } = useTranslation('writing')
  const locale = useLocale()
  const trigger = useRef<HTMLButtonElement>(null)
  const [anchor, setAnchor] = useState<Anchor>()
  const current = useMemo(() => {
    const parsed = value ? new Date(value) : undefined
    return parsed && Number.isFinite(parsed.getTime()) ? parsed : undefined
  }, [value])

  const presets = useMemo(() => {
    const now = new Date()
    const todayEvening = atTime(now, 20, 0)
    const tomorrowMorning = atTime(addDays(now, 1), 8, 0)
    return [
      { key: 'hour', label: t('wechatPublish.presetHour'), date: defaultScheduleTime(now) },
      { key: 'today', label: t('wechatPublish.presetToday'), date: todayEvening },
      { key: 'morning', label: t('wechatPublish.presetTomorrowAm'), date: tomorrowMorning },
    ].filter(preset => preset.date.getTime() > now.getTime())
  }, [t, value])

  const open = () => {
    const rect = trigger.current?.getBoundingClientRect()
    if (!rect) return
    const width = Math.min(304, window.innerWidth - 24)
    const height = 372
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12))
    const top = window.innerHeight - rect.bottom < height + 10 ? Math.max(12, rect.top - height - 8) : rect.bottom + 6
    setAnchor({ top, left, width })
  }

  const relative = current
    ? current.getTime() <= Date.now()
      ? t('wechatPublish.timePast')
      : dayDiffLabel(current, new Date(), t)
    : t('wechatPublish.timeRequired')

  return <div className="wpsTime">
    <button type="button" ref={trigger} className="wpsTimeValue" aria-haspopup="dialog" aria-expanded={!!anchor}
      disabled={disabled} onClick={() => (anchor ? setAnchor(undefined) : open())}>
      <CalendarDays size={16} />
      <span className="wpsTimeText">
        <b>{current ? `${formatDay(current, locale)} ${formatClock(current)}` : t('wechatPublish.timePick')}</b>
        <small>{relative}</small>
      </span>
      <ChevronDown size={15} />
    </button>
    <div className="wpsPresets" role="group" aria-label={t('wechatPublish.timeLabel')}>
      {presets.map(preset => <button type="button" key={preset.key} disabled={disabled}
        aria-pressed={current?.getTime() === preset.date.getTime()}
        onClick={() => onChange(preset.date.toISOString())}>{preset.label}</button>)}
    </div>
    <p className="wpsHint">{t('wechatPublish.scheduleHint')}</p>
    {anchor && <TimePopover value={current} anchor={anchor} locale={locale} trigger={trigger}
      onApply={date => { onChange(date ? date.toISOString() : ''); setAnchor(undefined) }}
      onClose={() => setAnchor(undefined)} />}
  </div>
}

type Translate = (key: string, options?: Record<string, unknown>) => string

function dayDiffLabel(date: Date, now: Date, t: Translate) {
  const diff = Math.round((startOfDay(date).getTime() - startOfDay(now).getTime()) / 86_400_000)
  if (diff <= 0) return t('wechatPublish.dayToday')
  if (diff === 1) return t('wechatPublish.dayTomorrow')
  if (diff === 2) return t('wechatPublish.dayAfterTomorrow')
  return t('wechatPublish.dayIn', { n: diff })
}

function inLabel(date: Date, now: Date, t: Translate) {
  const minutes = Math.round((date.getTime() - now.getTime()) / 60_000)
  if (minutes <= 0) return t('wechatPublish.timePast')
  if (minutes < 60) return t('wechatPublish.inMinutes', { n: minutes })
  const hours = Math.round(minutes / 60)
  if (hours < 24) return t('wechatPublish.inHours', { n: hours })
  return t('wechatPublish.dayIn', { n: Math.round(hours / 24) })
}

function TimePopover({ value, anchor, locale, trigger, onApply, onClose }: {
  value?: Date
  anchor: Anchor
  locale: string
  trigger: RefObject<HTMLButtonElement | null>
  onApply: (date: Date | null) => void
  onClose: () => void
}) {
  const { t } = useTranslation('writing')
  const [draft, setDraft] = useState(() => value ?? defaultScheduleTime())
  const [month, setMonth] = useState(() => new Date(draft.getFullYear(), draft.getMonth(), 1))
  const panel = useRef<HTMLDivElement>(null)
  const cells = useMemo(() => monthCells(month), [month])
  const now = new Date()
  const today = startOfDay(now)
  const monthLabel = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long' }).format(month)
  const weekdays = useMemo(() => {
    const format = new Intl.DateTimeFormat(locale, { weekday: 'narrow' })
    return Array.from({ length: 7 }, (_, index) => format.format(addDays(new Date(2024, 0, 1), index)))
  }, [locale])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); onClose() } }
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node
      // The trigger owns the toggle; closing here would fight its onClick.
      if (panel.current?.contains(target) || trigger.current?.contains(target)) return
      onClose()
    }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onPointer, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onPointer, true)
    }
  }, [onClose, trigger])

  const valid = draft.getTime() > Date.now()
  return <div className="wpsCal" ref={panel} role="dialog" aria-label={t('wechatPublish.timeLabel')}
    style={{ top: anchor.top, left: anchor.left, width: anchor.width }}>
    <header className="wpsCalHead">
      <button type="button" aria-label={t('wechatPublish.calendarPrevMonth')}
        onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronLeft size={15} /></button>
      <b>{monthLabel}</b>
      <button type="button" aria-label={t('wechatPublish.calendarNextMonth')}
        onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronRight size={15} /></button>
    </header>
    <div className="wpsCalWeek">{weekdays.map((label, index) => <span key={index}>{label}</span>)}</div>
    <div className="wpsCalGrid">
      {cells.map(cell => {
        const outside = cell.getMonth() !== month.getMonth()
        const past = startOfDay(cell) < today
        return <button type="button" key={cell.toISOString()} disabled={past}
          className="wpsCalDay" data-outside={outside || undefined} data-today={sameDay(cell, now) || undefined}
          aria-pressed={sameDay(cell, draft)} onClick={() => setDraft(atTime(cell, draft.getHours(), draft.getMinutes()))}>
          {cell.getDate()}
        </button>
      })}
    </div>
    <div className="wpsCalClock">
      <span>{t('wechatPublish.timeLabel')}</span>
      <select aria-label={t('wechatPublish.hourLabel')} value={draft.getHours()}
        onChange={event => setDraft(atTime(draft, Number(event.target.value), draft.getMinutes()))}>
        {Array.from({ length: 24 }, (_, hour) => <option key={hour} value={hour}>{pad(hour)}</option>)}
      </select>
      <i>:</i>
      <select aria-label={t('wechatPublish.minuteLabel')} value={draft.getMinutes()}
        onChange={event => setDraft(atTime(draft, draft.getHours(), Number(event.target.value)))}>
        {MINUTES.map(minute => <option key={minute} value={minute}>{pad(minute)}</option>)}
      </select>
    </div>
    <footer className="wpsCalFoot">
      <button type="button" className="wpsLink" onClick={() => onApply(null)}>{t('wechatPublish.calendarClear')}</button>
      <div>
        <button type="button" onClick={onClose}>{t('wechatPublish.cancelCrop')}</button>
        <button type="button" className="lbBtn primary" disabled={!valid} onClick={() => onApply(draft)}>
          {t('wechatPublish.calendarConfirm')}
        </button>
      </div>
    </footer>
    {!valid && <p className="wpsCalHint" role="status">{t('wechatPublish.timePast')}</p>}
  </div>
}

function PlanDrawer({ items, pending, finished, ready, error, onReload, onClose }: {
  items: WeChatPublication[]
  pending: WeChatPublication[]
  finished: WeChatPublication[]
  ready: boolean
  error: string
  onReload: () => void
  onClose: () => void
}) {
  const { t } = useTranslation(['writing', 'common'])
  const titleId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const [cancelling, setCancelling] = useState('')
  const [refresh, setRefresh] = useState(false)
  const [, tick] = useState(0)

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => { if (element?.open) element.close() }
  }, [])
  // Keeps "还有 3 小时" honest while the drawer stays open.
  useEffect(() => {
    const timer = window.setInterval(() => tick(value => value + 1), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  const cancel = async (id: string) => {
    setCancelling(id)
    try {
      await publishingApi.cancelPublication(id)
      onReload()
    } catch { /* the list refresh below surfaces the failure */ }
    finally { setCancelling('') }
  }
  const reload = () => { setRefresh(true); onReload(); window.setTimeout(() => setRefresh(false), 600) }
  const now = new Date()
  const row = (item: WeChatPublication) => {
    const at = new Date(item.at)
    return <article className="pubRow" data-state={item.state} key={item.id}>
      <div className="pubRowTime">
        <span>{at.getMonth() + 1}/{at.getDate()}</span>
        <b>{formatClock(at)}</b>
      </div>
      <div className="pubRowBody">
        <div className="pubRowTop">
          <span className="pubPill" data-state={item.state}>{t(`wechatPublish.${STATE_KEYS[item.state]}`)}</span>
          {PENDING.includes(item.state) && <span className="pubRowWhen">{inLabel(at, now, t)}</span>}
        </div>
        <p className="pubRowTitle">{item.title || t('wechatPublish.untitledArticle')}</p>
        {item.message && <p className="pubRowMsg">{item.message}</p>}
        {item.state === 'queued' && <div className="pubRowActions">
          <button type="button" className="pubLink" disabled={cancelling === item.id} onClick={() => void cancel(item.id)}>
            {cancelling === item.id && <Loader2 size={11} className="wechatSpin" />}
            {t('wechatPublish.planCancel')}
          </button>
        </div>}
      </div>
    </article>
  }

  return createPortal(
    <dialog ref={dialog} className="pubDrawer" aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); onClose() }}
      onClick={event => { if (event.target === dialog.current) onClose() }}>
      <header className="pubDrawerHead">
        <h2 id={titleId}><CalendarDays size={17} />{t('wechatPublish.planTitle')}</h2>
        {pending.length > 0 && <span className="pubDrawerCount">{pending.length}</span>}
        <button type="button" className="pubIconBtn" aria-label={t('wechatPublish.planRefresh')} onClick={reload}>
          <RefreshCw size={15} className={refresh ? 'wechatSpin' : undefined} />
        </button>
        <button type="button" className="pubIconBtn" aria-label={t('common:actions.close')} onClick={onClose}><X size={17} /></button>
      </header>
      <div className="pubDrawerBody">
        {error && <div className="pubDrawerError" role="alert">
          <span>{t('wechatPublish.planLoadError')}</span>
          <button type="button" className="lbBtn" onClick={onReload}>{t('wechatPublish.planRetry')}</button>
        </div>}
        {!ready && !error && <p className="coverPickerLoading" role="status"><Loader2 size={15} className="wechatSpin" />{t('wechatPublish.planLoading')}</p>}
        {ready && !error && !items.length && <div className="pubEmpty">
          <CalendarDays size={26} />
          <b>{t('wechatPublish.planEmpty')}</b>
          <p>{t('wechatPublish.planEmptyHint')}</p>
        </div>}
        {pending.length > 0 && <section className="pubGroup">
          <h3 className="pubGroupTitle">{t('wechatPublish.planGroupPending')}</h3>
          <div className="pubList">{pending.map(row)}</div>
        </section>}
        {finished.length > 0 && <section className="pubGroup">
          <h3 className="pubGroupTitle">{t('wechatPublish.planGroupFinished')}</h3>
          <div className="pubList">{finished.map(row)}</div>
        </section>}
      </div>
    </dialog>, document.body,
  )
}
