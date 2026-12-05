// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { useSystemFonts } from './use-system-fonts'

const api = vi.hoisted(() => ({ listSystemFonts: vi.fn(), readFavoriteFonts: vi.fn(), saveFavoriteFonts: vi.fn() }))
vi.mock('../../../bridge/publishing-api', () => ({ publishingApi: api }))
let current: ReturnType<typeof useSystemFonts>
function Harness() { current = useSystemFonts(true); return null }
const container = document.createElement('div')
let root: ReturnType<typeof createRoot>
async function mount() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  document.body.append(container)
  root = createRoot(container)
  await act(async () => { root.render(<Harness />) })
}
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.resetAllMocks() })

it('normalizes the installed list and persists favorite selections', async () => {
  api.listSystemFonts.mockResolvedValue(['Arial', '宋体', 'Arial'])
  api.readFavoriteFonts.mockResolvedValue(['Arial'])
  api.saveFavoriteFonts.mockResolvedValue(undefined)
  await mount()
  expect(current!.ready).toBe(true)
  expect(current!.fonts).toHaveLength(2)
  expect(current!.favorites).toEqual(['Arial'])
  await act(async () => { await current!.toggleFavorite('宋体') })
  expect(api.saveFavoriteFonts).toHaveBeenCalledWith(expect.arrayContaining(['Arial', '宋体']))
  expect(current!.favorites).toContain('宋体')
})

it('reports a missing host method and recovers when the font list is reloaded', async () => {
  api.listSystemFonts.mockImplementationOnce(() => { throw Error('字体接口不可用') }).mockResolvedValue(['宋体'])
  api.readFavoriteFonts.mockResolvedValue([])
  await mount()
  expect(current!.ready).toBe(true)
  expect(current!.loading).toBe(false)
  expect(current!.error).toBe('字体接口不可用')
  await act(async () => { current!.reload() })
  expect(current!.fonts).toEqual(['宋体'])
  expect(current!.error).toBe('')
})
