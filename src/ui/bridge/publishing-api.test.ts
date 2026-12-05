import { beforeEach, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ commands: { invoke: vi.fn() }, tasks: { get: vi.fn() } }));
vi.mock('blc-plugin-sdk/browser', () => ({ connect: async () => mock }));
import { invoke, publishingApi } from './publishing-api';
beforeEach(() => { vi.useRealTimers(); mock.commands.invoke.mockReset().mockResolvedValue({ id: 'one' }); mock.tasks.get.mockReset(); });
it('keeps task failure codes without replaying the command', async () => {
  mock.tasks.get.mockResolvedValue({ id: 'one', state: 'failed', errorCode: 'DRAFT_CONFLICT', error: 'changed' });
  await expect(invoke('draft.create')).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
  expect(mock.commands.invoke).toHaveBeenCalledTimes(1);
});
it('bounds waiting even if the task query hangs', async () => {
  vi.useFakeTimers();
  mock.tasks.get.mockReturnValue(new Promise(() => {}));
  const check = expect(invoke('draft.create')).rejects.toMatchObject({ code: 'TIMEOUT' });
  await vi.advanceTimersByTimeAsync(300000);
  await check;
  expect(mock.commands.invoke).toHaveBeenCalledTimes(1);
  vi.useRealTimers();
});

it('assembles bounded material segments into a media blob and reads video URLs separately', async () => {
  const text = btoa('material-bytes');
  mock.tasks.get.mockResolvedValueOnce({ id: 'one', state: 'completed', result: { chunk: text.slice(0, 8), total: text.length, hash: 'h', mime: 'audio/mpeg' } });
  mock.tasks.get.mockResolvedValueOnce({ id: 'one', state: 'completed', result: { chunk: text.slice(8), total: text.length, hash: 'h', mime: 'audio/mpeg' } });
  const result = await publishingApi.readMaterial('voice', 'voice-one');
  expect(result.blob?.type).toBe('audio/mpeg');
  expect(result.blob?.size).toBe('material-bytes'.length);
  expect(mock.commands.invoke).toHaveBeenNthCalledWith(1, 'materials.read', { type: 'voice', media_id: 'voice-one', offset: 0, hash: '' });
  expect(mock.commands.invoke).toHaveBeenNthCalledWith(2, 'materials.read', { type: 'voice', media_id: 'voice-one', offset: 8, hash: 'h' });
  mock.tasks.get.mockResolvedValueOnce({ id: 'one', state: 'completed', result: { url: 'https://example.test/video.mp4', title: '视频', introduction: '简介' } });
  expect(await publishingApi.readMaterial('video', 'video-one')).toEqual({ url: 'https://example.test/video.mp4', title: '视频', introduction: '简介' });
});

it('rejects incomplete or changed material segments instead of creating a damaged preview', async () => {
  mock.tasks.get.mockResolvedValueOnce({ id: 'one', state: 'completed', result: { chunk: 'YWJj', total: 8, hash: 'h', mime: 'image/png' } });
  mock.tasks.get.mockResolvedValueOnce({ id: 'one', state: 'completed', result: { chunk: 'YWJj', total: 8, hash: 'changed', mime: 'image/png' } });
  await expect(publishingApi.readMaterial('image', 'image-one')).rejects.toThrow('无效的素材预览片段');
});
