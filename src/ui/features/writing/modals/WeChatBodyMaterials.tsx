import { useTranslation } from 'react-i18next'
import { Trash2 } from 'lucide-react'
import type { BodyMaterial } from '../../../../body-materials'

/** 列表里锚点段落只显示前几个字，够认出是哪一段就行。 */
const SNIPPET_LENGTH = 24

type Props = {
  materials: readonly BodyMaterial[]
  /** 位置失效的素材 id：原来的段落找不到了，预览和发布内容里都不带。 */
  lost: ReadonlySet<string>
  onRemove: (id: string) => void
}

function snippet(text: string): string {
  const chars = Array.from(text)
  return chars.length > SNIPPET_LENGTH ? chars.slice(0, SNIPPET_LENGTH).join('') + '…' : text
}

/**
 * 「正文素材」卡片：列出来自公众号素材库、插在正文里的图片，以及各自排在哪一段。
 * 素材由用户在预览里右键段落插入，这里只负责看清楚和删除。
 */
export function WeChatBodyMaterials({ materials, lost, onRemove }: Props) {
  const { t } = useTranslation('writing')
  const lostCount = materials.filter(material => lost.has(material.id)).length
  return <section className="wechatStyleSection wechatBodyMaterials" aria-label={t('wechatPublish.bodyMaterialsTitle')}>
    <h2>{t('wechatPublish.bodyMaterialsTitle')}</h2>
    <p className="wechatThemeDesc">{t('wechatPublish.bodyMaterialsHint')}</p>
    {lostCount > 0 && <p className="wechatBodyMaterialsLost" role="status">
      {t('wechatPublish.bodyMaterialsLostNotice', { n: lostCount })}
    </p>}
    {materials.length === 0 ? <p className="wechatBodyMaterialsEmpty">{t('wechatPublish.bodyMaterialsEmpty')}</p>
      : <ul className="wechatBodyMaterialList">
        {materials.map(material => {
          const misplaced = lost.has(material.id)
          return <li key={material.id} data-lost={misplaced || undefined}>
            <img src={material.url} alt="" referrerPolicy="no-referrer" />
            <div className="wechatBodyMaterialText">
              <strong>{material.name || t('wechatPublish.unnamedMaterial')}</strong>
              {misplaced
                ? <span className="wechatBodyMaterialLost"><b>{t('wechatPublish.bodyMaterialsLost')}</b>{t('wechatPublish.bodyMaterialsLostHint')}</span>
                : <span>{material.anchor
                  ? t(material.side === 'after' ? 'wechatPublish.bodyMaterialsAfter' : 'wechatPublish.bodyMaterialsBefore', { text: snippet(material.anchor) })
                  : t('wechatPublish.bodyMaterialsAtBlock', { n: material.index + 1 })}</span>}
            </div>
            <button type="button" className="publisherUtility" aria-label={t('wechatPublish.bodyMaterialsRemove')} onClick={() => onRemove(material.id)}>
              <Trash2 size={14} />{t('wechatPublish.bodyMaterialsRemove')}
            </button>
          </li>
        })}
      </ul>}
  </section>
}
