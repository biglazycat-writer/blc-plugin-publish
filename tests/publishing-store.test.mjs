import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createPublishingStore } from '../dist/publishing-store.js';

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'blc-publishing-store-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return { store: await createPublishingStore(dir), directory: path.join(dir, 'publishing') };
}

function mockRename(t, implementation) {
  const original = fs.rename;
  t.mock.method(fs, 'rename', implementation(original));
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
}

test('atomic replacement leaves valid JSON and no temporary files', async t => {
  const { store, directory } = await fixture(t);
  await store.save('account.json', { app_id: 'original' });
  await store.save('account.json', { app_id: 'updated' });
  assert.deepEqual(await store.load('account.json', {}), { app_id: 'updated' });
  assert.deepEqual(await fs.readdir(directory), ['account.json']);
});

test('a real Windows file handle blocking rename is tolerated until it closes', { skip: process.platform !== 'win32', timeout: 10000 }, async t => {
  const { store, directory } = await fixture(t);
  await store.save('account.json', { app_id: 'original' });
  const locker = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "$stream = [System.IO.File]::Open($env:BLC_STORE_LOCK_FILE, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite); [Console]::Out.WriteLine('locked'); [Console]::Out.Flush(); [Console]::In.ReadLine() | Out-Null; $stream.Dispose()"],
    { windowsHide: true, env: { ...process.env, BLC_STORE_LOCK_FILE: path.join(directory, 'account.json') }, stdio: ['pipe', 'pipe', 'pipe'] });
  t.after(() => locker.kill());
  const exit = once(locker, 'exit');
  const [ready] = await Promise.race([
    once(locker.stdout, 'data'),
    exit.then(([code]) => { throw Error(`lock fixture exited: ${code}`); }),
  ]);
  assert.match(String(ready), /locked/);
  const failures = [];
  mockRename(t, original => async (...args) => {
    try { return await original(...args); }
    catch (error) { failures.push(error.code); throw error; }
  });
  const release = setTimeout(() => locker.stdin.end('\n'), 200);
  t.after(() => clearTimeout(release));
  await store.save('account.json', { app_id: 'updated' });
  assert.ok(failures.includes('EPERM'), `expected native EPERM, got ${failures}`);
  assert.deepEqual(await store.load('account.json', {}), { app_id: 'updated' });
  assert.deepEqual(await fs.readdir(directory), ['account.json']);
  assert.equal((await exit)[0], 0);
});

for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
  test(`Windows ${code} is retried without deleting the current configuration`, { skip: process.platform !== 'win32' }, async t => {
    const { store, directory } = await fixture(t);
    await store.save('account.json', { app_id: 'original' });
    let calls = 0;
    mockRename(t, original => async (...args) => {
      calls++;
      if (calls < 3) {
        assert.deepEqual(await store.load('account.json', {}), { app_id: 'original' });
        throw Object.assign(Error('temporarily locked'), { code });
      }
      return original(...args);
    });
    await store.save('account.json', { app_id: 'updated' });
    assert.equal(calls, 3);
    assert.deepEqual(await store.load('account.json', {}), { app_id: 'updated' });
    assert.deepEqual(await fs.readdir(directory), ['account.json']);
  });
}

test('a persistent Windows lock is bounded, preserves the original, and does not block subsequent saves', { skip: process.platform !== 'win32' }, async t => {
  const { store, directory } = await fixture(t);
  await store.save('account.json', { app_id: 'original' });
  const failure = Object.assign(Error('permanently locked'), { code: 'EPERM' });
  let blocked = true, calls = 0;
  mockRename(t, original => async (...args) => {
    calls++;
    if (blocked) throw failure;
    return original(...args);
  });
  await assert.rejects(store.save('account.json', { app_id: 'failed' }), error => error === failure);
  assert.equal(calls, 6);
  assert.deepEqual(await store.load('account.json', {}), { app_id: 'original' });
  assert.deepEqual(await fs.readdir(directory), ['account.json']);
  blocked = false;
  await store.save('account.json', { app_id: 'recovered' });
  assert.deepEqual(await store.load('account.json', {}), { app_id: 'recovered' });
});

test('other filesystem errors fail immediately and clean up the temporary file', async t => {
  const { store, directory } = await fixture(t);
  const failure = Object.assign(Error('disk I/O failure'), { code: 'EIO' });
  let calls = 0;
  mockRename(t, () => async () => { calls++; throw failure; });
  await assert.rejects(store.save('account.json', {}), error => error === failure);
  assert.equal(calls, 1);
  assert.deepEqual(await fs.readdir(directory), []);
});

test('concurrent saves to one file finish in request order and retain their submitted snapshot', async t => {
  const { store, directory } = await fixture(t);
  const { promise: started, resolve: markStarted } = Promise.withResolvers();
  const { promise: release, resolve: unblock } = Promise.withResolvers();
  let calls = 0;
  mockRename(t, original => async (...args) => {
    if (++calls === 1) { markStarted(); await release; }
    return original(...args);
  });
  const first = store.save('account.json', { app_id: 'first' });
  await started;
  const value = { app_id: 'last' };
  const last = store.save('account.json', value);
  value.app_id = 'mutated';
  const files = await fs.readdir(directory);
  assert.equal(files.filter(file => file.endsWith('.tmp')).length, 1);
  assert.equal(calls, 1);
  unblock();
  await Promise.all([first, last]);
  assert.deepEqual(await store.load('account.json', {}), { app_id: 'last' });
});

test('a blocked file does not delay saves to a different file', async t => {
  const { store } = await fixture(t);
  const { promise: started, resolve: markStarted } = Promise.withResolvers();
  const { promise: release, resolve: unblock } = Promise.withResolvers();
  mockRename(t, original => async (...args) => {
    if (path.basename(args[1]) === 'account.json') { markStarted(); await release; }
    return original(...args);
  });
  const blocked = store.save('account.json', {});
  await started;
  await store.save('settings.json', { author: '作者' });
  assert.deepEqual(await store.load('settings.json', {}), { author: '作者' });
  unblock();
  await blocked;
});
