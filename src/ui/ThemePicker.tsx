import { Palette } from 'lucide-react'
import { WECHAT_THEMES } from './lib/wechat/wechat-themes'
import { setThemeId, useWeChatTheme } from './lib/theme'

/** 公众号主题切换：放在预览栏，改主题时立刻能看到正文变化。 */
export default function ThemePicker() {
  const theme = useWeChatTheme()
  return <label className="themePicker themePickerCompact" title={theme.description}>
    <Palette size={14} aria-hidden="true" />
    <select aria-label="公众号主题" value={theme.id} onChange={event => setThemeId(event.target.value)}>
      {WECHAT_THEMES.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
  </label>
}
