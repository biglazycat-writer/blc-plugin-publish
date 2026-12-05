import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Check, ChevronLeft, ChevronRight, FileImage, FolderOpen, Image as ImageIcon, KeyRound, Loader2, Music2, RefreshCw, Search, Trash2, Upload, Video, X } from 'lucide-react';
import { publishingApi } from '../../bridge/publishing-api';
import type { WeChatMPMaterial } from '../../types/models';
import { MATERIAL_RULES, materialFileError, type MaterialCounts, type MaterialType } from '../../../material-types';
import { readMaterialFile, checkVoiceDuration } from './material-upload';
import './materials.css';

type UploadItem = { id: string; file: File; title: string; introduction: string; state: 'pending' | 'uploading' | 'uploaded' | 'failed' | 'invalid'; error: string };
const TYPES: MaterialType[] = ['image', 'voice', 'video'];
const ICONS = { image: ImageIcon, voice: Music2, video: Video };
const PAGE_SIZE = 20;
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const dateText = (time: number) => Number.isFinite(time) && time > 0 ? new Date(time * 1000).toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '更新时间未知';

export function WeChatMaterialLibrary({ onClose, onPick }: { onClose: () => void; onPick?: (item: WeChatMPMaterial) => void }) {
  const titleID = useId();
  const [type, setType] = useState<MaterialType>('image');
  const [config, setConfig] = useState<{ ready: boolean; name: string }>();
  const [configError, setConfigError] = useState('');
  const [counts, setCounts] = useState<MaterialCounts>();
  const [items, setItems] = useState<WeChatMPMaterial[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState('');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<WeChatMPMaterial>();
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [queue, setQueue] = useState<UploadItem[]>([]);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [operationError, setOperationError] = useState('');
  const [confirmation, setConfirmation] = useState<WeChatMPMaterial[]>([]);
  const [progress, setProgress] = useState('');
  const overlay = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const busyRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const confirmationRef = useRef(confirmation);
  confirmationRef.current = confirmation;
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const siblings = [...document.body.children].filter(element => element !== overlay.current) as HTMLElement[];
    const prior = siblings.map(element => element.inert);
    siblings.forEach(element => { element.inert = true; });
    dialog.current?.querySelector<HTMLButtonElement>('.materialClose')?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation();
        if (busyRef.current) return;
        if (confirmationRef.current.length) setConfirmation([]); else onCloseRef.current();
      }
      if (event.key !== 'Tab') return;
      const scope = confirmationRef.current.length ? dialog.current?.querySelector('.materialConfirm') : dialog.current;
      const controls = [...scope?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled):not([type=hidden]),textarea:not(:disabled),a[href],audio[controls],video[controls]') ?? []].filter(element => !element.hidden && !element.closest('[inert]'));
      const first = controls[0], last = controls.at(-1);
      if (!first) { event.preventDefault(); dialog.current?.focus(); return; }
      if (event.shiftKey && (document.activeElement === first || !scope?.contains(document.activeElement))) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !scope?.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', keydown, true);
    return () => {
      alive.current = false;
      document.removeEventListener('keydown', keydown, true);
      document.body.style.overflow = previousOverflow;
      siblings.forEach((element, index) => { element.inert = prior[index]; });
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);

  useEffect(() => {
    let active = true;
    void publishingApi.getWeChatMPConfig().then(value => {
      if (active) { setConfig({ ready: !!value.app_id && value.secret_configured, name: value.account_name || value.app_id }); setConfigError(''); }
    }).catch(error => { if (active) setConfigError(errorText(error)); });
    return () => { active = false; };
  }, [revision]);

  useEffect(() => {
    if (!config?.ready) return;
    let active = true;
    void publishingApi.getMaterialCounts().then(value => { if (active) setCounts(value); }).catch(() => { if (active) setCounts(undefined); });
    return () => { active = false; };
  }, [config?.ready, revision]);

  useEffect(() => {
    if (!config?.ready) return;
    let active = true;
    setLoading(true); setListError(''); setChecked(new Set());
    void publishingApi.listWeChatMPMaterial(page * PAGE_SIZE, PAGE_SIZE, type).then(result => {
      if (!active) return;
      if (page > 0 && page * PAGE_SIZE >= result.total_count) { setPage(Math.max(0, Math.ceil(result.total_count / PAGE_SIZE) - 1)); return; }
      setItems(result.items); setTotal(result.total_count);
      setCounts(previous => previous ? { ...previous, [type]: result.total_count } : previous);
    }).catch(error => { if (active) setListError(errorText(error)); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [config?.ready, page, revision, type]);

  const refresh = () => { setRevision(value => value + 1); };
  const switchType = (next: MaterialType) => {
    if (busyRef.current || next === type) return;
    setType(next); setPage(0); setItems([]); setTotal(0); setSelected(undefined); setChecked(new Set());
    setQueue([]); setUploadOpen(false); setQuery(''); setNotice(''); setOperationError('');
  };
  const chooseFiles = (files: File[]) => {
    if (busyRef.current) return;
    setUploadOpen(true); setNotice(''); setOperationError('');
    setQueue(previous => [...previous, ...files.map(file => {
      const error = materialFileError(type, file.name, file.size);
      return { id: crypto.randomUUID(), file, title: [...file.name.replace(/\.[^.]+$/, '')].slice(0, 64).join(''), introduction: '', state: error ? 'invalid' as const : 'pending' as const, error };
    })]);
  };
  const updateUpload = (id: string, value: Partial<UploadItem>) => setQueue(previous => previous.map(item => item.id === id ? { ...item, ...value } : item));

  const upload = async () => {
    const pending = queue.filter(item => item.state === 'pending' || item.state === 'failed');
    if (busyRef.current || !pending.length) return;
    busyRef.current = true; setBusy(true); setNotice(''); setOperationError('');
    let succeeded = 0;
    try {
      for (const [index, item] of pending.entries()) {
        if (!alive.current) break;
        setProgress(`上传 ${index + 1} / ${pending.length}`);
        updateUpload(item.id, { state: 'uploading', error: '' });
        try {
          if (type === 'voice') await checkVoiceDuration(item.file);
          const data_url = await readMaterialFile(item.file);
          await publishingApi.uploadMaterial({ type, name: item.file.name, data_url, title: item.title, introduction: item.introduction });
          succeeded++;
          if (alive.current) updateUpload(item.id, { state: 'uploaded', error: '' });
        } catch (error) { if (alive.current) updateUpload(item.id, { state: 'failed', error: errorText(error) }); }
      }
      if (alive.current) {
        setNotice(`上传完成：${succeeded} 个成功${pending.length > succeeded ? `，${pending.length - succeeded} 个失败，可重试` : ''}`);
        if (succeeded) { setPage(0); refresh(); }
      }
    } finally { busyRef.current = false; if (alive.current) { setBusy(false); setProgress(''); } }
  };

  const remove = async () => {
    if (busyRef.current || !confirmation.length) return;
    busyRef.current = true; setBusy(true); setOperationError(''); setNotice('');
    const failures: string[] = []; const deleted = new Set<string>();
    try {
      for (const [index, item] of confirmation.entries()) {
        setProgress(`删除 ${index + 1} / ${confirmation.length}`);
        try { await publishingApi.deleteMaterial(item.media_id); deleted.add(item.media_id); }
        catch (error) { failures.push(`${item.name || '未命名素材'}：${errorText(error)}`); }
      }
      if (alive.current) {
        setConfirmation([]); setNotice(`已删除 ${deleted.size} 个素材`); setOperationError(failures.join('\n'));
        if (selected && deleted.has(selected.media_id)) setSelected(undefined);
        setItems(previous => previous.filter(item => !deleted.has(item.media_id)));
        refresh();
      }
    } finally { busyRef.current = false; if (alive.current) { setBusy(false); setProgress(''); } }
  };

  const rule = MATERIAL_RULES[type], Icon = ICONS[type];
  // 选择模式（传了 onPick）：只列图片，点开一张后可以「插入到正文」，删除相关的入口全部收起。
  const picking = !!onPick;
  const tabs: MaterialType[] = picking ? ['image'] : TYPES;
  const visible = items.filter(item => !query.trim() || (item.name || '').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const checkedItems = items.filter(item => checked.has(item.media_id));
  const allChecked = visible.length > 0 && visible.every(item => checked.has(item.media_id));
  const pendingCount = queue.filter(item => item.state === 'pending' || item.state === 'failed').length;
  const disabled = busy || !config?.ready;
  const close = () => { if (!busyRef.current) onClose(); };
  // 账号没连通时整块换成引导页，弹窗跟着收成内容高度，不再留一个 820px 的空壳。
  const needsSetup = !!configError || !!(config && !config.ready);

  return createPortal(<div className="materialOverlay" ref={overlay} onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="materialDialog" role="dialog" aria-modal="true" aria-labelledby={titleID} tabIndex={-1} ref={dialog} data-compact={needsSetup || undefined}>
      <div className="materialShell" inert={confirmation.length > 0}>
        <header className="materialHeader">
          <span className="materialMark"><FolderOpen size={24} /></span>
          <div><h2 id={titleID}>{picking ? '选择要插入的素材' : '微信素材库'}</h2><p>{config?.name || '公众号永久素材'} · {picking ? '选一张图片插入公众号正文' : '浏览和管理账号素材'}</p></div>
          <button type="button" className="materialClose" aria-label="关闭素材库" disabled={busy} onClick={close}><X size={20} /></button>
        </header>
        {/* 账号没连通时不再摆一个空壳：工具栏和列表都没有意义，直接给引导页。 */}
        {needsSetup ? <div className="materialSetup">
          <span className={`materialSetupIcon${configError ? ' materialSetupIconDanger' : ''}`}>
            {configError ? <AlertTriangle size={26} /> : <KeyRound size={26} />}
          </span>
          <h3>{configError ? '读不到公众号账号' : '先连接公众号账号'}</h3>
          <p>{configError || '素材库读取的是公众号后台的永久素材，需要先在「账号设置」里保存 AppID 和 AppSecret。'}</p>
          {!configError && <ol className="materialSetupSteps">
            <li>打开「账号设置」，填入 AppID 与 AppSecret 并保存。</li>
            <li>确认微信开发者平台已把本机出口 IP 加入白名单。</li>
            <li>回到这里点「重新读取账号」。</li>
          </ol>}
          <button type="button" className="materialButton" onClick={refresh}><RefreshCw size={15} />重新读取账号</button>
        </div> : <>
        <div className="materialToolbar">
          <div className="materialTabs" role="tablist" aria-label="素材类型">
            {tabs.map(value => { const TabIcon = ICONS[value]; return <button key={value} type="button" role="tab" aria-selected={type === value}
              disabled={busy} onClick={() => switchType(value)}><TabIcon size={16} />{MATERIAL_RULES[value].label}
              {/* 数量没读到时先不占位，避免出现一个只有「—」的空胶囊 */}
              {counts && <span>{counts[value]}</span>}</button>; })}
          </div>
          <div className="materialToolbarActions">
            <button type="button" className="materialButton" disabled={disabled || loading} onClick={refresh}><RefreshCw size={15} className={loading ? 'materialSpin' : ''} />刷新</button>
            {/* 空列表时上传入口交给空态里的那个按钮，避免两个绿色按钮抢焦点 */}
            {items.length > 0 && <button type="button" className="materialButton materialPrimary" disabled={disabled} onClick={() => { setUploadOpen(true); if (!queue.some(item => item.state === 'pending' || item.state === 'failed' || item.state === 'invalid')) input.current?.click(); }}><Upload size={15} />上传{rule.label}</button>}
            <input ref={input} type="file" accept={rule.accept} multiple hidden aria-label={`选择${rule.label}素材文件`} disabled={disabled}
              onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ''; if (files.length) chooseFiles(files); }} />
          </div>
        </div>
        {notice && <p className="materialBanner materialBanner-success" role="status"><Check size={15} /><span>{notice}</span></p>}
        {operationError && <p className="materialBanner materialBanner-danger" role="alert"><AlertTriangle size={15} /><span>{operationError}</span></p>}
        <div className="materialBody">
          <section className="materialBrowser" role="tabpanel" aria-label={`${rule.label}素材`}>
            <div className="materialBrowserTools">
              <label className="materialSearch"><Search size={15} /><input type="search" aria-label="搜索当前页素材" placeholder="搜索当前页素材名称" value={query} onChange={event => setQuery(event.target.value)} /></label>
              <span className="materialCount">共 {total} 个{rule.label}</span>
            </div>
            {!picking && items.length > 0 && <div className="materialSelection">
              <label><input type="checkbox" aria-label="选择当前页素材" checked={allChecked} disabled={disabled || loading || !visible.length}
                onChange={() => setChecked(previous => { const next = new Set(previous); for (const item of visible) allChecked ? next.delete(item.media_id) : next.add(item.media_id); return next; })} />选择当前页</label>
              {checked.size > 0 && <button type="button" className="materialButton materialDanger" disabled={disabled || loading} onClick={() => setConfirmation(checkedItems)}><Trash2 size={14} />删除已选 ({checked.size})</button>}
            </div>}
            <div className="materialScroll" aria-busy={loading}>
              {loading ? <div className="materialEmpty" role="status"><Loader2 size={30} className="materialSpin" /><p>正在读取{rule.label}素材…</p></div>
                : listError ? <div className="materialEmpty materialError" role="alert"><p>{listError}</p><button type="button" className="materialButton" onClick={refresh}>重新加载</button></div>
                : !visible.length ? <div className="materialEmpty"><Icon size={42} strokeWidth={1.4} /><h3>{query ? '当前页没有匹配的素材' : `还没有${rule.label}素材`}</h3>
                    <p>{query ? '换个名称搜索，或切换到其他页。' : rule.hint}</p>{!query && <button type="button" className="materialButton materialPrimary" disabled={disabled} onClick={() => input.current?.click()}><Upload size={15} />上传{rule.label}</button>}</div>
                : <div className="materialGrid">{visible.map(item => <article className="materialCard" key={item.media_id} data-selected={selected?.media_id === item.media_id}>
                  {!picking && <label className="materialCheck"><input type="checkbox" aria-label={`选择 ${item.name || '未命名素材'}`} checked={checked.has(item.media_id)} disabled={disabled}
                    onChange={() => setChecked(previous => { const next = new Set(previous); next.has(item.media_id) ? next.delete(item.media_id) : next.add(item.media_id); return next; })} /></label>}
                  <button type="button" className="materialCardPreview" disabled={busy} aria-label={`预览 ${item.name || '未命名素材'}`} onClick={() => { setSelected(item); setUploadOpen(false); }}>
                    <div className={`materialArtwork materialArtwork-${type}`}>{type === 'image' && item.url ? <img src={item.url} alt="" loading="lazy" referrerPolicy="no-referrer"
                      onError={event => { event.currentTarget.hidden = true; }} /> : null}<Icon size={34} strokeWidth={1.5} /></div>
                    <strong title={item.name}>{item.name || '未命名素材'}</strong>
                  </button>
                  <div className="materialCardMeta"><time>{dateText(item.update_time)}</time>{!picking && <button type="button" aria-label={`删除 ${item.name || '未命名素材'}`} disabled={disabled} onClick={() => setConfirmation([item])}><Trash2 size={14} /></button>}</div>
                </article>)}</div>}
            </div>
            <footer className="materialPagination"><span>{total ? `${page * PAGE_SIZE + 1}–${Math.min((page + 1) * PAGE_SIZE, total)} / ${total}` : '0 个素材'}</span>
              <div><button type="button" className="materialButton" aria-label="上一页素材" disabled={disabled || loading || page === 0} onClick={() => setPage(value => value - 1)}><ChevronLeft size={16} /></button>
                <span>{page + 1} / {Math.max(1, Math.ceil(total / PAGE_SIZE))}</span><button type="button" className="materialButton" aria-label="下一页素材" disabled={disabled || loading || (page + 1) * PAGE_SIZE >= total} onClick={() => setPage(value => value + 1)}><ChevronRight size={16} /></button></div>
            </footer>
          </section>
          <aside className="materialDetails" aria-label={uploadOpen ? '上传素材' : '素材详情'}>
            {uploadOpen ? <>
              <div className="materialDetailsHead"><h3>上传{rule.label}</h3><button type="button" className="materialClose" aria-label="返回素材详情" disabled={busy} onClick={() => setUploadOpen(false)}><X size={17} /></button></div>
              <p className="materialHint">{rule.hint}</p>
              <div className="materialUploadQueue">{queue.map(item => <div className="materialUploadItem" key={item.id} data-state={item.state}>
                <div className="materialUploadName"><Icon size={16} /><strong title={item.file.name}>{item.file.name}</strong><button type="button" className="materialClose" aria-label={`移除待上传文件 ${item.file.name}`} disabled={busy} onClick={() => setQueue(previous => previous.filter(value => value.id !== item.id))}><X size={14} /></button></div>
                <small>{(item.file.size / (1 << 20)).toFixed(2)} MiB · {item.state === 'uploaded' ? '已上传' : item.state === 'uploading' ? '正在上传…' : item.state === 'pending' ? '待上传' : '上传失败'}</small>
                {type === 'video' && <><label>视频标题<input aria-label={`视频标题 ${item.file.name}`} value={item.title} maxLength={64} disabled={busy || item.state === 'uploaded'} onChange={event => updateUpload(item.id, { title: event.target.value })} /></label>
                  <label>视频简介<textarea aria-label={`视频简介 ${item.file.name}`} value={item.introduction} maxLength={1000} rows={3} disabled={busy || item.state === 'uploaded'} placeholder="可选" onChange={event => updateUpload(item.id, { introduction: event.target.value })} /></label></>}
                {item.error && <p className="materialUploadError" role="alert">{item.error}</p>}
              </div>)}</div>
              <div className="materialUploadActions"><button type="button" className="materialButton" disabled={disabled} onClick={() => input.current?.click()}><Upload size={14} />继续添加</button>
                <button type="button" className="materialButton materialPrimary" disabled={disabled || !pendingCount || type === 'video' && queue.some(item => (item.state === 'pending' || item.state === 'failed') && !item.title.trim())} onClick={() => void upload()}>
                  {busy ? <Loader2 size={15} className="materialSpin" /> : <Upload size={15} />}{busy ? progress : `上传 ${pendingCount} 个文件`}</button></div>
            </> : selected ? <MaterialPreview key={`${type}:${selected.media_id}`} type={type} item={selected} disabled={disabled} onDelete={() => setConfirmation([selected])} onPick={picking ? () => onPick(selected) : undefined} />
              : <div className="materialEmpty materialDetailsEmpty"><FileImage size={38} strokeWidth={1.4} /><h3>素材详情</h3><p>点击素材查看大图、试听语音或播放视频。</p></div>}
          </aside>
        </div>
        </>}
        <footer className="materialFooter"><span>{busy ? progress : picking ? '点开一张素材后插入正文；文稿不会改动' : rule.hint}</span><span>公众号永久素材</span></footer>
      </div>
      {confirmation.length > 0 && <div className="materialConfirmOverlay"><section className="materialConfirm" role="alertdialog" aria-modal="true" aria-labelledby={`${titleID}-delete`}>
        <span className="materialConfirmIcon"><Trash2 size={24} /></span><h3 id={`${titleID}-delete`}>删除{confirmation.length}个素材？</h3>
        <p>{confirmation.length === 1 ? `“${confirmation[0].name || '未命名素材'}”` : `选中的 ${confirmation.length} 个素材`}将从微信素材库删除。删除后无法在这里恢复。</p>
        <div><button type="button" className="materialButton" autoFocus disabled={busy} onClick={() => setConfirmation([])}>取消</button>
          <button type="button" className="materialButton materialDestructive" disabled={busy} onClick={() => void remove()}>{busy ? <Loader2 size={15} className="materialSpin" /> : <Trash2 size={15} />}{busy ? progress : '确认删除'}</button></div>
      </section></div>}
    </div>
  </div>, document.body);
}

function MaterialPreview({ type, item, disabled, onDelete, onPick }: { type: MaterialType; item: WeChatMPMaterial; disabled: boolean; onDelete: () => void; onPick?: () => void }) {
  const [preview, setPreview] = useState<{ src: string; title?: string; introduction?: string }>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const Icon = ICONS[type];
  useEffect(() => {
    let active = true, objectURL = '';
    setPreview(undefined); setError(''); setLoading(true);
    void publishingApi.readMaterial(type, item.media_id).then(result => {
      if (!active) return;
      const src = result.blob ? (objectURL = URL.createObjectURL(result.blob)) : result.url;
      if (!src) throw Error('素材预览为空');
      setPreview({ src, title: result.title, introduction: result.introduction });
    }).catch(error => { if (active) setError(errorText(error)); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; if (objectURL) URL.revokeObjectURL(objectURL); };
  }, [type, item.media_id, revision]);
  const playbackError = useCallback(() => setError('播放器无法打开此格式，可下载素材查看。'), []);
  return <>
    <div className="materialDetailsHead"><h3><Icon size={16} />{MATERIAL_RULES[type].label}预览</h3></div>
    <div className="materialPreviewContent">
      <div className={`materialFullPreview materialFullPreview-${type}`}>
        {loading ? <Loader2 size={28} className="materialSpin" aria-label="正在读取素材原文件" /> : preview ? type === 'image' ? <img src={preview.src} alt={item.name} onError={playbackError} />
          : type === 'voice' ? <><Music2 size={44} strokeWidth={1.3} /><audio src={preview.src} controls preload="metadata" onError={playbackError} /></>
          : <video src={preview.src} controls playsInline preload="metadata" onError={playbackError} /> : <Icon size={36} />}
      </div>
      {error && <p className="materialUploadError" role="alert">{error}<button type="button" className="materialButton" disabled={disabled || loading} onClick={() => setRevision(value => value + 1)}>重新读取</button></p>}
      <h4>{preview?.title || item.name || '未命名素材'}</h4>
      <p className="materialHint">{dateText(item.update_time)}</p>
      {preview?.introduction && <p className="materialIntroduction">{preview.introduction}</p>}
      <dl className="materialMetadata"><dt>素材 ID</dt><dd>{item.media_id}</dd><dt>素材类型</dt><dd>{MATERIAL_RULES[type].label}</dd></dl>
    </div>
    <div className="materialUploadActions">{onPick && <button type="button" className="materialButton materialPrimary" disabled={disabled} onClick={onPick}><Check size={15} />插入到正文</button>}
      {preview && <a className="materialButton" href={preview.src} download={item.name || `material.${type === 'video' ? 'mp4' : type === 'voice' ? 'mp3' : 'png'}`} target={type === 'video' ? '_blank' : undefined} rel="noreferrer">下载素材</a>}
      {!onPick && <button type="button" className="materialButton materialDanger" disabled={disabled} onClick={onDelete}><Trash2 size={15} />删除素材</button>}</div>
  </>;
}
