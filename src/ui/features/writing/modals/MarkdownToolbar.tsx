import { useTranslation } from 'react-i18next'
import type { RefObject } from 'react'
import { Bold, Code, Heading2, Italic, Link2, List, ListOrdered, Redo2, Undo2 } from 'lucide-react'
import {
  applyMarkdownEdit, insertLink, runHistory, toggleCode, toggleHeading, toggleList, wrapSelection,
  type MarkdownEdit,
} from '../../../lib/markdown-edit'

type Props = {
  target: RefObject<HTMLTextAreaElement | null>
  value: string
  onChange: (next: string) => void
}

type Action = { id: string; label: string; icon: typeof Bold; run: (text: string, start: number, end: number) => MarkdownEdit }

/**
 * Markdown 快捷排版条：只做「把选中的文字改写成 Markdown」这一件事，
 * 编辑本身仍由 textarea 承担，所以不会和源码、预览的既有逻辑打架。
 */
export function MarkdownToolbar({ target, value, onChange }: Props) {
  const { t } = useTranslation()

  const apply = (build: Action['run']) => {
    const area = target.current
    if (!area) return
    const start = area.selectionStart ?? area.value.length
    const end = area.selectionEnd ?? start
    applyMarkdownEdit(area, build(area.value, start, end))
    if (area.value !== value) onChange(area.value)
  }

  const history = (command: 'undo' | 'redo') => {
    const area = target.current
    if (!area || !runHistory(area, command)) return
    onChange(area.value)
  }

  const actions: Action[] = [
    { id: 'bold', label: t('wechatPublish.toolbarBold'), icon: Bold, run: (text, start, end) => wrapSelection(text, start, end, '**', t('wechatPublish.toolbarBoldText')) },
    { id: 'italic', label: t('wechatPublish.toolbarItalic'), icon: Italic, run: (text, start, end) => wrapSelection(text, start, end, '*', t('wechatPublish.toolbarItalicText')) },
    { id: 'heading', label: t('wechatPublish.toolbarHeading'), icon: Heading2, run: toggleHeading },
    { id: 'bullet', label: t('wechatPublish.toolbarBullet'), icon: List, run: (text, start, end) => toggleList(text, start, end, false) },
    { id: 'ordered', label: t('wechatPublish.toolbarOrdered'), icon: ListOrdered, run: (text, start, end) => toggleList(text, start, end, true) },
    { id: 'code', label: t('wechatPublish.toolbarCode'), icon: Code, run: toggleCode },
    { id: 'link', label: t('wechatPublish.toolbarLink'), icon: Link2, run: (text, start, end) => insertLink(text, start, end, t('wechatPublish.toolbarLinkText')) },
  ]
  const historyActions = [
    { id: 'undo', label: t('wechatPublish.toolbarUndo'), icon: Undo2, run: () => history('undo') },
    { id: 'redo', label: t('wechatPublish.toolbarRedo'), icon: Redo2, run: () => history('redo') },
  ]

  return (
    <div className="wechatSourceToolbar" role="toolbar" aria-label={t('wechatPublish.toolbarLabel')}>
      {actions.map(action => (
        <button key={action.id} type="button" className="wechatSourceTool" title={action.label} aria-label={action.label}
          // 按下时不抢焦点，textarea 的选区才不会丢。
          onMouseDown={event => event.preventDefault()} onClick={() => apply(action.run)}>
          <action.icon size={15} aria-hidden="true" />
        </button>
      ))}
      <span className="wechatSourceToolGap" aria-hidden="true" />
      {historyActions.map(action => (
        <button key={action.id} type="button" className="wechatSourceTool" title={action.label} aria-label={action.label}
          onMouseDown={event => event.preventDefault()} onClick={action.run}>
          <action.icon size={15} aria-hidden="true" />
        </button>
      ))}
    </div>
  )
}
