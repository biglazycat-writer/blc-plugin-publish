import { definePlugin, type Invocation } from 'blc-plugin-sdk';
import { createHash } from 'node:crypto';
import { WeChatClient, echoIP, type Draft } from './wechat.js';
import { createPublishingStore } from './publishing-store.js';
import { createPublicationSchedule, publicationTime } from './publication-schedule.js';
import { normalizeSourceUrl } from './source-url.js';
import { normalizeChapterIcons } from './chapter-icons.js';
import type { ChapterIcon } from './chapter-icon-types.js';
import type { MaterialType, MaterialUpload } from './material-types.js';
import { normalizeBodyMaterials } from './body-materials.js';

type Account = {
  app_id?: string; proxy_url?: string; account_name?: string;
  authors?: string[]; default_author?: string;
  source_urls?: string[]; default_source_url?: string;
  last_verified_at?: string;
};
type AccountInput = Account & { app_secret?: string; clearSecret?: boolean };

export default definePlugin(async ctx => {
  let client: WeChatClient | undefined;
  const store = await createPublishingStore(ctx.dataDir);
  const publications = await createPublicationSchedule(store);
  const account = () => store.load<Account>('account.json', {});
  const config = async () => {
    const value = await account();
    return {
      app_id: value.app_id ?? '', app_secret: '', proxy_url: value.proxy_url ?? '',
      secret_configured: !!await ctx.credentials.get('wechat-app-secret'),
      account_name: value.account_name ?? '', authors: value.authors ?? [], default_author: value.default_author ?? '',
      source_urls: value.source_urls ?? [], default_source_url: value.default_source_url ?? '',
      last_verified_at: value.last_verified_at ?? '', last_error: '',
    };
  };
  const connection = async () => {
    if (!client) {
      const value = await account();
      client = new WeChatClient(value.app_id ?? '', await ctx.credentials.get('wechat-app-secret') ?? '', value.proxy_url ?? '');
    }
    return client;
  };
  const signal = (inv: Invocation) => AbortSignal.any([inv.signal, AbortSignal.timeout(300000)]);
  const recordChunk = (text: string, args: { offset?: number; limit?: number; hash?: string }) => {
    const offset = args.offset ?? 0, limit = args.limit ?? 96 * 1024;
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 96 * 1024 || offset > text.length) throw Error('无效的发布设置片段范围');
    const hash = createHash('sha256').update(text).digest('hex');
    if (offset > 0 && args.hash !== hash || args.hash && args.hash !== hash) throw Error('发布设置已变更，请重新读取');
    return { chunk: text.slice(offset, offset + limit), total: text.length, hash };
  };
  const iconRecord = async () => store.serialize(await store.load<ChapterIcon[]>('chapter-icons.json', []));
  let iconWriteQueue = Promise.resolve();
  ctx.commands.register('chapter.icons.read', async (args: { offset?: number; limit?: number; hash?: string } = {}) => recordChunk(await iconRecord(), args));
  ctx.commands.register('chapter.icons.save', async (args: { transferId: string }) => {
    const value = store.consume(args.transferId) as { icons: unknown; revision: string };
    const saved = iconWriteQueue.then(async () => {
      const revision = createHash('sha256').update(await iconRecord()).digest('hex');
      if (!value || value.revision !== revision) throw Error('图标列表已在其他窗口修改，请重新加载后再试');
      await store.save('chapter-icons.json', await normalizeChapterIcons(value.icons));
    });
    iconWriteQueue = saved.catch(() => {});
    await saved;
    return { saved: true };
  });

  ctx.commands.register('transfer.put', store.put);
  ctx.commands.register('config.read', config);
  ctx.commands.register('config.save', async (args: AccountInput) => {
    const old = await account();
    const appID = String(args.app_id ?? '').trim();
    if (!appID) throw Error('请填写 AppID');
    const proxy = String(args.proxy_url ?? '').trim();
    new WeChatClient(appID, '', proxy).close();
    const addresses = args.source_urls ?? old.source_urls ?? [];
    if (!Array.isArray(addresses)) throw Error('常用阅读原文地址必须是列表');
    const sourceUrls = [...new Set(addresses.map(normalizeSourceUrl).filter(Boolean))].slice(0, 20);
    const wantedSourceUrl = normalizeSourceUrl(args.default_source_url ?? old.default_source_url);
    const defaultSourceUrl = sourceUrls.includes(wantedSourceUrl) ? wantedSourceUrl : sourceUrls[0] ?? '';
    if (args.clearSecret || old.app_id && old.app_id !== appID) await ctx.credentials.delete('wechat-app-secret');
    if (args.app_secret) await ctx.credentials.set('wechat-app-secret', String(args.app_secret).trim());
    // 作者名单：去空、去重、单人最长 40 字、最多 20 个；默认作者必须落在名单里。
    const authors = [...new Set((Array.isArray(args.authors) ? args.authors : [])
      .map(name => String(name ?? '').trim().slice(0, 40)).filter(Boolean))].slice(0, 20);
    const wanted = String(args.default_author ?? '').trim();
    const defaultAuthor = authors.includes(wanted) ? wanted : authors[0] ?? '';
    await store.save('account.json', {
      app_id: appID, proxy_url: proxy, account_name: String(args.account_name ?? '').trim().slice(0, 60),
      authors, default_author: defaultAuthor,
      source_urls: sourceUrls, default_source_url: defaultSourceUrl,
    });
    client?.close(); client = undefined;
    return config();
  });
  ctx.commands.register('connection.test', async (_, inv) => {
    await (await connection()).token(signal(inv));
    await store.save('account.json', { ...await account(), last_verified_at: new Date().toISOString() });
    return config();
  });
  ctx.commands.register('connection.ip', async (_, inv) => {
    const sig = AbortSignal.any([inv.signal, AbortSignal.timeout(20000)]);
    if (await ctx.credentials.get('wechat-app-secret')) return (await connection()).detectIP(sig);
    // 未配置密钥时无法走微信接口校验，退化为公共回显服务：先拿到出口 IP 供用户加入白名单。
    const result = await echoIP((await account()).proxy_url ?? '', sig);
    return { ...result, whitelisted: false, message: '未配置 AppSecret，出口 IP 来自公共回显服务，尚未向微信验证白名单' };
  });
  ctx.commands.register('materials.list', async (args: { offset?: number; count?: number; type?: MaterialType } = {}, inv) =>
    (await connection()).materials(args.offset ?? 0, args.count ?? 20, signal(inv), args.type ?? 'image'));
  ctx.commands.register('materials.counts', async (_, inv) => (await connection()).materialCounts(signal(inv)));
  ctx.commands.register('materials.upload', async (args: { transferId: string }, inv) =>
    (await connection()).uploadMaterial(store.consume(args.transferId) as MaterialUpload, signal(inv)));
  ctx.commands.register('materials.delete', async (args: { media_id: string }, inv) =>
    (await connection()).deleteMaterial(args.media_id, signal(inv)));
  ctx.commands.register('materials.read', async (args: { type: MaterialType; media_id: string; offset?: number; hash?: string }, inv) =>
    (await connection()).readMaterial(args, signal(inv)));
  ctx.commands.register('draft.create', async (args: { transferId: string }, inv) =>
    (await connection()).draft(store.consume(args.transferId) as Draft, signal(inv), (n, message) => inv.progress(n, message)));
  ctx.commands.register('publication.schedule', async (args: { transferId: string; at: string }, inv) => {
    const at = publicationTime(args.at);
    const payload = store.consume(args.transferId) as Draft;
    const destination = await connection();
    const draft = await destination.draft(payload, signal(inv), (n, message) => inv.progress(n, message));
    if (draft.failed_images) throw Error(`草稿 ${draft.media_id} 已创建。部分正文图片上传失败，请补图后再安排发表。`);
    try {
      return await publications.add({ appID: destination.appID, title: payload.title.trim(), draftID: draft.media_id, at });
    } catch {
      throw Error(`草稿 ${draft.media_id} 已创建。定时计划保存失败，请到公众号后台安排发表。`);
    }
  });
  ctx.commands.register('publication.list', async () => publications.list((await account()).app_id ?? ''));
  ctx.commands.register('publication.cancel', async (args: { id: string }) =>
    publications.cancel(args.id, (await account()).app_id ?? ''));
  ctx.commands.register('publication.tick', async (_, inv) => {
    if (inv.source !== 'schedule') throw Error('发表计划由大懒猫写作的定时任务执行');
    await publications.tick(await connection(), signal(inv));
  });

  const metadataFile = (inv: Invocation) => {
    if (!inv.workspaceId || !inv.documentId) throw Error('请从文章编辑器打开公众号预览');
    return 'settings-' + createHash('sha256').update(JSON.stringify([inv.workspaceId, inv.documentId])).digest('hex') + '.json';
  };
  const metadataKeys = ['publishTitle', 'authorName', 'contentSourceUrl', 'coverImage', 'coverMediaID', 'coverMode',
    'coverFraming', 'coverRotation', 'openComment', 'onlyFansCanComment', 'digest', 'styleOverrides', 'themeId', 'bodyMaterials'];
  ctx.commands.register('article.settings.save', async (args: { transferId: string }, inv) => {
    const settings = store.consume(args.transferId) as Record<string, unknown>;
    const saved = Object.fromEntries(metadataKeys.filter(key => Object.hasOwn(settings, key)).map(key => [key, settings[key]]));
    // 正文素材逐条校验：链接必须是微信图床地址，坏条目直接丢，不进设置文件。
    if (Object.hasOwn(saved, 'bodyMaterials')) saved.bodyMaterials = normalizeBodyMaterials(saved.bodyMaterials);
    await store.save(metadataFile(inv), saved);
    return { saved: true };
  });
  ctx.commands.register('article.settings.read', async (args: { offset?: number; limit?: number; hash?: string } = {}, inv) => {
    return recordChunk(store.serialize(await store.load(metadataFile(inv), {})), args);
  });
  ctx.commands.register('publish.open', async (_, inv) => ctx.views.open('publish', { context: inv, location: 'editor' }));
  ctx.commands.register('debug.status', async () => ({ pluginId: ctx.pluginId, apiVersion: ctx.apiVersion, accountConfigured: !!(await config()).secret_configured, commands: 21, publicPublishing: true }));
  return () => { client?.close(); store.clear(); };
});
