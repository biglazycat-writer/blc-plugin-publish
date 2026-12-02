import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  export: vi.fn(),
  onDidChange: vi.fn(),
  invoke: vi.fn(),
  transfer: vi.fn(),
  saveHandler: vi.fn(),
  setState: vi.fn().mockResolvedValue(undefined),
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
  },
  readArticleRecord: mocks.read,
  invoke: mocks.invoke,
  transfer: mocks.transfer,
}));
vi.mock('./features/writing/modals/WeChatPublishModal', () => ({
  WeChatPublishModal: ({ markdownText, title, onDraftChange }: { markdownText: string; title: string; onDraftChange: (data: object) => void }) =>
    <div><h1>{title}</h1><p>{markdownText}</p><button onClick={() => onDraftChange({ authorName: '默认作者' })}>初始化设置</button>
      <button onClick={() => onDraftChange({ authorName: '新作者' })}>更新作者</button></div>,
}));

afterEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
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
  await act(async () => editorChanged({ version: '1', title: '原文章' }));
  await vi.waitFor(() => expect(element.textContent).toContain('当前原文'));
  await act(async () => editorChanged({ version: '2', title: '原文章' }));
  expect(element.textContent).toContain('AI 修改后的原文');
  expect(mocks.export).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ documentId: 'article', editorId: 'e' }), expect.anything());
  expect(mocks.invoke).not.toHaveBeenCalled();
  const [initialize, edit] = element.querySelectorAll('button');
  await act(async () => { initialize.click(); edit.click(); await save(); });
  expect(mocks.transfer).toHaveBeenCalledWith({ authorName: '新作者' });
  expect(mocks.invoke).toHaveBeenCalledWith('article.settings.save', { transferId: 'metadata' });
  vi.unstubAllGlobals();
});
