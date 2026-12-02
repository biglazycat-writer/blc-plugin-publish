import { definePlugin, readDocument, type Invocation } from 'blc-plugin-sdk';
import { createHash, randomUUID } from 'node:crypto';
import { WeChatClient, echoIP, type Draft } from './wechat.js';
import { createPublishingStore } from './publishing-store.js';
import { createPublicationSchedule, publicationTime } from './publication-schedule.js';

type Account = {
  app_id?: string; proxy_url?: string; account_name?: string;
  authors?: string[]; default_author?: string;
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

  ctx.commands.register('transfer.put', store.put);
  ctx.commands.register('config.read', config);
  ctx.commands.register('config.save', async (args: AccountInput) => {
    const old = await account();
    const appID = String(args.app_id ?? '').trim();
    if (!appID) throw Error('请填写 AppID');
    const proxy = String(args.proxy_url ?? '').trim();
    new WeChatClient(appID, '', proxy).close();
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
  ctx.commands.register('materials.list', async (args: { offset?: number; count?: number }, inv) =>
    (await connection()).materials(args.offset ?? 0, args.count ?? 20, signal(inv)));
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

  ctx.commands.register('article.save', async (args: { draftKey?: string; transferId: string }) => {
    await store.save(store.articleFile(args.draftKey), store.consume(args.transferId));
    return { saved: true };
  });
  ctx.commands.register('article.read', async (args: { draftKey?: string; offset?: number; limit?: number; hash?: string } = {}, inv) => {
    const offset = args.offset ?? 0, limit = args.limit ?? 96 * 1024;
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 96 * 1024) throw Error('无效的发布稿片段范围');
    let article = await store.load<Record<string, unknown> | null>(store.articleFile(args.draftKey), null);
    if (!article) {
      article = { articleText: '', publishTitle: '' };
      if (inv.documentId && inv.editorId && inv.workspaceId && inv.workspaceSession) {
        const document = await readDocument(ctx.documents, {
          workspaceId: inv.workspaceId, workspaceSession: inv.workspaceSession,
          documentId: inv.documentId, editorId: inv.editorId, windowId: inv.windowId,
        }, { signal: inv.signal });
        article = { articleText: document.content, format: document.format, publishTitle: '' };
      }
      await store.save(store.articleFile(args.draftKey), article);
    }
    const text = store.serialize(article);
    const hash = createHash('sha256').update(text).digest('hex');
    if (offset > text.length) throw Error('无效的发布稿片段范围');
    if (offset > 0 && args.hash !== hash || args.hash && args.hash !== hash) throw Error('发布稿已变更，请重新读取');
    return { chunk: text.slice(offset, offset + limit), total: text.length, hash };
  });
  ctx.commands.register('publish.open', async (_, inv) => {
    const draftKey = randomUUID();
    if (inv.documentId && inv.editorId && inv.workspaceId && inv.workspaceSession) {
      const document = await readDocument(ctx.documents, {
        workspaceId: inv.workspaceId, workspaceSession: inv.workspaceSession,
        documentId: inv.documentId, editorId: inv.editorId, windowId: inv.windowId,
      }, { signal: inv.signal });
      await store.save(store.articleFile(draftKey), { articleText: document.content, format: document.format, publishTitle: '' });
    }
    return ctx.views.open('publish', { context: inv, state: { draftKey } });
  });
  ctx.commands.register('debug.status', async () => ({ pluginId: ctx.pluginId, apiVersion: ctx.apiVersion, accountConfigured: !!(await config()).secret_configured, commands: 15, publicPublishing: true }));
  return () => { client?.close(); store.clear(); };
});
