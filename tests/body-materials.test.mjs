import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import plugin from '../dist/main.js';
import { BODY_MATERIAL_ANCHOR_LENGTH, BODY_MATERIAL_LIMIT, isWeChatCdnImage, normalizeBodyMaterials } from '../dist/body-materials.js';

const target = { workspaceId: 'w', workspaceSession: 's', documentId: 'd', editorId: 'e', windowId: 'main' };
const gif = { id: 'gif', media_id: '10086', url: 'https://mmbiz.qpic.cn/mmbiz_gif/abc/640?wx_fmt=gif', name: '动图.gif', side: 'after', anchor: '第一段。', index: 0 };

test('a body material is stored as saved, with its text fields trimmed', () => {
  assert.deepEqual(normalizeBodyMaterials([gif]), [gif]);
  assert.deepEqual(normalizeBodyMaterials([{ ...gif, id: ' logo ', media_id: ' 20001 ', name: ' 开场动图 ' }]),
    [{ ...gif, id: 'logo', media_id: '20001', name: '开场动图' }]);
  // 名称和锚点允许没有：锚点为空时只按下标对位
  assert.deepEqual(normalizeBodyMaterials([{ ...gif, name: undefined, anchor: null }]), [{ ...gif, name: '', anchor: '' }]);
});

test('entries WeChat could not render are dropped one by one instead of failing the whole list', () => {
  const broken = [
    null, 'gif', 42,
    { ...gif, id: '' },
    gif,
    { ...gif, id: 'no-media', media_id: '' },
    { ...gif, id: 'spaced-media', media_id: '100 86' },
    { ...gif, id: 'data-url', url: 'data:image/gif;base64,R0lGOD' },
    { ...gif, id: 'foreign', url: 'https://example.test/a.gif' },
    { ...gif, id: 'relative', url: '/creation-image/a.gif' },
    { ...gif, id: 'look-alike', url: 'https://evil.com\\@mmbiz.qpic.cn/a.gif' },
    { ...gif, id: 'side', side: 'top' },
    { ...gif, id: 'negative', index: -1 },
    { ...gif, id: 'fraction', index: 1.5 },
    { ...gif, id: 'too-long', url: `https://mmbiz.qpic.cn/${'a'.repeat(2000)}` },
  ];
  // 列表里第二条是合法的 gif，其余全部丢掉；重复 id 只留第一条。
  assert.deepEqual(normalizeBodyMaterials(broken), [gif]);
  assert.deepEqual(normalizeBodyMaterials('not a list'), []);
  assert.deepEqual(normalizeBodyMaterials(undefined), []);
});

test('the list is capped and long names and anchors are cut', () => {
  const many = Array.from({ length: 60 }, (_, index) => ({ ...gif, id: `gif-${index}` }));
  const kept = normalizeBodyMaterials(many);
  assert.equal(kept.length, BODY_MATERIAL_LIMIT);
  assert.deepEqual(kept.map(item => item.id), many.slice(0, BODY_MATERIAL_LIMIT).map(item => item.id));
  const [long] = normalizeBodyMaterials([{ ...gif, name: '名'.repeat(200), anchor: '段'.repeat(200) }]);
  assert.equal(long.name, '名'.repeat(180));
  assert.equal(long.anchor, '段'.repeat(BODY_MATERIAL_ANCHOR_LENGTH));
});

test('only images on WeChat image hosts count as already uploaded', () => {
  for (const value of [gif.url, 'https://mmbiz.qlogo.cn/mmhead/abc/0', 'http://mmbiz.qpic.cn/a.png', 'https://img.mmbiz.qpic.cn/a.png'])
    assert.equal(isWeChatCdnImage(value), true, String(value));
  for (const value of [
    'https://example.test/mmbiz.qpic.cn/a.png', 'https://mmbiz.qpic.cn.example.test/a.png', 'https://mmbiz.qpic.cn', 'https://example.test/?u=https://mmbiz.qpic.cn/a.png',
    '/creation-image/a.png', '', null, undefined,
  ])
    assert.equal(isWeChatCdnImage(value), false, String(value));
});

test('publishing settings keep body materials, drop broken entries and stay scoped to their article', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'blc-body-materials-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const commands = new Map();
  const dispose = await plugin.activate({
    dataDir: dir, commands: { register: (id, handler) => commands.set(id, handler) },
    views: { open: async (view, options) => ({ view, ...options }) },
  });
  t.after(dispose);
  commands.get('transfer.put')({ id: 'draft', index: 0, chunk: JSON.stringify({
    authorName: '作者', bodyMaterials: [gif, { ...gif, id: 'foreign', url: 'https://example.test/a.gif' }],
  }) });
  await commands.get('article.settings.save')({ transferId: 'draft' }, target);
  const read = commands.get('article.settings.read');
  assert.deepEqual(JSON.parse((await read({}, target)).chunk), { authorName: '作者', bodyMaterials: [gif] });
  assert.deepEqual(JSON.parse((await read({}, { ...target, documentId: 'other' })).chunk), {});
});
