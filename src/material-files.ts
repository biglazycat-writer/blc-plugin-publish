import { createHash } from 'node:crypto';
import { materialType, materialFileError, type MaterialUpload } from './material-types.js';

export function materialID(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 256 || /[\x00-\x20]/.test(value)) throw Error('无效的素材 ID');
  return value;
}

export function materialMime(data: Buffer): string {
  if (data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (data[0] === 255 && data[1] === 216 && data[2] === 255) return 'image/jpeg';
  if (/^GIF8[79]a$/.test(data.subarray(0, 6).toString())) return 'image/gif';
  if (data.subarray(0, 2).toString() === 'BM') return 'image/bmp';
  if (data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WAVE') return 'audio/wav';
  if (data.subarray(0, 5).toString() === '#!AMR') return 'audio/amr';
  if (data.subarray(0, 16).equals(Buffer.from('3026b2758e66cf11a6d900aa0062ce6c', 'hex'))) return 'audio/x-ms-wma';
  if (data.subarray(0, 3).toString() === 'ID3' || data[0] === 255 && (data[1] & 224) === 224) return 'audio/mpeg';
  if (data.subarray(4, 8).toString() === 'ftyp') return 'video/mp4';
  return 'application/octet-stream';
}

export function prepareMaterial(value: MaterialUpload) {
  if (!value || typeof value !== 'object') throw Error('无效的素材上传内容');
  const type = materialType(value.type);
  if (typeof value.name !== 'string' || typeof value.data_url !== 'string' || value.data_url.length > 15 << 20) throw Error('无效的素材文件');
  const match = /^data:[\w.+/-]*;base64,([A-Za-z0-9+/]*={0,2})$/.exec(value.data_url);
  if (!match || match[1].length % 4) throw Error('无效的素材文件数据');
  const data = Buffer.from(match[1], 'base64');
  const error = materialFileError(type, value.name, data.length);
  if (error) throw Error(error);
  const mime = materialMime(data);
  const expected: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.bmp': 'image/bmp', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.amr': 'audio/amr', '.wma': 'audio/x-ms-wma', '.mp4': 'video/mp4' };
  if (expected[/\.[^.]+$/.exec(value.name)![0].toLowerCase()] !== mime) throw Error('文件内容与素材格式不符');
  let description: { title: string; introduction: string } | undefined;
  if (type === 'video') {
    const title = typeof value.title === 'string' ? value.title.trim() : '';
    const introduction = typeof value.introduction === 'string' ? value.introduction.trim() : '';
    if (!title || [...title].length > 64 || [...introduction].length > 1000) throw Error('视频标题须为 1–64 个字符，简介最多 1000 个字符');
    description = { title, introduction };
  }
  return { type, name: value.name, data, mime, description };
}

export function materialChunk(text: string, mime: string, args: { offset?: number; hash?: string }) {
  const offset = args.offset ?? 0;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > text.length) throw Error('无效的素材读取范围');
  const hash = createHash('sha256').update(text).digest('hex');
  if (offset > 0 && args.hash !== hash || args.hash && args.hash !== hash) throw Error('素材预览已过期，请重新读取');
  return { chunk: text.slice(offset, offset + 96 * 1024), total: text.length, hash, mime };
}
