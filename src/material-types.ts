export type MaterialType = 'image' | 'voice' | 'video';

export const MATERIAL_RULES = {
  image: { label: '图片', maxBytes: 10 << 20, accept: '.bmp,.png,.jpeg,.jpg,.gif', hint: 'BMP、PNG、JPEG、GIF · 每张不超过 10 MiB' },
  voice: { label: '语音', maxBytes: 2 << 20, accept: '.mp3,.wma,.wav,.amr', hint: 'MP3、WMA、WAV、AMR · 不超过 2 MiB、60 秒' },
  video: { label: '视频', maxBytes: 10 << 20, accept: '.mp4', hint: 'MP4 · 每个不超过 10 MiB' },
} as const;

export function materialType(value: unknown): MaterialType {
  if (value !== 'image' && value !== 'voice' && value !== 'video') throw Error('不支持的素材类型');
  return value;
}

export function materialFileError(type: MaterialType, name: string, size: number): string {
  const rule = MATERIAL_RULES[type];
  if (!name || /[\x00-\x1f/\\]/.test(name) || name.length > 180) return '素材文件名无效或超过 180 个字符';
  const extension = /\.[^.]+$/.exec(name)?.[0].toLowerCase();
  if (!extension || !(rule.accept.split(',') as string[]).includes(extension)) return `请选择${rule.label}支持的文件格式`;
  if (!Number.isSafeInteger(size) || size < 1) return '素材文件为空';
  if (size > rule.maxBytes) return `${rule.label}文件不能超过 ${rule.maxBytes >> 20} MiB`;
  return '';
}

export interface MaterialUpload {
  type: MaterialType;
  name: string;
  data_url: string;
  title?: string;
  introduction?: string;
}

export interface MaterialCounts { image: number; voice: number; video: number }
export interface MaterialRead {
  chunk: string;
  total: number;
  hash: string;
  mime: string;
  url?: string;
  title?: string;
  introduction?: string;
}
