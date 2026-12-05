import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import plugin from '../dist/main.js'
import { normalizeChapterIcons } from '../dist/chapter-icons.js'

const png = async () => 'data:image/png;base64,' + (await sharp({ create: { width: 400, height: 200, channels: 4, background: { r: 22, g: 131, b: 109, alpha: 0.7 } } }).png().toBuffer()).toString('base64')

test('PNG icons retain transparency on square canvases and reject non-PNG bytes and duplicate IDs', async () => {
  const dataUrl = await png()
  const [icon] = await normalizeChapterIcons([{ id: 'cat', name: ' cat.png ', dataUrl }])
  const result = sharp(Buffer.from(icon.dataUrl.split(',')[1], 'base64'))
  assert.deepEqual([icon.width, icon.height, icon.name], [256, 256, 'cat.png'])
  assert.equal((await result.metadata()).hasAlpha, true)
  const { data, info } = await result.raw().toBuffer({ resolveWithObject: true })
  assert.equal(data[3], 0)
  assert.ok(data[(128 * info.width + 128) * info.channels + 3] > 0)
  await assert.rejects(normalizeChapterIcons([{ id: 'one', name: 'wrong.png', dataUrl: 'data:image/png;base64,ZmFrZQ==' }]), /PNG/)
  await assert.rejects(normalizeChapterIcons([{ id: 'one', name: 'one', dataUrl }, { id: 'one', name: 'two', dataUrl }]), /无效/)
  await assert.rejects(normalizeChapterIcons(Array.from({ length: 25 }, (_, id) => ({ id: String(id), name: 'one', dataUrl }))), /24/)
  await assert.rejects(normalizeChapterIcons([{ id: '../one', name: 'one', dataUrl }]), /无效/)
})

test('icon libraries persist across articles and plugin restarts, with chunked reads and conflict protection', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'blc-chapter-icons-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const commands = new Map()
  const context = { dataDir: directory, commands: { register: (id, handler) => commands.set(id, handler) } }
  let dispose = await plugin.activate(context)
  t.after(() => dispose())
  const initial = await commands.get('chapter.icons.read')({})
  assert.deepEqual(JSON.parse(initial.chunk), [])
  const dataUrl = await png()
  const transfer = value => commands.get('transfer.put')({ id: 'icons', index: 0, chunk: JSON.stringify(value) })
  transfer({ revision: initial.hash, icons: [{ id: 'cat', name: 'cat.png', dataUrl }] })
  await commands.get('chapter.icons.save')({ transferId: 'icons' })
  await dispose(); dispose = await plugin.activate(context)
  let text = '', hash = ''
  do {
    const part = await commands.get('chapter.icons.read')({ offset: text.length, limit: 40, hash })
    hash = part.hash; text += part.chunk
    if (text.length === part.total) break
  } while (true)
  assert.equal(JSON.parse(text)[0].id, 'cat')
  transfer({ revision: initial.hash, icons: [] })
  await assert.rejects(commands.get('chapter.icons.save')({ transferId: 'icons' }), /其他窗口/)
  await assert.rejects(commands.get('chapter.icons.read')({ offset: 1, hash: 'changed' }), /变更/)
  transfer({ revision: hash, icons: [] })
  await commands.get('chapter.icons.save')({ transferId: 'icons' })
  assert.deepEqual(JSON.parse((await commands.get('chapter.icons.read')({})).chunk), [])
})
