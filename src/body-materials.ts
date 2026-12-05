/** 正文素材：从公众号素材库插进正文的一条图片，只对公众号生效，不进文稿。 */
export type BodyMaterial = {
  /** 本地标识，列表的 key 和删除都靠它。 */
  id: string;
  media_id: string;
  /** 微信图床地址，导出时原样写进正文、不上传。 */
  url: string;
  /** 素材名称，用作图片 alt 和列表显示；可能为空。 */
  name: string;
  /** 插在锚点段落的前面还是后面。 */
  side: 'before' | 'after';
  /** 锚点段落的规范化文字（前 120 字）；为空时只按下标对位。 */
  anchor: string;
  /** 插入时锚点段落的下标，重复段落里用来选最近的一个。 */
  index: number;
};

export const BODY_MATERIAL_LIMIT = 50;
export const BODY_MATERIAL_ANCHOR_LENGTH = 120;

// 主机名只认字母、数字、点和连字符：`https://evil.com\@mmbiz.qpic.cn/x` 这类写法浏览器会访问 evil.com，不能放过去。
const WECHAT_CDN_HOST = /^https?:\/\/[a-z0-9.-]*mmbiz\.(qpic|qlogo)\.cn\//i;

/** 微信图床上的图片：公众号正文里原样可用，不需要也不应该再上传。 */
export function isWeChatCdnImage(value: unknown): value is string {
  return typeof value === 'string' && WECHAT_CDN_HOST.test(value);
}

const cleanText = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : '';

/**
 * 逐条校验正文素材，不合规的条目直接丢掉而不是整份拒绝：
 * 一条坏数据不该让整篇文章的发布设置存不下去。
 */
export function normalizeBodyMaterials(value: unknown): BodyMaterial[] {
  if (!Array.isArray(value)) return [];
  const result: BodyMaterial[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const id = cleanText(record.id, 64);
    const mediaID = cleanText(record.media_id, 256);
    const url = record.url;
    const side = record.side === 'before' || record.side === 'after' ? record.side : '';
    const index = typeof record.index === 'number' && Number.isSafeInteger(record.index) && record.index >= 0 ? record.index : -1;
    if (!id || seen.has(id) || !mediaID || /[\x00-\x20\x7f]/.test(mediaID) || !side || index < 0) continue;
    if (!isWeChatCdnImage(url) || url.length > 2000) continue;
    seen.add(id);
    result.push({ id, media_id: mediaID, url, name: cleanText(record.name, 180), side, anchor: cleanText(record.anchor, BODY_MATERIAL_ANCHOR_LENGTH), index });
    if (result.length >= BODY_MATERIAL_LIMIT) break;
  }
  return result;
}
