import { forwardRef, lazy, Suspense, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Check, FolderOpen, Globe, Plus, Save, TestTube2, Network, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { publishingApi, sdk } from '../../bridge/publishing-api'
import type { WeChatMPConfig, WeChatMPEgressIP } from '../../types/models'
import { LoadingBar } from '../../LoadingBar'
const WeChatMaterialLibrary = lazy(() => import('../materials/WeChatMaterialLibrary').then(module => ({ default: module.WeChatMaterialLibrary })))

// 公众号开发接口管理已于 2025-12 迁移到「微信开发者平台」。开发者先到控制台
// 首页（business+dev 标签）点击「公众号」进入项目，再切到「开发」标签查看
// 基本设置里的 AppID/AppSecret 与 IP 白名单。之前的 mp.weixin.qq.com 入口已停用。
const WECHAT_DEVELOPER_CONSOLE = 'https://developers.weixin.qq.com/console/index?tab1=business&tab2=dev'

export type WeChatMPPanelHandle = { save(): Promise<void> }

export const WeChatMPPanel = forwardRef<WeChatMPPanelHandle, { onDirtyChange?: (dirty: boolean) => void }>(function WeChatMPPanel({ onDirtyChange }, ref) {
  const { t, i18n } = useTranslation(['settings', 'common'])
  const [config, setConfig] = useState<WeChatMPConfig | null>(null)
  const [appID, setAppID] = useState('')
  const [appSecret, setAppSecret] = useState('')
  const [proxy,setProxy] = useState('')
  const [accountName, setAccountName] = useState('')
  const [authors, setAuthors] = useState<string[]>([])
  const [defaultAuthor, setDefaultAuthor] = useState('')
  const [authorDraft, setAuthorDraft] = useState('')
  const [loading, setLoading] = useState(true)
  const [materialsOpen, setMaterialsOpen] = useState(false)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const saveRequest = useRef<Promise<WeChatMPConfig> | null>(null)
  const [detectingIP, setDetectingIP] = useState(false)
  const [egressIP, setEgressIP] = useState<WeChatMPEgressIP | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const dirty = !!config && (appID.trim() !== config.app_id || !!appSecret.trim() || proxy.trim() !== (config.proxy_url || '')
    || accountName.trim() !== (config.account_name || '')
    || authors.join('\n') !== (config.authors ?? []).join('\n')
    || defaultAuthor !== (config.default_author || ''))
  // 连接类操作依赖已保存的 AppSecret；按钮常驻显示（配置说明第 3 步指向它），未就绪时置灰并提示。
  const secretReady = !!config?.secret_configured

  useEffect(() => { onDirtyChange?.(dirty) }, [dirty, onDirtyChange])
  useImperativeHandle(ref, () => ({ save: handleSave }))

  useEffect(() => {
    let active = true
    void publishingApi
      .getWeChatMPConfig()
      .then((cfg) => {
        if (active) {
          setConfig(cfg)
          setAppID(cfg.app_id || ''); setProxy(cfg.proxy_url || ''); setAccountName(cfg.account_name || '')
          setAuthors(cfg.authors ?? []); setDefaultAuthor(cfg.default_author || '')
        }
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : t('wechatmp.loadFailed'))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
  }, [])

  async function handleSave() {
    if (saveRequest.current) {
      await saveRequest.current
      return
    }
    if (!dirty) return
    if (!appID.trim()) {
      setError(t('wechatmp.appIdRequired'))
      throw new Error(t('wechatmp.appIdRequired'))
    }
    setSaving(true)
    setError('')
    setMessage('')
    try {
      saveRequest.current = publishingApi.saveWeChatMPConfig(
        {
          app_id: appID.trim(),
          app_secret: appSecret.trim(),
          proxy_url: proxy.trim(),
          secret_configured: false,
          account_name: accountName.trim(),
          authors,
          default_author: defaultAuthor,
          last_verified_at: '',
          last_error: '',
        },
        false
      )
      setConfig(await saveRequest.current)
      setAppSecret('') // 保存后清空密钥输入框
      setMessage(t('wechatmp.saved'))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('wechatmp.saveFailed'))
      throw err
    } finally {
      saveRequest.current = null
      setSaving(false)
    }
  }

  async function handleTest() {
    setTesting(true)
    setError('')
    setMessage('')
    try {
      const updated = await publishingApi.testWeChatMPConnection()
      setConfig(updated)
      if (updated.last_error) {
        setError(updated.last_error)
      } else {
        setMessage(t('wechatmp.testOk'))
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('wechatmp.testFailed'))
    } finally {
      setTesting(false)
    }
  }

  async function handleDetectIP() {
    setDetectingIP(true)
    setEgressIP(null)
    setError('')
    setMessage('')
    try {
      const result = await publishingApi.detectWeChatMPEgressIP()
      setEgressIP(result)
      if (result.whitelisted) {
        setMessage(result.ip ? t('wechatmp.ipWhitelisted', { ip: result.ip }) : t('wechatmp.ipCheckPassed'))
      } else if (result.ip) {
        setError(t('wechatmp.ipDetected', { ip: result.ip }))
      } else {
        setError(result.message || t('wechatmp.ipCheckRejected'))
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('wechatmp.ipFailed'))
    } finally {
      setDetectingIP(false)
    }
  }

  function addAuthor() {
    const name = authorDraft.trim().slice(0, 40)
    if (!name) return
    setAuthors(current => current.includes(name) ? current : [...current, name])
    setDefaultAuthor(current => current || name)
    setAuthorDraft('')
  }

  function removeAuthor(name: string) {
    setAuthors(current => current.filter(item => item !== name))
    setDefaultAuthor(current => current === name ? '' : current)
  }

  function openWeChatConsole() {
    void sdk.ui.openExternal(WECHAT_DEVELOPER_CONSOLE).catch(err => setError(String(err)))
  }

  if (loading) {
    return <LoadingBar label={t('wechatmp.loading')} />
  }

  return (
    <div className="settingsCardStack">
      <section className="settingsPanel">
        <div className="settingsSectionHead">
          <div>
            <h3>{t('wechatmp.credentials.title')}</h3>
            <p>{t('wechatmp.credentials.subtitle')}</p>
          </div>
          <button type="button" className="lbBtn" disabled={!secretReady || dirty || saving} title={dirty ? '请先保存账号设置' : secretReady ? undefined : '请先配置 AppID 和 AppSecret'} onClick={() => setMaterialsOpen(true)}>
            <FolderOpen size={15} />素材库
          </button>
        </div>

        <label className="lbField">
          <span className="lbFieldLabel">AppID</span>
          <input
            type="text"
            value={appID}
            disabled={saving}
            onChange={(e) => setAppID(e.target.value)}
            placeholder="wx1234567890abcdef"
            spellCheck={false}
            autoComplete="off"
          />
        </label>

        <label className="lbField">
          <span className="lbFieldLabel">
            AppSecret
            {config?.secret_configured && (
              <span className="settingsHint" style={{ marginLeft: '8px', fontSize: '12px' }}>
                {t('wechatmp.credentials.secretConfigured')}
              </span>
            )}
          </span>
          <input
            type="password"
            value={appSecret}
            disabled={saving}
            onChange={(e) => setAppSecret(e.target.value)}
            placeholder={config?.secret_configured ? '••••••••••••••••' : t('wechatmp.credentials.secretPlaceholder')}
            spellCheck={false}
            autoComplete="off"
          />
        </label>

        <label className="lbField">
          <span className="lbFieldLabel">HTTP(S) 代理（可选）</span>
          <input value={proxy} disabled={saving} onChange={e=>setProxy(e.target.value)} placeholder="http://127.0.0.1:7890" />
        </label>

        <label className="lbField">
          <span className="lbFieldLabel">{t('wechatPublish.accountName', { ns: 'writing' })}</span>
          <input value={accountName} disabled={saving} maxLength={60} onChange={event => setAccountName(event.target.value)} />
        </label>

        <div className="settingsActions">
          <button
            type="button"
            className="lbBtn primary"
            onClick={() => { void handleSave().catch(() => {}) }}
            disabled={saving || !appID.trim() || !dirty}
          >
            <Save size={14} /> {saving ? t('wechatmp.saving') : t('wechatmp.save')}
          </button>

          <button
            type="button"
            className="lbBtn"
            onClick={handleTest}
            disabled={!secretReady || testing || saving || dirty}
            title={secretReady ? undefined : t('wechatmp.needSecret')}
          >
            <TestTube2 size={14} /> {testing ? t('wechatmp.testing') : t('wechatmp.test')}
          </button>

          <button
            type="button"
            className="lbBtn"
            onClick={handleDetectIP}
            disabled={detectingIP || saving || dirty}
            title={secretReady ? undefined : t('wechatmp.egressOnly')}
          >
            <Network size={14} /> {detectingIP ? t('wechatmp.detecting') : t('wechatmp.detect')}
          </button>        </div>

        {config?.last_verified_at && (
          <div className="settingsOk">
            <Check size={14} /> {t('wechatmp.connected')}
            <span className="settingsHint" style={{ marginLeft: '8px' }}>
              {t('wechatmp.lastVerified', { time: new Date(config.last_verified_at).toLocaleString(i18n.language) })}
            </span>
          </div>
        )}

        {egressIP && !egressIP.whitelisted && egressIP.ip && (
          <div className="settingsWarn">
            <Network size={14} /> {t('wechatmp.egressIpLabel')}{egressIP.ip}
            <span className="settingsHint" style={{ display: 'block', marginTop: '4px' }}>
              {t('wechatmp.ipWhitelistHint')}
            </span>
          </div>
        )}

        {message && <div className="settingsOk" role="status">{message}</div>}
        {error && <div className="settingsErr" role="alert">{error}</div>}
      </section>

      <section className="settingsPanel">
        <div className="settingsSectionHead">
          <div>
            <h3>{t('wechatmp.authors.title')}</h3>
            <p>{t('wechatmp.authors.subtitle')}</p>
          </div>
        </div>

        {authors.length === 0
          ? <p className="settingsHint authorEmpty">{t('wechatmp.authors.empty')}</p>
          : <ul className="authorList">
              {authors.map(name => <li className="authorItem" key={name} data-default={defaultAuthor === name || undefined}>
                <label className="authorPick">
                  <input type="radio" name="default-author" checked={defaultAuthor === name} disabled={saving}
                    onChange={() => setDefaultAuthor(name)} />
                  <span>{name}</span>
                </label>
                {defaultAuthor === name && <em>{t('wechatmp.authors.default')}</em>}
                <button type="button" className="authorRemove" aria-label={t('wechatmp.authors.remove', { name })} disabled={saving}
                  onClick={() => removeAuthor(name)}><X size={14} /></button>
              </li>)}
            </ul>}

        <div className="authorAdd">
          <input value={authorDraft} maxLength={40} placeholder={t('wechatmp.authors.placeholder')}
            aria-label={t('wechatmp.authors.placeholder')} disabled={saving}
            onChange={event => setAuthorDraft(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); addAuthor() } }} />
          <button type="button" className="lbBtn" disabled={!authorDraft.trim() || saving} onClick={addAuthor}>
            <Plus size={14} />{t('wechatmp.authors.add')}
          </button>
        </div>
        <p className="settingsHint">{t('wechatmp.authors.hint')}</p>
      </section>

      <section className="settingsPanel">
        <div className="settingsSectionHead">
          <div>
            <h3>{t('wechatmp.guide.title')}</h3>
            <p>{t('wechatmp.guide.subtitle')}</p>
          </div>
          <button
            type="button"
            className="lbBtn"
            onClick={openWeChatConsole}
            title={t('wechatmp.guide.openConsoleTitle')}
          >
            <Globe size={14} /> {t('wechatmp.guide.openConsole')}
          </button>
        </div>
        <div className="settingsSteps">
          <p className="settingsHint">{t('wechatmp.guide.step1')}</p>
          <p className="settingsHint">{t('wechatmp.guide.step2')}</p>
          <p className="settingsHint">{t('wechatmp.guide.step3')}</p>
          <p className="settingsHint">{t('wechatmp.guide.step4')}</p>
        </div>
      </section>
      {materialsOpen && <Suspense fallback={<LoadingBar label="正在打开素材库" />}><WeChatMaterialLibrary onClose={() => setMaterialsOpen(false)} /></Suspense>}
    </div>
  )
})
