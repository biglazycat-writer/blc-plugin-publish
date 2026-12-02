import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import plugin from '../dist/main.js';

const target = { workspaceId: 'w', workspaceSession: 's', documentId: 'd', editorId: 'e', windowId: 'main' };

async function fixture(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'blc-live-publish-'));
  const commands = new Map();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const dispose = await plugin.activate({
    dataDir: dir, commands: { register: (id, handler) => commands.set(id, handler) },
    views: { open: async (view, options) => ({ view, ...options }) },
    documents: { export: () => assert.fail('the backend must not copy the editor document') },
  });
  t.after(dispose);
  return { commands, directory: path.join(dir, 'publishing') };
}

test('opening publishing binds an editor view and stores no document copy', async t => {
  const { commands, directory } = await fixture(t);
  assert.deepEqual(await commands.get('publish.open')({}, target), { view: 'publish', location: 'editor', context: target });
  assert.deepEqual(await readdir(directory), []);
});

test('publishing settings are scoped by workspace and document and exclude any submitted body', async t => {
  const { commands } = await fixture(t);
  commands.get('transfer.put')({ id: 'config', index: 0, chunk: JSON.stringify({ articleText: '正文', authorName: '作者' }) });
  await commands.get('article.settings.save')({ transferId: 'config' }, target);
  const read = commands.get('article.settings.read');
  assert.deepEqual(JSON.parse((await read({}, target)).chunk), { authorName: '作者' });
  assert.deepEqual(JSON.parse((await read({}, { ...target, documentId: 'other' })).chunk), {});
  assert.deepEqual(JSON.parse((await read({}, { ...target, workspaceId: 'other' })).chunk), {});
});

test('legacy local drafts can still be listed and read without seeding a new draft', async t => {
  const { commands, directory } = await fixture(t);
  const old = { articleText: '旧稿内容', publishTitle: '旧稿' };
  await writeFile(path.join(directory, 'article-old.json'), JSON.stringify(old));
  assert.deepEqual((await commands.get('legacy.list')()).map(draft => draft.key), ['old']);
  assert.deepEqual(JSON.parse((await commands.get('legacy.read')({ draftKey: 'old' })).chunk), old);
});

test('the palette exposes the editor preview command and account settings', async () => {
  const { biglazycat } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.deepEqual(biglazycat.contributes.commands.filter(command => command.visibility !== 'internal').map(command => command.id), ['publish.open']);
  assert.deepEqual(biglazycat.contributes.views.filter(view => view.commandPalette !== false).map(view => view.id), ['settings']);
  assert.equal(biglazycat.minimumApiRevision, 9);
});
