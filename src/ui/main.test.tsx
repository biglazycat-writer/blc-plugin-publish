import { act, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  export: vi.fn(),
  onDidChange: vi.fn(),
  invoke: vi.fn(),
  transfer: vi.fn(),
  saveHandler: vi.fn(),
  setState: vi.fn().mockResolvedValue(undefined),
  openView: vi.fn(),
  getConfig: vi.fn(),
  saveConfig: vi.fn(),
}));
vi.mock('blc-plugin-sdk', () => ({ readDocument: mocks.export }));
vi.mock('./bridge/publishing-api', () => ({
  sdk: {
    context: async () => ({ viewId: 'publish', context: { workspaceId: 'w', workspaceSession: 's', documentId: 'article', editorId: 'e', windowId: 'main' } }),
    appearance: { getColorScheme: () => 'light', onDidChangeColorScheme: () => () => {} },
    documents: { onDidChange: mocks.onDidChange },
    ready: async () => {},
    onSave: mocks.saveHandler,
    setState: mocks.setState,
    views: { open: mocks.openView },
  },
  readArticleRecord: mocks.read,
  invoke: mocks.invoke,
  transfer: mocks.transfer,
  publishingApi: { getWeChatMPConfig: mocks.getConfig, saveWeChatMPConfig: mocks.saveConfig },
}));
vi.mock('./features/writing/modals/WeChatPublishModal', () => ({
  WeChatPublishModal: ({ markdownText, title, onDraftChange, settingsAction, materialsAction }: { markdownText: string; title: string; onDraftChange: (data: object) => void; settingsAction: ReactNode; materialsAction: ReactNode }) =>
    <div><h1>{title}</h1><p>{markdownText}</p><button onClick={() => onDraftChange({ authorName: '默认作者' })}>初始化设置</button>
      <button onClick={() => onDraftChange({ authorName: '新作者' })}>更新作者</button>{materialsAction}{settingsAction}</div>,
}));
vi.mock('./features/materials/WeChatMaterialLibrary', () => ({ WeChatMaterialLibrary: ({ onClose }: { onClose: () => void }) => <div role="dialog" aria-label="微信素材库"><button onClick={onClose}>关闭素材库</button></div> }));

afterEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it('opens the material library from the publishing panel and returns to the same preview', async () => {
  let editorChanged!: (state: { version: string; title: string }) => void;
  mocks.onDidChange.mockImplementation(listener => { editorChanged = listener; return () => {}; });
  mocks.saveHandler.mockReturnValue(() => {});
  mocks.read.mockResolvedValue({});
  mocks.export.mockResolvedValue({ content: '素材库前的原文', hash: 'first' });
  const element = document.createElement('div'); document.body.append(element);
  const { mount } = await import('./App');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  await act(async () => mount(element));
  await act(async () => { editorChanged({ version: '1', title: '原文章' }); await import('./features/writing/modals/WeChatPublishModal'); });
  const preview = element.querySelector('main');
  await act(async () => [...element.querySelectorAll('button')].find(button => button.textContent === '素材库')!.click());
  await act(async () => { await import('./features/materials/WeChatMaterialLibrary'); });
  expect(preview?.hasAttribute('inert')).toBe(true);
  expect(element.querySelector('[aria-label="微信素材库"]')).not.toBeNull();
  await act(async () => [...element.querySelectorAll('button')].find(button => button.textContent === '关闭素材库')!.click());
  expect(element.querySelector('main')).toBe(preview);
  expect(preview?.hasAttribute('inert')).toBe(false);
  expect(preview?.textContent).toContain('素材库前的原文');
});

it('shows only the top loading bar until both the source and article settings are ready', async () => {
  let editorChanged!: (state: { version: string; title: string }) => void;
  let finishSettings!: (value: object) => void;
  mocks.onDidChange.mockImplementation(listener => { editorChanged = listener; return () => {}; });
  mocks.saveHandler.mockReturnValue(() => {});
  mocks.read.mockReturnValueOnce(new Promise(resolve => { finishSettings = resolve; }));
  mocks.export.mockResolvedValueOnce({ content: '已经读取的原文', hash: 'first' });
  const element = document.createElement('div');
  document.body.append(element);
  const { mount } = await import('./App');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  await act(async () => mount(element));
  await act(async () => editorChanged({ version: '1', title: '原文章' }));
  expect(element.querySelector('[role=progressbar]')?.getAttribute('aria-label')).toBe('正在读取原文');
  expect(element.textContent).toBe('');
  await act(async () => {
    finishSettings({});
    await import('./features/writing/modals/WeChatPublishModal');
  });
  expect(element.textContent).toContain('已经读取的原文');
  expect(element.querySelector('[role=progressbar]')).toBeNull();
});

it('stops the top loading bar and shows retry when reading article settings fails', async () => {
  mocks.onDidChange.mockReturnValue(() => {});
  mocks.saveHandler.mockReturnValue(() => {});
  mocks.read.mockRejectedValueOnce(new Error('发布设置读取失败'));
  const element = document.createElement('div');
  document.body.append(element);
  const { mount } = await import('./App');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  await act(async () => mount(element));
  expect(element.querySelector('[role=progressbar]')).toBeNull();
  expect(element.querySelector('[role=alert]')?.textContent).toContain('发布设置读取失败');
  expect(element.querySelector('button')?.textContent).toBe('重新读取');
});

it('refreshes the bound preview on editor changes and persists metadata independently of the source', async () => {
  let editorChanged!: (state: { version: string; title: string }) => void;
  let save!: () => Promise<void>;
  mocks.onDidChange.mockImplementation(listener => { editorChanged = listener; return () => {}; });
  mocks.saveHandler.mockImplementation(handler => { save = handler; return () => {}; });
  mocks.read.mockResolvedValue({});
  mocks.export.mockResolvedValueOnce({ content: '当前原文', hash: 'first' });
  mocks.export.mockResolvedValueOnce({ content: 'AI 修改后的原文', hash: 'second' });
  mocks.invoke.mockResolvedValue({});
  mocks.transfer.mockResolvedValue('metadata');
  const element = document.createElement('div');
  document.body.append(element);
  const { mount } = await import('./App');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  await act(async () => mount(element));
  await act(async () => {
    editorChanged({ version: '1', title: '原文章' });
    await import('./features/writing/modals/WeChatPublishModal');
  });
  expect(element.textContent).toContain('当前原文');
  await act(async () => editorChanged({ version: '2', title: '原文章' }));
  expect(element.textContent).toContain('AI 修改后的原文');
  expect(mocks.export).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ documentId: 'article', editorId: 'e' }), expect.anything());
  expect(mocks.invoke).not.toHaveBeenCalled();
  const [initialize, edit] = element.querySelectorAll('button');
  await act(async () => { initialize.click(); edit.click(); await save(); });
  expect(mocks.transfer).toHaveBeenCalledWith({ authorName: '新作者' });
  expect(mocks.invoke).toHaveBeenCalledWith('article.settings.save', { transferId: 'metadata' });
});

it('opens account settings in the editor view and returns to the mounted preview after saving', async () => {
  let editorChanged!: (state: { version: string; title: string }) => void;
  mocks.onDidChange.mockImplementation(listener => { editorChanged = listener; return () => {}; });
  mocks.saveHandler.mockReturnValue(() => {});
  mocks.read.mockResolvedValue({});
  mocks.export.mockResolvedValueOnce({ content: '账号设置前的原文', hash: 'first' });
  mocks.export.mockResolvedValueOnce({ content: '账号设置期间更新的原文', hash: 'second' });
  mocks.getConfig.mockResolvedValue({ app_id: 'wx-old' });
  mocks.saveConfig.mockRejectedValueOnce(new Error('保存失败')).mockResolvedValueOnce({ app_id: 'wx-new' });
  const element = document.createElement('div');
  document.body.append(element);
  const { mount } = await import('./App');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  await act(async () => mount(element));
  await act(async () => {
    editorChanged({ version: '1', title: '原文章' });
    await import('./features/writing/modals/WeChatPublishModal');
  });
  const button = (label: string) => [...element.querySelectorAll('button')].find(item => item.textContent === label);
  const preview = element.querySelector('main p');
  await act(async () => {
    button('账号设置')!.click();
    await import('./features/settings/WeChatMPPanel');
  });
  const settings = element.querySelector('[aria-label="公众号账号设置"]')!;
  expect(element.querySelector('main')?.hasAttribute('inert')).toBe(true);
  expect(settings.textContent).not.toContain('旧版发布稿');
  expect(mocks.openView).not.toHaveBeenCalled();
  expect(settings.querySelector<HTMLInputElement>('input')?.value).toBe('wx-old');

  await act(async () => editorChanged({ version: '2', title: '原文章' }));
  await act(async () => {
    const input = settings.querySelector<HTMLInputElement>('input')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'wx-new');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(mocks.setState).toHaveBeenLastCalledWith({}, true);
  await act(async () => button('返回预览')!.click());
  expect(settings.textContent).toContain('保存失败');
  expect(element.contains(settings)).toBe(true);
  await act(async () => button('返回预览')!.click());
  expect(mocks.saveConfig).toHaveBeenLastCalledWith(expect.objectContaining({ app_id: 'wx-new' }), false);
  expect(element.contains(settings)).toBe(false);
  expect(element.querySelector('main')?.hasAttribute('inert')).toBe(false);
  expect(element.querySelector('main p')).toBe(preview);
  expect(preview?.textContent).toBe('账号设置期间更新的原文');
  expect(mocks.setState).toHaveBeenLastCalledWith({}, false);
});
