import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { readDocument, type DocumentTarget } from 'blc-plugin-sdk';
import { ArrowLeft, FolderOpen, Settings2 } from 'lucide-react';
import writing from './i18n/zh-CN/writing.json';
import settings from './i18n/zh-CN/settings.json';
import common from './i18n/zh-CN/common.json';
import type { PublishDraft } from './features/writing/modals/WeChatPublishModal';
import type { WeChatMPPanelHandle } from './features/settings/WeChatMPPanel';
import { sdk, invoke, transfer, readArticleRecord } from './bridge/publishing-api';
import { LoadingBar } from './LoadingBar';

const WeChatPublishModal = lazy(() => import('./features/writing/modals/WeChatPublishModal').then(module => ({ default: module.WeChatPublishModal })));
const WeChatMPPanel = lazy(() => import('./features/settings/WeChatMPPanel').then(module => ({ default: module.WeChatMPPanel })));
const WeChatMaterialLibrary = lazy(() => import('./features/materials/WeChatMaterialLibrary').then(module => ({ default: module.WeChatMaterialLibrary })));
await i18next.use(initReactI18next).init({
  lng: 'zh-CN', fallbackLng: 'zh-CN',
  resources: { 'zh-CN': { writing, settings, common } },
  defaultNS: 'writing', interpolation: { escapeValue: false },
});

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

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
  </div>;
}

function PublicationPanel({ target }: { target: DocumentTarget }) {
  const [source, setSource] = useState<{ content: string; hash: string; title: string }>();
  const [draft, setDraft] = useState<PublishDraft>();
  const [updating, setUpdating] = useState(true);
  const [error, setError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState(0);
  const [accountOpen, setAccountOpen] = useState(false);
  const [materialsOpen, setMaterialsOpen] = useState(false);
  const [accountError, setAccountError] = useState('');
  const [returning, setReturning] = useState(false);
  const account = useRef<WeChatMPPanelHandle>(null);
  const accountDirty = useRef(false);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const sourceRequest = useRef(0);
  const latest = useRef<PublishDraft>(undefined);
  const lastSaved = useRef<PublishDraft>(undefined);
  const pendingSave = useRef<ReturnType<typeof setTimeout>>(undefined);
  const saveQueue = useRef(Promise.resolve());

  useEffect(() => {
    let active = true;
    void readArticleRecord<PublishDraft>().then(value => {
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

  const reportDirty = useCallback(() => sdk.setState({}, accountDirty.current || latest.current !== lastSaved.current), []);
  const accountChanged = useCallback((dirty: boolean) => {
    if (accountDirty.current === dirty) return;
    accountDirty.current = dirty;
    void reportDirty().catch(error => setAccountError(errorText(error)));
  }, [reportDirty]);

  const saveAccount = useCallback(async () => {
    await account.current?.save();
    accountDirty.current = false;
  }, []);

  const persist = useCallback(() => {
    clearTimeout(pendingSave.current);
    const task = saveQueue.current.catch(() => {}).then(async () => {
      setSaveError('');
      while (latest.current && latest.current !== lastSaved.current) {
        const value = latest.current;
        await invoke('article.settings.save', { transferId: await transfer(value) });
        lastSaved.current = value;
      }
      await reportDirty();
    });
    saveQueue.current = task;
    void task.catch(error => setSaveError(errorText(error)));
    return task;
  }, [reportDirty]);
  useEffect(() => sdk.onSave(async () => {
    await saveAccount();
    await persist();
  }), [persist, saveAccount]);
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
    void reportDirty().catch(error => setSaveError(errorText(error)));
    clearTimeout(pendingSave.current);
    pendingSave.current = setTimeout(() => { void persist(); }, 500);
  }, [persist, reportDirty]);

  const returnToPreview = async () => {
    setReturning(true);
    setAccountError('');
    try {
      await saveAccount();
      setAccountOpen(false);
      void reportDirty().catch(error => setSaveError(errorText(error)));
    } catch {
      // The settings form displays the save error.
    } finally {
      setReturning(false);
    }
  };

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

  useEffect(() => {
    if (!accountOpen && settingsButton.current && document.activeElement === document.body) settingsButton.current.focus();
  }, [accountOpen]);

  return <>
    <main className="publisher publisherInEditor" inert={accountOpen || materialsOpen} data-account-open={accountOpen}>
      {error && <p className="settingsErr" role="alert">{error} <button type="button" onClick={() => setRetry(value => value + 1)}>重新读取</button></p>}
      {saveError && <p className="settingsErr" role="alert">{saveError} <button type="button" onClick={() => void persist()}>重试保存设置</button></p>}
      {notice && <p className="publisherNotice" role="status">{notice}</p>}
      {source && draft
        ? <WeChatPublishModal open markdownText={source.content} title={source.title} draft={draft} onDraftChange={changed}
            updating={updating || !!error} checkCurrent={checkCurrent} accountSettingsOpen={accountOpen}
            materialsAction={<button type="button" className="publisherUtility" onClick={() => setMaterialsOpen(true)}><FolderOpen size={14} />素材库</button>}
            settingsAction={<button type="button" className="publisherUtility" ref={settingsButton} onClick={() => {
              setAccountError('');
              setAccountOpen(true);
            }}>
              <Settings2 size={14} />账号设置
            </button>} />
        : <LoadingBar active={!error} label="正在读取原文" />}
    </main>
    {materialsOpen && <Suspense fallback={<LoadingBar label="正在打开素材库" />}><WeChatMaterialLibrary onClose={() => setMaterialsOpen(false)} /></Suspense>}
    {accountOpen && <section className="publisherAccountView" aria-label="公众号账号设置">
      <div className="publisherAccountHeader">
        <button type="button" className="publisherUtility" autoFocus disabled={returning} onClick={() => void returnToPreview()}>
          <ArrowLeft size={16} />返回预览
        </button>
        <h1>公众号账号设置</h1>
      </div>
      <div className="accountSettings">
        {accountError && <p className="settingsErr" role="alert">{accountError}</p>}
        <Suspense fallback={<LoadingBar label="正在加载账号设置" />}>
          <WeChatMPPanel ref={account} onDirtyChange={accountChanged} />
        </Suspense>
      </div>
    </section>}
  </>;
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
  return <Suspense fallback={<LoadingBar label="正在加载公众号插件" />}>
    {view.viewId === 'settings' ? <AccountSettings /> : target ? <PublicationPanel target={target} /> : <p role="alert">请在文章编辑器中打开公众号预览</p>}
  </Suspense>;
}

export function mount(element: HTMLElement) { createRoot(element).render(<App />); }
