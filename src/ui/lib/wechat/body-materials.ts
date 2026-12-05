import { BODY_MATERIAL_ANCHOR_LENGTH, type BodyMaterial } from '../../../body-materials'

type PMNode = Record<string, unknown>

/** 已经对上位的一条正文素材：`block` 是它锚定的正文块下标。 */
export type MaterialInsertion = BodyMaterial & { block: number }

/** 正文和素材块混排后的一个位置：要么是文章的第几块，要么是一条素材。 */
export type BodyLayoutEntry =
  | { kind: 'block'; index: number }
  | { kind: 'material'; material: MaterialInsertion }

/** 宽松对位时退到的长度：锚点的前 24 个字。段落末尾被改过也还能对上。 */
const ANCHOR_FALLBACK_LENGTH = 24

/** 按码点截取，别把末尾的 emoji 切成半个。 */
const head = (text: string, length: number) => Array.from(text).slice(0, length).join('')

function textOf(node: PMNode): string {
  if (node.type === 'text') return String(node.text ?? '')
  return ((node.content as PMNode[] | undefined) ?? []).map(textOf).join('')
}

/**
 * 段落锚点：块内全部文字，空白折叠成单个空格，只取前 120 字。
 * 没有文字的块（图片、表格）锚点为空，只能按下标对位。
 */
export function blockAnchor(node: PMNode | undefined): string {
  const text = node ? textOf(node) : ''
  return head(text.normalize('NFC').replace(/\s+/gu, ' ').trim(), BODY_MATERIAL_ANCHOR_LENGTH)
}

function locate(texts: string[], material: BodyMaterial): number {
  if (!material.anchor) return material.index < texts.length ? material.index : -1
  const nearest = (prefix: string): number => {
    let best = -1
    let distance = Number.POSITIVE_INFINITY
    texts.forEach((text, index) => {
      if (!text.startsWith(prefix)) return
      const current = Math.abs(index - material.index)
      if (current < distance) { best = index; distance = current }
    })
    return best
  }
  const exact = nearest(material.anchor)
  if (exact >= 0) return exact
  // 锚点范围里被改过：退到前 24 个字再找一次。
  const fallback = head(material.anchor, ANCHOR_FALLBACK_LENGTH)
  return fallback.length < material.anchor.length ? nearest(fallback) : -1
}

/**
 * 把每条素材对位到正文块上。按锚点文字找原段落，重复段落取离原下标最近的；
 * 找不到的进 `lost`（位置失效），调用方不渲染、不发布。
 */
export function resolveBodyMaterials(blocks: readonly PMNode[], materials: readonly BodyMaterial[]): { insertions: MaterialInsertion[]; lost: Set<string> } {
  const texts = blocks.map(blockAnchor)
  const insertions: MaterialInsertion[] = []
  const lost = new Set<string>()
  for (const material of materials) {
    const block = locate(texts, material)
    if (block < 0) lost.add(material.id)
    else insertions.push({ ...material, block })
  }
  return { insertions, lost }
}

/**
 * 正文块的排列：每块前面先排「before」的素材，块后面排「after」的素材，同一侧的多条按加入顺序。
 * 渲染按它输出，预览右键也按它把被点的顶层块反查回文章的哪一块（或哪条素材）。
 */
export function bodyMaterialLayout(blockCount: number, insertions: readonly MaterialInsertion[]): BodyLayoutEntry[] {
  const entries: BodyLayoutEntry[] = []
  for (let index = 0; index < blockCount; index++) {
    for (const material of insertions) if (material.block === index && material.side === 'before') entries.push({ kind: 'material', material })
    entries.push({ kind: 'block', index })
    for (const material of insertions) if (material.block === index && material.side === 'after') entries.push({ kind: 'material', material })
  }
  return entries
}
