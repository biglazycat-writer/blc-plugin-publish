import { describe, expect, it } from 'vitest'
import { insertLink, toggleCode, toggleHeading, toggleList, wrapSelection } from './markdown-edit'

const bold = (text: string, start: number, end: number) => wrapSelection(text, start, end, '**', '粗体文字')

describe('wrapSelection', () => {
  it('wraps the selection and keeps it selected', () => {
    const edit = bold('写作的价值', 0, 5)
    expect(edit.text).toBe('**写作的价值**')
    expect(edit.text.slice(edit.start, edit.end)).toBe('写作的价值')
  })

  it('removes the markers when the selection is already wrapped', () => {
    expect(bold('**写作的价值**', 2, 7).text).toBe('写作的价值')
  })

  it('removes the markers when the caret sits between them', () => {
    expect(bold('****', 2, 2).text).toBe('')
  })

  it('inserts a placeholder and selects it when nothing is selected', () => {
    const edit = bold('正文', 2, 2)
    expect(edit.text).toBe('正文**粗体文字**')
    expect(edit.text.slice(edit.start, edit.end)).toBe('粗体文字')
  })
})

describe('toggleHeading', () => {
  it('adds a level-2 heading to the caret line', () => {
    const edit = toggleHeading('写作的价值\n\n第二段', 0, 0)
    expect(edit.text).toBe('## 写作的价值\n\n第二段')
    expect(edit.start).toBe(3)
  })

  it('replaces an existing heading level instead of stacking markers', () => {
    expect(toggleHeading('# 标题', 0, 0).text).toBe('## 标题')
  })

  it('removes the heading when the line already is that level', () => {
    expect(toggleHeading('## 标题', 0, 0).text).toBe('标题')
  })

  it('only touches the lines the selection covers', () => {
    const edit = toggleHeading('一\n二\n三', 2, 5)
    expect(edit.text).toBe('一\n## 二\n## 三')
    expect(edit.text.slice(edit.start, edit.end)).toBe('## 二\n## 三')
  })

  it('does not pull in the next line when the selection stops at its start', () => {
    expect(toggleHeading('一\n二\n三', 2, 4).text).toBe('一\n## 二\n三')
  })
})

describe('toggleList', () => {
  it('numbers every selected line', () => {
    expect(toggleList('一\n二\n三', 0, 5, true).text).toBe('1. 一\n2. 二\n3. 三')
  })

  it('turns numbered lines into bullets and back', () => {
    expect(toggleList('1. 一\n2. 二', 0, 8, false).text).toBe('- 一\n- 二')
    expect(toggleList('- 一\n- 二', 0, 8, false).text).toBe('一\n二')
  })

  it('leaves blank lines alone', () => {
    expect(toggleList('一\n\n二', 0, 4, false).text).toBe('- 一\n\n- 二')
  })
})

describe('toggleCode', () => {
  it('uses inline code for one line', () => {
    expect(toggleCode('npm run build', 0, 13).text).toBe('`npm run build`')
  })

  it('uses a fence for multiple lines', () => {
    const edit = toggleCode('a\nb', 0, 3)
    expect(edit.text).toBe('```\na\nb\n```')
    expect(edit.text.slice(edit.start, edit.end)).toBe('a\nb')
  })
})

describe('insertLink', () => {
  it('keeps the selected text as the label and selects the url', () => {
    const edit = insertLink('见文档', 1, 3, '链接文字')
    expect(edit.text).toBe('见[文档](url)')
    expect(edit.text.slice(edit.start, edit.end)).toBe('url')
  })

  it('falls back to the placeholder label', () => {
    expect(insertLink('', 0, 0, '链接文字').text).toBe('[链接文字](url)')
  })
})
