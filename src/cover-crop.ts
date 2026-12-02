export const COVER_ASPECTS = { '2.35_1': 2.35, '1_1': 1 } as const
export type CoverRatio = keyof typeof COVER_ASPECTS
export const COVER_RATIOS = Object.keys(COVER_ASPECTS) as readonly CoverRatio[]
export type CoverRotation = 0 | 90 | 180 | 270
export type CoverFraming = { x: number; y: number; zoom: number }
export type CoverCrop = { ratio: CoverRatio; x1: number; y1: number; x2: number; y2: number }
export type CoverFramings = Partial<Record<CoverRatio, CoverFraming>>
export type CoverCorner = readonly [-1 | 1, -1 | 1]
export const DEFAULT_COVER_FRAMING: CoverFraming = { x: 0.5, y: 0.5, zoom: 1 }

const MAX_COVER_ZOOM = 3
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export function orientCoverSize(width: number, height: number, rotation: CoverRotation) {
  return rotation === 90 || rotation === 270 ? { width: height, height: width } : { width, height }
}

export function rotateCoverFraming(framing: CoverFramings, width: number, height: number): CoverFramings {
  const rotated: CoverFramings = {}
  for (const ratio of COVER_RATIOS) {
    const value = framing[ratio]
    if (!value) continue
    const { x1, x2, y1, y2 } = fitCoverCrop(ratio, width, height, value)
    rotated[ratio] = { zoom: value.zoom, x: 1 - (y1 + y2) / 2, y: (x1 + x2) / 2 }
  }
  return rotated
}

/** Coordinates are fractions of the original image, in its displayed orientation. */
export function fitCoverCrop(ratio: CoverRatio, width: number, height: number, framing = DEFAULT_COVER_FRAMING): CoverCrop {
  const aspect = width / height
  const target = COVER_ASPECTS[ratio]
  if (!Object.hasOwn(COVER_ASPECTS, ratio) || !Number.isFinite(aspect) || width <= 0 || height <= 0) throw Error('封面尺寸或比例无效')
  const zoom = Number.isFinite(framing.zoom) ? clamp(framing.zoom, 1, MAX_COVER_ZOOM) : 1
  const cropWidth = Math.min(1, target / aspect) / zoom
  const cropHeight = Math.min(1, aspect / target) / zoom
  const x1 = clamp((Number.isFinite(framing.x) ? framing.x : 0.5) - cropWidth / 2, 0, 1 - cropWidth)
  const y1 = clamp((Number.isFinite(framing.y) ? framing.y : 0.5) - cropHeight / 2, 0, 1 - cropHeight)
  return { ratio, x1, y1, x2: Math.min(1, x1 + cropWidth), y2: Math.min(1, y1 + cropHeight) }
}

/** Move one corner along the crop diagonal, keeping the opposite corner fixed. */
export function resizeCoverFraming(
  crop: CoverCrop, zoom: number, image: { width: number; height: number }, corner: CoverCorner, dx: number, dy: number,
): CoverFraming {
  const [horizontal, vertical] = corner
  const width = crop.x2 - crop.x1
  const height = crop.y2 - crop.y1
  const anchorX = horizontal > 0 ? crop.x1 : crop.x2
  const anchorY = vertical > 0 ? crop.y1 : crop.y2
  const availableWidth = horizontal > 0 ? 1 - anchorX : anchorX
  const availableHeight = vertical > 0 ? 1 - anchorY : anchorY
  const pixelWidth = width * image.width
  const pixelHeight = height * image.height
  const projection = (horizontal * dx * pixelWidth + vertical * dy * pixelHeight) /
    (pixelWidth ** 2 + pixelHeight ** 2)
  const startZoom = Number.isFinite(zoom) ? clamp(zoom, 1, MAX_COVER_ZOOM) : 1
  const factor = clamp(1 + projection, startZoom / MAX_COVER_ZOOM,
    Math.min(startZoom, availableWidth / width, availableHeight / height))
  return {
    x: anchorX + horizontal * width * factor / 2,
    y: anchorY + vertical * height * factor / 2,
    zoom: startZoom / factor,
  }
}
