import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WeChatMaterialLibrary } from './WeChatMaterialLibrary';

const api = vi.hoisted(() => ({ getWeChatMPConfig: vi.fn(), getMaterialCounts: vi.fn(), listWeChatMPMaterial: vi.fn(), readMaterial: vi.fn(), uploadMaterial: vi.fn(), deleteMaterial: vi.fn() }));
vi.mock('../../bridge/publishing-api', () => ({ publishingApi: api }));
vi.mock('./material-upload', () => ({ readMaterialFile: vi.fn(async () => 'data:application/octet-stream;base64,YWJj'), checkVoiceDuration: vi.fn(async () => {}) }));
let root: Root, element: HTMLDivElement;
const closed = vi.fn();
const picked = vi.fn();
const item = (id: string) => ({ media_id: id, name: `${id}.png`, url: 'https://example.test/cover.png', update_time: 1 });
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(value => value.textContent?.trim() === text)!;
const click = async (value: HTMLElement) => { await act(async () => value.click()); };
const mount = async (onPick?: typeof picked) => { await act(async () => root.render(<WeChatMaterialLibrary onClose={closed} onPick={onPick} />)); };
async function files(...values: File[]) {
  const input = document.querySelector<HTMLInputElement>('.materialToolbar input[type=file]')!;
  Object.defineProperty(input, 'files', { configurable: true, value: values });
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
}
beforeEach(() => {
  vi.clearAllMocks(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  api.getWeChatMPConfig.mockResolvedValue({ app_id: 'wx-one', account_name: '测试公众号', secret_configured: true });
  api.getMaterialCounts.mockResolvedValue({ image: 21, voice: 2, video: 1 });
  api.listWeChatMPMaterial.mockImplementation(async (offset: number) => ({ items: offset ? [item('last')] : [item('one'), item('two')], total_count: 21, item_count: offset ? 1 : 2 }));
  api.readMaterial.mockResolvedValue({ blob: new Blob(['image'], { type: 'image/png' }) });
  api.uploadMaterial.mockResolvedValue({ media_id: 'uploaded', url: '' });
  api.deleteMaterial.mockResolvedValue({ deleted: true });
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:fixture'), revokeObjectURL: vi.fn() }));
  element = document.createElement('div'); document.body.append(element); root = createRoot(element);
});
afterEach(async () => { await act(async () => root.unmount()); element.remove(); vi.unstubAllGlobals(); });

it('opens a modal, paginates and switches all three material types without using the old list', async () => {
  await mount();
  expect(document.querySelector('[role=dialog]')?.getAttribute('aria-modal')).toBe('true');
  expect(document.body.textContent).toContain('测试公众号');
  expect(element.inert).toBe(true);
  expect(api.listWeChatMPMaterial).toHaveBeenLastCalledWith(0, 20, 'image');
  await click(document.querySelector('[aria-label="下一页素材"]')!);
  expect(api.listWeChatMPMaterial).toHaveBeenLastCalledWith(20, 20, 'image');
  await click(document.querySelectorAll('[role=tab]')[1] as HTMLElement);
  expect(api.listWeChatMPMaterial).toHaveBeenLastCalledWith(0, 20, 'voice');
  expect(document.querySelector<HTMLInputElement>('input[type=file]')?.accept).toBe('.mp3,.wma,.wav,.amr');
  await click(document.querySelectorAll('[role=tab]')[2] as HTMLElement);
  expect(api.listWeChatMPMaterial).toHaveBeenLastCalledWith(0, 20, 'video');
});

it('offers only images with nothing to select or delete when picking for the article body, and hands the material back', async () => {
  await mount(picked);
  // 选择模式只列图片：语音、视频进不了公众号正文，页签直接不给。
  expect([...document.querySelectorAll('[role=tab]')].map(tab => tab.textContent)).toEqual(['图片21']);
  expect(api.listWeChatMPMaterial).toHaveBeenCalledWith(0, 20, 'image');
  expect(document.body.textContent).toContain('选择要插入的素材');
  expect(document.querySelector('[aria-label="选择当前页素材"]')).toBeNull();
  expect(document.querySelector('[aria-label="删除 one.png"]')).toBeNull();
  await click(document.querySelector('[aria-label="预览 one.png"]')!);
  // 详情里没有「删除素材」，换成「插入到正文」
  expect([...document.querySelectorAll('.materialUploadActions button')].map(control => control.textContent)).toEqual(['插入到正文']);
  await click(button('插入到正文'));
  expect(picked).toHaveBeenCalledWith(item('one'));
  expect(api.deleteMaterial).not.toHaveBeenCalled();
  // 插入之后由发布面板关弹窗，素材库自己不关
  expect(document.querySelector('.materialDialog')).not.toBeNull();
  expect(closed).not.toHaveBeenCalled();
});

it('ignores late responses from the previous type', async () => {
  let finish!: (value: object) => void;
  api.listWeChatMPMaterial.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await mount();
  await click(document.querySelectorAll('[role=tab]')[1] as HTMLElement);
  await act(async () => finish({ items: [item('stale')], total_count: 99 }));
  expect(document.querySelector('[aria-label="预览 stale.png"]')).toBeNull();
});

it('reads original files for preview and releases the object URL when changing the selection', async () => {
  await mount();
  await click(document.querySelector('[aria-label="预览 one.png"]')!);
  expect(api.readMaterial).toHaveBeenCalledWith('image', 'one');
  expect(document.querySelector<HTMLImageElement>('.materialFullPreview img')?.src).toBe('blob:fixture');
  await click(document.querySelector('[aria-label="预览 two.png"]')!);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:fixture');
});

it('uploads multiple files independently and retries only failures', async () => {
  api.uploadMaterial.mockResolvedValueOnce({ media_id: 'first' }).mockRejectedValueOnce(Error('微信拒绝上传')).mockResolvedValueOnce({ media_id: 'second' });
  await mount();
  await files(new File(['one'], 'first.png'), new File(['two'], 'second.png'));
  await click(button('上传 2 个文件'));
  expect(api.uploadMaterial).toHaveBeenCalledTimes(2);
  expect(document.body.textContent).toContain('微信拒绝上传');
  expect(document.body.textContent).toContain('1 个成功，1 个失败');
  await click(button('上传 1 个文件'));
  expect(api.uploadMaterial).toHaveBeenCalledTimes(3);
  expect(api.uploadMaterial.mock.calls[2][0].name).toBe('second.png');
});

it('sends video title and introduction, rejects invalid file formats and prevents closing during upload', async () => {
  let finish!: (value: object) => void;
  api.uploadMaterial.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await mount();
  await click(document.querySelectorAll('[role=tab]')[2] as HTMLElement);
  await files(new File(['bad'], 'wrong.mov'), new File(['mp4'], '视频.mp4'));
  expect(document.body.textContent).toContain('请选择视频支持的文件格式');
  const title = document.querySelector<HTMLInputElement>('[aria-label="视频标题 视频.mp4"]')!;
  const intro = document.querySelector<HTMLTextAreaElement>('[aria-label="视频简介 视频.mp4"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, '演示视频'); title.dispatchEvent(new Event('input', { bubbles: true }));
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(intro, '视频简介'); intro.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(button('上传 1 个文件'));
  expect(api.uploadMaterial).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'video', name: '视频.mp4', title: '演示视频', introduction: '视频简介' }));
  expect(document.querySelector<HTMLButtonElement>('[aria-label="关闭素材库"]')?.disabled).toBe(true);
  await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(closed).not.toHaveBeenCalled();
  await act(async () => finish({ media_id: 'uploaded' }));
  expect(document.querySelector<HTMLButtonElement>('[aria-label="关闭素材库"]')?.disabled).toBe(false);
});

it('deletes only after confirmation and retains per-file failures when deleting a selection', async () => {
  api.deleteMaterial.mockResolvedValueOnce({ deleted: true }).mockRejectedValueOnce(Error('接口权限不足'));
  await mount();
  await click(document.querySelector('[aria-label="选择当前页素材"]')!);
  await click(button('删除已选 (2)'));
  expect(api.deleteMaterial).not.toHaveBeenCalled();
  await click(button('取消'));
  expect(api.deleteMaterial).not.toHaveBeenCalled();
  await click(button('删除已选 (2)'));
  await click(button('确认删除'));
  expect(api.deleteMaterial.mock.calls.map(args => args[0])).toEqual(['one', 'two']);
  expect(document.body.textContent).toContain('已删除 1 个素材');
  expect(document.body.textContent).toContain('two.png：接口权限不足');
});

it('does not request materials before account credentials are configured and can retry list failures', async () => {
  api.getWeChatMPConfig.mockResolvedValueOnce({ app_id: '', secret_configured: false });
  await mount();
  expect(api.listWeChatMPMaterial).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain('保存 AppID 和 AppSecret');
  await act(async () => root.unmount()); root = createRoot(element);
  api.listWeChatMPMaterial.mockRejectedValueOnce(Error('微信连接失败'));
  await mount();
  expect(document.querySelector('.materialScroll [role=alert]')?.textContent).toContain('微信连接失败');
  await click(button('重新加载'));
  expect(document.querySelector('.materialScroll [role=alert]')).toBeNull();
});

it('collapses into a compact setup panel instead of an empty shell when credentials are missing', async () => {
  api.getWeChatMPConfig.mockResolvedValueOnce({ app_id: '', secret_configured: false });
  await mount();
  // 没配置时不给空壳：弹窗收成内容高度，工具栏整块不渲染。
  expect(document.querySelector('.materialDialog')?.hasAttribute('data-compact')).toBe(true);
  expect(document.querySelector('.materialToolbar')).toBeNull();
  expect(document.querySelector('[role=tablist]')).toBeNull();
  expect(document.querySelector('.materialSetup')?.textContent).toContain('保存 AppID 和 AppSecret');
  expect(document.querySelectorAll('.materialSetupSteps li')).toHaveLength(3);
});

it('keeps exactly one upload entry point: the empty state when there is nothing, the toolbar otherwise', async () => {
  api.listWeChatMPMaterial.mockResolvedValue({ items: [], total_count: 0, item_count: 0 });
  await mount();
  expect(document.querySelector('.materialDialog')?.hasAttribute('data-compact')).toBe(false);
  expect(document.querySelector('.materialToolbar')?.textContent).not.toContain('上传图片');
  const upload = [...document.querySelectorAll<HTMLButtonElement>('.materialEmpty button')]
    .find(button => button.textContent?.includes('上传图片'));
  expect(upload?.className).toContain('materialPrimary');

  await act(async () => root.unmount()); root = createRoot(element);
  api.listWeChatMPMaterial.mockResolvedValue({ items: [item('one')], total_count: 1, item_count: 1 });
  await mount();
  expect(document.querySelector('.materialToolbar')?.textContent).toContain('上传图片');
});
