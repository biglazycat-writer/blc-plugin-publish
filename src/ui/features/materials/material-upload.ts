export function readMaterialFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(Error('无法读取素材文件'));
    reader.onerror = () => reject(Error('无法读取素材文件'));
    reader.onabort = () => reject(Error('素材文件读取已取消'));
    reader.readAsDataURL(file);
  });
}

export async function checkVoiceDuration(file: File) {
  // AMR/WMA are accepted by WeChat but not decoded by every browser.
  if (!/\.(mp3|wav)$/i.test(file.name)) return;
  const src = URL.createObjectURL(file);
  try {
    const duration = await new Promise<number>(resolve => {
      const audio = document.createElement('audio');
      const finish = (value: number) => { clearTimeout(timer); audio.onloadedmetadata = null; audio.onerror = null; audio.removeAttribute('src'); audio.load(); resolve(value); };
      const timer = setTimeout(() => finish(0), 5000);
      audio.onloadedmetadata = () => finish(audio.duration);
      audio.onerror = () => finish(0);
      audio.preload = 'metadata';
      audio.src = src;
    });
    if (duration > 60) throw Error('语音播放长度不能超过 60 秒');
  } finally { URL.revokeObjectURL(src); }
}
