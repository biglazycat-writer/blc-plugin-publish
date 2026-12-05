import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { WeChatClient, WeChatError } from '../dist/wechat.js';
import { prepareMaterial, materialChunk } from '../dist/material-files.js';

const signal = () => AbortSignal.timeout(10000);
const dataURL = bytes => 'data:application/octet-stream;base64,' + bytes.toString('base64');
const voice = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(180000, 1)]);
const video = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(20)]);

test('manages each permanent material type, preserves filenames and sends video description as multipart data', async t => {
  const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#123456' } }).png().toBuffer();
  const requests = [], uploads = [], deletions = [];
  let reads = 0;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const bytes = Buffer.concat(chunks);
    res.setHeader('Content-Type', 'application/json');
    if (url.pathname === '/cgi-bin/token') { res.end('{"access_token":"fixture-token","expires_in":7200}'); return; }
    assert.equal(url.searchParams.get('access_token'), 'fixture-token');
    if (url.pathname.endsWith('/batchget_material')) {
      const body = JSON.parse(bytes); requests.push(body);
      res.end(JSON.stringify({ item: [{ media_id: body.type + '-one', name: '示例素材', update_time: 1 }], total_count: 21, item_count: 1 })); return;
    }
    if (url.pathname.endsWith('/get_materialcount')) { assert.equal(req.method, 'GET'); res.end('{"image_count":3,"voice_count":2,"video_count":1}'); return; }
    if (url.pathname.endsWith('/add_material')) {
      const form = await new Response(bytes, { headers: { 'Content-Type': req.headers['content-type'] } }).formData();
      uploads.push({ type: url.searchParams.get('type'), name: form.get('media').name, bytes: Buffer.from(await form.get('media').arrayBuffer()), description: form.get('description') });
      res.end(JSON.stringify({ media_id: 'uploaded-' + uploads.length, url: 'https://mmbiz.qpic.cn/fixture.png' })); return;
    }
    if (url.pathname.endsWith('/del_material')) { deletions.push(JSON.parse(bytes)); res.end('{"errcode":0,"errmsg":"ok"}'); return; }
    if (url.pathname.endsWith('/get_material')) {
      const { media_id } = JSON.parse(bytes); reads++;
      if (media_id === 'video-one') { res.end('{"title":"视频标题","description":"视频简介","down_url":"https://example.test/video.mp4"}'); return; }
      res.setHeader('Content-Type', 'application/octet-stream'); res.end(media_id === 'image-one' ? png : voice); return;
    }
    res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => server.close());
  const client = new WeChatClient('wx-fixture', 'fixture-secret', '', `http://127.0.0.1:${server.address().port}`); t.after(() => client.close());
  for (const type of ['image', 'voice', 'video']) assert.equal((await client.materials(20, 40, signal(), type)).total_count, 21);
  assert.deepEqual(requests, ['image', 'voice', 'video'].map(type => ({ type, offset: 20, count: 20 })));
  assert.deepEqual(await client.materialCounts(signal()), { image: 3, voice: 2, video: 1 });
  await client.uploadMaterial({ type: 'image', name: '封面图.png', data_url: dataURL(png) }, signal());
  await client.uploadMaterial({ type: 'voice', name: '录音.mp3', data_url: dataURL(voice) }, signal());
  await client.uploadMaterial({ type: 'video', name: '片段.mp4', data_url: dataURL(video), title: '  视频标题  ', introduction: '视频简介' }, signal());
  assert.deepEqual(uploads.map(({ type, name, description }) => ({ type, name, description })), [
    { type: 'image', name: '封面图.png', description: null }, { type: 'voice', name: '录音.mp3', description: null },
    { type: 'video', name: '片段.mp4', description: '{"title":"视频标题","introduction":"视频简介"}' },
  ]);
  assert.deepEqual(uploads.map(item => item.bytes), [png, voice, video]);
  let text = '', hash = '', parts = 0;
  do {
    const result = await client.readMaterial({ type: 'voice', media_id: 'voice-one', offset: text.length, hash }, signal());
    assert.ok(result.chunk.length <= 96 * 1024); assert.ok(Buffer.byteLength(JSON.stringify(result)) < 1 << 20);
    text += result.chunk; hash = result.hash; parts++;
    if (text.length === result.total) break;
  } while (true);
  assert.ok(parts > 1); assert.equal(reads, 1); assert.deepEqual(Buffer.from(text, 'base64'), voice);
  await assert.rejects(client.readMaterial({ type: 'voice', media_id: 'voice-one', offset: 1, hash: 'changed' }, signal()), /过期/);
  assert.deepEqual(await client.readMaterial({ type: 'video', media_id: 'video-one' }, signal()), { chunk: '', total: 0, hash: '', mime: 'video/mp4', url: 'https://example.test/video.mp4', title: '视频标题', introduction: '视频简介' });
  assert.equal((await client.readMaterial({ type: 'image', media_id: 'image-one' }, signal())).mime, 'image/png');
  await client.deleteMaterial('voice-one', signal());
  assert.deepEqual(deletions, [{ media_id: 'voice-one' }]);
  await assert.rejects(client.readMaterial({ type: 'voice', media_id: 'voice-one', offset: 1, hash }, signal()), /过期/);
});

test('rejects unsupported, oversized and mismatched files before uploading', async () => {
  const client = new WeChatClient('', '');
  const cases = [
    { type: 'news', name: 'x.mp3', data_url: dataURL(voice) },
    { type: 'voice', name: '../x.mp3', data_url: dataURL(voice) },
    { type: 'voice', name: 'x.mp3', data_url: dataURL(Buffer.alloc((2 << 20) + 1)) },
    { type: 'image', name: 'x.png', data_url: dataURL(voice) },
    { type: 'voice', name: 'x.mp3', data_url: 'data:audio/mpeg;base64,!invalid!' },
    { type: 'video', name: 'x.mp4', data_url: dataURL(video), title: '' },
    { type: 'video', name: 'x.mp4', data_url: dataURL(video), title: 'x', introduction: '长'.repeat(1001) },
  ];
  for (const value of cases) await assert.rejects(client.uploadMaterial(value, signal()), /素材|文件|视频|格式/);
  await assert.rejects(client.deleteMaterial('', signal()), /素材 ID/);
  await assert.rejects(client.materials(-1, 20, signal(), 'image'), /分页/);
  await assert.rejects(client.readMaterial({ type: 'voice', media_id: 'id', offset: -1 }, signal()), /范围/);
  assert.throws(() => materialChunk('abc', 'audio/mpeg', { offset: 10 }), /范围/);
  client.close();
});

test('retains WeChat permission errors and redacts credentials when reading binary material', async t => {
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(req.url.startsWith('/cgi-bin/token') ? '{"access_token":"fixture-token","expires_in":7200}' : '{"errcode":48001,"errmsg":"fixture-secret fixture-token"}');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => server.close());
  const client = new WeChatClient('x', 'fixture-secret', '', `http://127.0.0.1:${server.address().port}`); t.after(() => client.close());
  await assert.rejects(client.readMaterial({ type: 'voice', media_id: 'id' }, signal()), error => {
    assert.ok(error instanceof WeChatError); assert.equal(error.code, 48001); assert.match(error.message, /接口权限/); assert.doesNotMatch(error.message, /fixture-secret|fixture-token/); return true;
  });
  await assert.rejects(client.deleteMaterial('id', signal()), /接口权限/);
});

test('declares upload and delete commands as external effects and keeps material operations internal', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  for (const id of ['materials.list', 'materials.counts', 'materials.read', 'materials.upload', 'materials.delete']) {
    const command = pkg.biglazycat.contributes.commands.find(value => value.id === id);
    assert.equal(command.visibility, 'internal'); assert.equal(command.aiCallable, false);
    assert.equal(command.externalEffect, ['materials.upload', 'materials.delete'].includes(id));
  }
  assert.equal(prepareMaterial({ type: 'voice', name: '音频.MP3', data_url: dataURL(voice) }).mime, 'audio/mpeg');
});
