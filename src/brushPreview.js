import { Stroke } from './paint.js'
import { compose } from './layers.js'
import { findTip } from './brushes.js'

// Render with the same tip, absolute noise coordinates and layer compositing
// as a click. Only the neighborhood of the dab needs temporary pixel arrays.
export function previewDab(map, cfg, point) {
  if (
    cfg.tool !== 'Brush' ||
    (!findTip(cfg.tip).spacing && !cfg.randomize) ||
    !map.current.visible ||
    map.current.locked ||
    !map.current.opacity ||
    !cfg.opacity
  )
    return
  // A rotated drip can extend in any direction.
  const reach =
    Math.ceil(
      cfg.size * (cfg.tip === 'Leaks' ? 2.4 : cfg.tip === 'Rain' ? 1.5 : 1.15),
    ) + 2
  const x = Math.max(0, point.x - reach),
    y = Math.max(0, point.y - reach)
  const w = Math.min(map.w, point.x + reach + 1) - x
  const h = Math.min(map.h, point.y + reach + 1) - y
  if (w <= 0 || h <= 0) return
  function crop(src, channels) {
    if (!src) return
    const dst = new src.constructor(w * h * channels)
    const width = w * channels
    for (let row = 0; row < h; row++) {
      const start = ((y + row) * map.w + x) * channels
      dst.set(src.subarray(start, start + width), row * width)
    }
    return dst
  }
  const translate = (rect) => rect && { ...rect, x: rect.x - x, y: rect.y - y }
  const selection = translate(cfg.selection)
  if (selection?.mask) selection.mask = crop(selection.mask, 1)
  const layers = map.layers
    .filter((l) => l.visible && l.opacity)
    .map((l) => ({ ...l, data: crop(l.data, 4) }))
  const temp = {
    w,
    h,
    index: map.index,
    layers,
    offsetX: x,
    offsetY: y,
    data: layers.find((l) => l.id === map.active).data,
    merged: new Uint8ClampedArray(w * h * 4),
  }
  const stroke = new Stroke(temp, {
    ...cfg,
    selection,
    clip: translate(cfg.clip),
    focusMask: crop(cfg.focusMask, 1),
  })
  stroke.dab(stroke.path ? point : { x: point.x - x, y: point.y - y })
  if (!stroke.dirty) return
  compose(temp)
  return { x, y, w, h, data: temp.merged }
}

// Both views subscribe to one temporary canvas. Never write to the document's
// canvas, so history, autosave, export and the color sampler see only paint.
export function createBrushPreview() {
  const listeners = new Set()
  let canvas, last, next, frame
  function publish(image) {
    for (const draw of listeners) draw(image)
  }
  function clear() {
    if (frame) cancelAnimationFrame(frame)
    frame = next = null
    if (last) publish(null)
    last = null
  }
  function render() {
    frame = null
    const { map, cfg, p } = next
    next = null
    const patch = previewDab(map, cfg, p)
    if (!patch) return clear()
    canvas ??= document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    if (
      !last ||
      last.map !== map ||
      canvas.width !== map.w ||
      canvas.height !== map.h
    ) {
      canvas.width = map.w
      canvas.height = map.h
      ctx.drawImage(map.canvas, 0, 0)
    } else {
      const { x, y, w, h } = last.patch
      ctx.clearRect(x, y, w, h)
      ctx.drawImage(map.canvas, x, y, w, h, x, y, w, h)
    }
    ctx.putImageData(
      new ImageData(patch.data, patch.w, patch.h),
      patch.x,
      patch.y,
    )
    last = { map, p, patch }
    publish(canvas)
  }
  return {
    subscribe(draw) {
      listeners.add(draw)
      if (last) draw(canvas)
      return () => listeners.delete(draw)
    },
    show(map, cfg, p) {
      if (
        last?.map === map &&
        last.p.x === p.x &&
        last.p.y === p.y &&
        last.p.face === p.face
      ) {
        if (frame) cancelAnimationFrame(frame)
        frame = next = null
        return
      }
      next = { map, cfg, p }
      if (!frame) frame = requestAnimationFrame(render)
    },
    clear,
  }
}
