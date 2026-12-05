import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import sharp from 'sharp';
import { WeChatClient, prepareImage } from '../dist/wechat.js';

const signal = () => AbortSignal.timeout(10000);
const dataURL = bytes => 'data:image/gif;base64,' + bytes.toString('base64');
async function animatedGif() {
  return sharp(Buffer.from([
    255,0,0,255, 0,0,0,0,
    0,255,0,255, 0,0,255,255,
  ]), { raw: { width: 2, height: 2, channels: 4, pageHeight: 1 } })
    .gif({ delay: [120,240], loop: 3 }).toBuffer();
}

async function mockWeChat(t, materialResult = { media_id: 'gif-material', url: 'https://mmbiz.qpic.cn/mmbiz_gif/fixture/0?wx_fmt=gif' }) {
  const requests = [];
  const server = createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const bytes = Buffer.concat(chunks);
      const url = new URL(req.url, 'http://localhost');
      const entry = { path: url.pathname, type: url.searchParams.get('type') };
      requests.push(entry);
      res.setHeader('Content-Type', 'application/json');
      if (url.pathname === '/cgi-bin/token') {
        res.end(JSON.stringify({ access_token: 'fixture-token', expires_in: 7200 }));
        return;
      }
      if (req.headers['content-type']?.startsWith('multipart/form-data')) {
        const form = await new Response(bytes, { headers: { 'Content-Type': req.headers['content-type'] } }).formData();
        const file = form.get('media');
        entry.file = { name: file.name, mime: file.type, bytes: Buffer.from(await file.arrayBuffer()) };
      } else entry.body = JSON.parse(bytes);
      if (url.pathname === '/cgi-bin/material/add_material') res.end(JSON.stringify(materialResult));
      else if (url.pathname === '/cgi-bin/media/uploadimg') res.end(JSON.stringify({ url: 'https://mmbiz.qpic.cn/static.png' }));
      else if (url.pathname === '/cgi-bin/draft/add') res.end(JSON.stringify({ media_id: 'draft-with-gif' }));
      else res.writeHead(404).end('{}');
    } catch (error) {
      res.writeHead(500).end(JSON.stringify({ errmsg: String(error) }));
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const client = new WeChatClient('fixture-app', 'fixture-secret', '', `http://127.0.0.1:${server.address().port}`);
  t.after(() => { client.close(); server.closeAllConnections(); server.close(); });
  return { client, requests };
}

test('GIF preparation preserves the complete animation and rejects oversized GIFs without flattening', async () => {
  const gif = await animatedGif();
  const before = await sharp(gif, { animated: true }).metadata();
  assert.equal(before.pages, 2);
  assert.equal(before.hasAlpha, true);
  const prepared = await prepareImage(dataURL(gif), 1 << 20);
  assert.equal(prepared.mime, 'image/gif');
  assert.deepEqual(prepared.data, gif);
  const after = await sharp(prepared.data, { animated: true }).metadata();
  assert.equal(after.pages, 2);
  assert.deepEqual(after.delay, [120,240]);
  assert.equal(after.loop, 3);
  assert.equal(after.hasAlpha, true);
  await assert.rejects(prepareImage(dataURL(gif), gif.length - 1), /GIF/);
});

for (const large of [false, true]) test(`draft uploads ${large ? 'GIF above 1 MiB' : 'animated GIF'} as a permanent material and retains static image upload`, async t => {
  const { client, requests } = await mockWeChat(t);
  const animation = await animatedGif();
  // GIF decoders allow trailing bytes. Padding exercises the upload size boundary
  // without replacing the two-frame animation with a large, slow image fixture.
  const gif = large ? Buffer.concat([animation, Buffer.alloc((1 << 20) + 256 - animation.length)]) : animation;
  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#abcdef' } }).png().toBuffer();
  const draft = await client.draft({
    title: '动图测试', thumb_media_id: 'existing-cover',
    content: '<p>前文</p><img src="gif-source"><img src="gif-source"><img src="static-source"><p>后文</p>',
    images: [{ placeholder: 'gif-source', data_url: dataURL(gif) }, { placeholder: 'static-source', data_url: 'data:image/png;base64,' + png.toString('base64') }],
  }, signal());
  assert.deepEqual(requests.map(request => request.path), ['/cgi-bin/token', '/cgi-bin/material/add_material', '/cgi-bin/media/uploadimg', '/cgi-bin/draft/add']);
  const uploaded = requests[1];
  assert.equal(uploaded.type, 'image');
  assert.equal(uploaded.file.name, 'image.gif');
  assert.equal(uploaded.file.mime, 'image/gif');
  assert.deepEqual(uploaded.file.bytes, gif);
  const meta = await sharp(uploaded.file.bytes, { animated: true }).metadata();
  assert.equal(meta.pages, 2);
  assert.deepEqual(meta.delay, [120,240]);
  assert.equal(meta.loop, 3);
  assert.equal(requests[2].file.mime, 'image/png');
  assert.deepEqual(requests[2].file.bytes, png);
  const article = requests[3].body.articles[0];
  assert.equal(article.thumb_media_id, 'existing-cover');
  assert.equal(article.content.split('https://mmbiz.qpic.cn/mmbiz_gif/fixture/0?wx_fmt=gif').length - 1, 2);
  assert.ok(article.content.includes('https://mmbiz.qpic.cn/static.png'));
  assert.ok(!article.content.includes('gif-source'));
  assert.equal(draft.media_id, 'draft-with-gif');
  assert.equal(draft.failed_images, 0);
});

test('GIF above the permanent material size limit fails before making an upload request', async t => {
  const { client, requests } = await mockWeChat(t);
  const animation = await animatedGif();
  const gif = Buffer.concat([animation, Buffer.alloc((10 << 20) + 1 - animation.length)]);
  await assert.rejects(client.upload(dataURL(gif), false, signal()), /GIF.*10 MiB/);
  assert.deepEqual(requests, []);
});

test('GIF upload requires the permanent material ID and image URL', async t => {
  const gif = await animatedGif();
  for (const result of [{ media_id: 'gif-material' }, { url: 'https://mmbiz.qpic.cn/mmbiz_gif/fixture/0' }]) {
    const { client, requests } = await mockWeChat(t, result);
    await assert.rejects(client.upload(dataURL(gif), false, signal()), /微信未返回图片上传结果/);
    assert.deepEqual(requests.map(request => request.path), ['/cgi-bin/token', '/cgi-bin/material/add_material']);
    assert.equal(requests[1].file.mime, 'image/gif');
  }
});
