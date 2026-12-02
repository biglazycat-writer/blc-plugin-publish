import { useId, useRef, useState, type PointerEvent } from 'react'
import { Eye, RotateCw, Undo2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { COVER_ASPECTS, DEFAULT_COVER_FRAMING, fitCoverCrop, orientCoverSize, resizeCoverFraming, type CoverCorner, type CoverCrop, type CoverFraming, type CoverRatio, type CoverRotation } from '../../../../cover-crop'

type CoverImageProps = { src: string; alt: string; crop?: CoverCrop; aspect?: number; rotation?: CoverRotation }

export function WeChatCoverImage({ src, alt, crop, aspect, rotation = 0 }: CoverImageProps) {
  if (!aspect) return <img src={src} alt={alt} referrerPolicy="no-referrer" draggable={false} />
  const width = crop ? crop.x2 - crop.x1 : 1
  const height = crop ? crop.y2 - crop.y1 : 1
  const swapped = rotation === 90 || rotation === 270
  return <span className="coverImageLayer" style={{
    width: `${100 / width}%`, height: `${100 / height}%`,
    left: `${-100 * (crop?.x1 ?? 0) / width}%`, top: `${-100 * (crop?.y1 ?? 0) / height}%`,
  }}>
    <img src={src} alt={alt} referrerPolicy="no-referrer" draggable={false} style={{
      width: swapped ? `${100 / aspect}%` : '100%',
      height: swapped ? `${100 * aspect}%` : '100%',
      transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
    }} />
  </span>
}

type Props = {
  src: string
  name: string
  width: number
  height: number
  ratio: CoverRatio
  rotation: CoverRotation
  framing?: CoverFraming
  onFraming: (value: CoverFraming) => void
  onRotate: () => void
}

const arrowOffsets: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
}

const corners = [
  { position: 'nw', offset: [-1, -1], label: 'wechatPublish.cropTopLeft' },
  { position: 'ne', offset: [1, -1], label: 'wechatPublish.cropTopRight' },
  { position: 'sw', offset: [-1, 1], label: 'wechatPublish.cropBottomLeft' },
  { position: 'se', offset: [1, 1], label: 'wechatPublish.cropBottomRight' },
] as const

export function WeChatCoverCropper({ src, name, width, height, ratio, rotation, framing, onFraming, onRotate }: Props) {
  const { t } = useTranslation('writing')
  const hint = useId()
  const image = useRef<HTMLDivElement>(null)
  const [preview, setPreview] = useState(false)
  const drag = useRef<{ pointer: number; left: number; top: number; bounds: DOMRect; crop: CoverCrop; center: CoverFraming; corner?: CoverCorner } | null>(null)
  const size = orientCoverSize(width, height, rotation)
  const aspect = size.width / size.height
  const crop = fitCoverCrop(ratio, size.width, size.height, framing)
  const cropWidth = crop.x2 - crop.x1
  const cropHeight = crop.y2 - crop.y1
  const center = { x: (crop.x1 + crop.x2) / 2, y: (crop.y1 + crop.y2) / 2, zoom: framing?.zoom ?? 1 }
  const move = (x: number, y: number) => onFraming({
    ...center,
    x: Math.max(cropWidth / 2, Math.min(1 - cropWidth / 2, x)),
    y: Math.max(cropHeight / 2, Math.min(1 - cropHeight / 2, y)),
  })
  const startDrag = (event: PointerEvent<HTMLButtonElement>, corner?: CoverCorner) => {
    if (event.button !== 0 || drag.current || !image.current) return
    const bounds = image.current.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return
    drag.current = { pointer: event.pointerId, left: event.clientX, top: event.clientY, bounds, crop, center, corner }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const dragEvents = {
    onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
      const start = drag.current
      if (!start || start.pointer !== event.pointerId) return
      const dx = event.clientX - start.left
      const dy = event.clientY - start.top
      if (start.corner) onFraming(resizeCoverFraming(start.crop, start.center.zoom, start.bounds, start.corner, dx, dy))
      else move(start.center.x + dx / start.bounds.width, start.center.y + dy / start.bounds.height)
    },
    onLostPointerCapture: (event: PointerEvent<HTMLButtonElement>) => {
      if (drag.current?.pointer === event.pointerId) drag.current = null
    },
  }
  const stageAspect = preview ? COVER_ASPECTS[ratio] : aspect
  return <>
    <div className="coverEditTools">
      <button type="button" className="lbBtn" onClick={onRotate}><RotateCw size={15} />{t('wechatPublish.rotateCover')}</button>
      <button type="button" className="lbBtn" onClick={() => onFraming(DEFAULT_COVER_FRAMING)}><Undo2 size={15} />{t('wechatPublish.resetCrop')}</button>
      <button type="button" className="lbBtn coverEditPreviewToggle" aria-pressed={preview} onClick={() => setPreview(value => !value)}>
        <Eye size={15} />{t(preview ? 'wechatPublish.backToCrop' : 'wechatPublish.coverPreview')}
      </button>
    </div>
    {!preview && <p id={hint} className="coverEditInstruction">{t('wechatPublish.cropInstruction')}</p>}
    <div className="coverEditStage">
      <div ref={image} className="coverEditImage" data-preview={preview} style={{ width: `min(100cqw, ${100 * stageAspect}cqh)`, aspectRatio: stageAspect }}>
        <WeChatCoverImage src={src} alt={preview ? t('wechatPublish.coverPreview') : name}
          crop={preview ? crop : undefined} aspect={aspect} rotation={rotation} />
        {!preview && <div className="coverEditFrame"
          style={{ left: `${crop.x1 * 100}%`, top: `${crop.y1 * 100}%`, width: `${cropWidth * 100}%`, height: `${cropHeight * 100}%` }}>
          <button type="button" className="coverEditSelection" aria-label={t('wechatPublish.cropSelection')} aria-describedby={hint}
            onKeyDown={event => {
              const offset = arrowOffsets[event.key]
              if (!offset) return
              event.preventDefault()
              const step = event.shiftKey ? 0.05 : 0.01
              move(center.x + offset[0] * step, center.y + offset[1] * step)
            }}
            onPointerDown={startDrag}
            {...dragEvents} />
          {corners.map(({ position, offset, label }) => <button type="button" key={position} className="coverEditHandle"
            data-corner={position} aria-label={t(label)} aria-describedby={hint}
            onPointerDown={event => startDrag(event, offset)}
            onKeyDown={event => {
              const direction = arrowOffsets[event.key]
              const bounds = image.current?.getBoundingClientRect()
              if (!direction || !bounds?.width || !bounds.height) return
              event.preventDefault()
              const step = event.shiftKey ? 12 : 4
              onFraming(resizeCoverFraming(crop, center.zoom, bounds, offset, direction[0] * step, direction[1] * step))
            }}
            {...dragEvents} />)}
        </div>}
      </div>
    </div>
  </>
}
