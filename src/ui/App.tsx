import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { readDocument, type DocumentTarget } from 'blc-plugin-sdk';
import { Settings2 } from 'lucide-react';
import writing from './i18n/zh-CN/writing.json';
import settings from './i18n/zh-CN/settings.json';
import common from './i18n/zh-CN/common.json';
import type { PublishDraft } from './features/writing/modals/WeChatPublishModal';
import type { WeChatMPPanelHandle } from './features/settings/WeChatMPPanel';
import { sdk, invoke, transfer, readArticleRecord } from './bridge/publishing-api';

const WeChatPublishModal = lazy(() => import('./features/writing/modals/WeChatPublishModal').then(module => ({ default: module.WeChatPublishModal })));
const WeChatMPPanel = lazy(() => import('./features/settings/WeChatMPPanel').then(module => ({ default: module.WeChatMPPanel })));
await i18next.use(initReactI18next).init({
  lng: 'zh-CN', fallbackLng: 'zh-CN',
  resources: { 'zh-CN': { writing, settings, common } },
  defaultNS: 'writing', interpolation: { escapeValue: false },
});

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

function OldDrafts() {
  const [drafts, setDrafts] = useState<{ key: string; modified: string }[] | null>(null);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState('');
  const list = async () => {
    setBusy('list'); setError('');
    try { setDrafts(await invoke('legacy.list')); }
    catch (error) { setError(errorText(error)); }
    finally { setBusy(undefined); }
  };
  const download = async (key: string) => {
    setBusy(key); setError('');
    try {
      const draft = await readArticleRecord<{ articleText?: string; publishTitle?: string }>('legacy.read', key);
      if (typeof draft.articleText !== 'string') throw new Error('这个旧版发布稿没有可导出的正文');
      const url = URL.createObjectURL(new Blob([draft.articleText], { type: 'text/markdown;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = (draft.publishTitle?.replace(/[<>:"/\\|?*]/g, '_').trim().slice(0, 100) || '公众号发布稿') + '.md';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { setError(errorText(error)); }
    finally { setBusy(undefined); }
  };
  return <section className="publisherOldDrafts">
    <h2>旧版发布稿</h2>
    <button type="button" onClick={() => void list()} disabled={!!busy}>查看可导出的发布稿</button>
    {error && <p role="alert">{error}</p>}
    {drafts && (drafts.length ? <ul>{drafts.map(draft => <li key={draft.key}>
      <time dateTime={draft.modified}>{new Date(draft.modified).toLocaleString('zh-CN')}</time>
      <button type="button" disabled={!!busy} onClick={() => void download(draft.key)}>导出 Markdown</button>
    </li>)}</ul> : <p>没有旧版发布稿</p>)}
  </section>;
}

function AccountSettings() {
  const account = useRef<WeChatMPPanelHandle>(null);
  const [error, setError] = useState('');
  const dirtyChanged = useCallback((dirty: boolean) => {
    void sdk.setState({}, dirty).catch(error => setError(errorText(error)));
  }, []);
  useEffect(() => sdk.onSave(async () => {
    await account.current?.save();
    await sdk.setState({}, false);
  }), []);
  return <div className="accountSettings">
    {error && <p role="alert">{error}</p>}
    <WeChatMPPanel ref={account} onDirtyChange={dirtyChanged} />
    <OldDrafts />
  </div>;
}

function PublicationPanel({ target }: { target: DocumentTarget }) {
  const [source, setSource] = useState<{ content: string; hash: string; title: string }>();
  const [draft, setDraft] = useState<PublishDraft>();
  const [updating, setUpdating] = useState(true);
  const [error, setError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [notice, setNotice] = useState('');
  const [actions, setActions] = useState<HTMLDivElement | null>(null);
  const [retry, setRetry] = useState(0);
  const sourceRequest = useRef(0);
  const latest = useRef<PublishDraft>(undefined);
  const lastSaved = useRef<PublishDraft>(undefined);
  const pendingSave = useRef<ReturnType<typeof setTimeout>>(undefined);
  const saveQueue = useRef(Promise.resolve());

  useEffect(() => {
    let active = true;
    void readArticleRecord<PublishDraft>('article.settings.read').then(value => {
      if (active) setDraft(value);
    }).catch(error => { if (active) setError(errorText(error)); });
    return () => { active = false; };
  }, [retry]);

  useEffect(() => {
    const controller = new AbortController();
    let latestDocument: { title: string } | null = null;
    let fetching = false;
    const refresh = async () => {
      if (fetching) return;
      fetching = true;
      try {
        while (latestDocument && !controller.signal.aborted) {
          const document = latestDocument;
          const request = sourceRequest.current;
          try {
            const value = await readDocument(sdk.documents, target, { signal: controller.signal });
            if (request !== sourceRequest.current) continue;
            setSource({ content: value.content, hash: value.hash, title: document.title });
          } catch (error) {
            if (request !== sourceRequest.current) continue;
            setError(errorText(error));
          }
          setUpdating(false);
          break;
        }
      } finally {
        fetching = false;
      }
    };
    const unsubscribe = sdk.documents.onDidChange(document => {
      latestDocument = document;
      sourceRequest.current++;
      setUpdating(!!document);
      setError(document ? '' : '原文编辑器已关闭');
      if (document) void refresh();
    });
    return () => { sourceRequest.current++; controller.abort(); unsubscribe(); };
  }, [target, retry]);

  const persist = useCallback(() => {
    clearTimeout(pendingSave.current);
    const task = saveQueue.current.catch(() => {}).then(async () => {
      setSaveError('');
      while (latest.current && latest.current !== lastSaved.current) {
        const value = latest.current;
        await invoke('article.settings.save', { transferId: await transfer(value) });
        lastSaved.current = value;
      }
      await sdk.setState({}, false);
    });
    saveQueue.current = task;
    void task.catch(error => setSaveError(errorText(error)));
    return task;
  }, []);
  useEffect(() => sdk.onSave(persist), [persist]);
  useEffect(() => () => clearTimeout(pendingSave.current), []);

  const changed = useCallback((value: PublishDraft) => {
    const previous = latest.current;
    latest.current = value;
    if (!previous) {
      lastSaved.current = value;
      return;
    }
    if (JSON.stringify(value) === JSON.stringify(previous)) {
      latest.current = previous;
      return;
    }
    void sdk.setState({}, true).catch(error => setSaveError(errorText(error)));
    clearTimeout(pendingSave.current);
    pendingSave.current = setTimeout(() => { void persist(); }, 500);
  }, [persist]);

  const checkCurrent = async () => {
    setNotice('');
    const request = sourceRequest.current;
    const snapshot = await readDocument(sdk.documents, target);
    if (!source || request !== sourceRequest.current) return false;
    if (snapshot.hash === source.hash) return true;
    setSource({ content: snapshot.content, hash: snapshot.hash, title: source.title });
    setNotice('原文刚刚更新，请查看新预览后继续。');
    return false;
  };

  return <main className="publisher publisherInEditor">
    <div className="publisherHeaderAction" ref={setActions} />
    {error && <p className="settingsErr" role="alert">{error} <button type="button" onClick={() => setRetry(value => value + 1)}>重新读取</button></p>}
    {saveError && <p className="settingsErr" role="alert">{saveError} <button type="button" onClick={() => void persist()}>重试保存设置</button></p>}
    {notice && <p className="publisherNotice" role="status">{notice}</p>}
    {source && draft
      ? <WeChatPublishModal open markdownText={source.content} title={source.title} draft={draft} onDraftChange={changed}
          updating={updating || !!error} checkCurrent={checkCurrent} publishActionTarget={actions}
          settingsAction={<button type="button" className="publisherUtility" onClick={() => {
            void sdk.views.open('settings').catch(error => setSaveError(errorText(error)));
          }}><Settings2 size={14} />账号设置</button>} />
      : !error && <p className="publisherLoading" role="status">正在读取原文…</p>}
  </main>;
}

const view = await sdk.context();
const { workspaceId, workspaceSession, documentId, editorId, windowId } = view.context;
const target = workspaceId && workspaceSession && documentId && editorId
  ? { workspaceId, workspaceSession, documentId, editorId, windowId }
  : undefined;

function App() {
  useEffect(() => {
    const apply = (mode: 'light' | 'dark') => { document.documentElement.dataset.colorScheme = mode; document.documentElement.style.colorScheme = mode; };
    apply(sdk.appearance.getColorScheme());
    const unsubscribe = sdk.appearance.onDidChangeColorScheme(apply);
    void sdk.ready().catch(() => {});
    return unsubscribe;
  }, []);
  return <Suspense fallback={<p role="status">正在加载公众号插件…</p>}>
    {view.viewId === 'settings' ? <AccountSettings /> : target ? <PublicationPanel target={target} /> : <p role="alert">请在文章编辑器中打开公众号预览</p>}
  </Suspense>;
}

export function mount(element: HTMLElement) { createRoot(element).render(<App />); }
