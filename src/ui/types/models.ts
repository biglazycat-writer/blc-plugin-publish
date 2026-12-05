import type { CoverCrop, CoverRotation } from '../../cover-crop'

export interface WeChatMPConfig {
  app_id: string
  proxy_url?: string
  app_secret: string
  secret_configured: boolean
  account_name: string
  /** 账号里配置好的发布作者，发布时可直接选。 */
  authors: string[]
  /** 新建草稿时默认填入的作者，必须是 authors 里的一项。 */
  default_author: string
  /** 常用阅读原文地址与新文章默认地址，兼容旧账号配置。 */
  source_urls?: string[]
  default_source_url?: string
  last_verified_at: string
  last_error: string
}

export interface WeChatMPEgressIP {
  ip: string
  whitelisted: boolean
  via_proxy: boolean
  message: string
}

export interface WeChatMPMaterial {
  media_id: string
  name: string
  url: string
  update_time: number
}

export interface WeChatMPMaterialPage {
  items: WeChatMPMaterial[]
  total_count: number
  item_count: number
}

/** One article-body image slated for upload to the account's material library. */
export interface WeChatMPDraftImage {
  /** The src exactly as it appears in the article HTML; it is rewired to the CDN URL. */
  placeholder: string
  /** Base64 data URL carrying the actual bytes. */
  data_url: string
}

/** One body-image upload outcome, reported back in input order. */
export interface WeChatMPImageResult {
  placeholder: string
  url: string
  error?: string
}

export interface WeChatMPDraftInput {
  title: string
  author: string
  /** Clicking 阅读原文 opens this optional HTTP(S) URL. */
  content_source_url?: string
  /** Article HTML. Body images keep their original srcs here; the backend rewires them to CDN URLs. */
  content: string
  digest: string
  /** Permanent-material id already in the library. When empty, thumb_data_url is uploaded instead. */
  thumb_media_id: string
  /** Cover as a data URL or http URL, uploaded to the permanent library when thumb_media_id is empty. */
  thumb_data_url: string
  cover_rotation?: CoverRotation
  cover_crops: CoverCrop[]
  need_open_comment: boolean
  only_fans_can_comment: boolean
  /** Body images uploaded and rewired before the draft is created. */
  images: WeChatMPDraftImage[]
}

export interface WeChatMPDraftResult {
  media_id: string
  images: WeChatMPImageResult[]
  failed_images: number
  thumb_media_id: string
  message: string
}

export interface WeChatPublication {
  id: string
  title: string
  draftID: string
  at: string
  state: 'queued' | 'submitting' | 'processing' | 'published' | 'failed' | 'uncertain' | 'cancelled'
  publishID?: string
  articleID?: string
  message?: string
}
