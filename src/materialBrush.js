import { names, rgb, Stroke } from './paint.js'
import { neutralColor } from './layers.js'
import { capture } from './session.js'

// All channels share the same UV coordinates. Only change resolution for
// blank channels. Hidden artwork and restore data must survive initialization.
function emptyMap(map) {
  const [r, g, b] = rgb(neutralColor(map.index))
  return map.layers.every(({ data }) => {
    for (let i = 0; i < data.length; i += 4) {
      if (
        data[i + 3] &&
        (data[i] !== r || data[i + 1] !== g || data[i + 2] !== b)
      )
        return false
    }
    return true
  })
}

function resizeEmpty(map, base) {
  const { w, h } = base
  function resize(data) {
    const src = new Uint32Array(data.buffer, data.byteOffset, data.length / 4)
    const pixels = new Uint32Array(w * h)
    for (let y = 0; y < h; y++) {
      const row = Math.floor(((y + 0.5) * map.h) / h) * map.w
      for (let x = 0; x < w; x++)
        pixels[y * w + x] = src[row + Math.floor(((x + 0.5) * map.w) / w)]
    }
    return new Uint8ClampedArray(pixels.buffer)
  }
  const layers = map.layers.map((l) => ({
    ...l,
    data: resize(l.data),
    original: resize(l.original),
  }))
  Object.assign(map, { w, h, layers })
}

function beginChannel(project, channel) {
  const { map, color } = channel,
    base = project.maps[0]
  if ((map.w !== base.w || map.h !== base.h) && emptyMap(map)) {
    channel.before = capture(project, map, 'reset')
    resizeEmpty(map, base)
  }
  channel.stroke = new Stroke(map, {
    tool: 'Brush',
    color,
    end: color,
    opacity: 100,
  })
  if (map.w < base.w || map.h < base.h)
    channel.cover = new Float32Array(map.w * map.h)
}

// Mirror the final coverage, after tip noise, rotation, UV clipping, focus,
// feathering and opacity. Material values do not inherit Base Color shading.
export function startStroke(project, map, cfg, options, colors) {
  if (!options?.enabled || map.index !== 0 || cfg.tool !== 'Brush')
    return new Stroke(map, cfg)
  const channels = project.maps
    .slice(1)
    .filter((m) => options[m.index])
    .map((m) => {
      if (!m.current.visible || m.current.locked)
        throw Error(
          'Show and unlock the active ' + names[m.index] + ' layer to paint',
        )
      return { map: m, color: colors[m.index][0] }
    })
  const primary = new Stroke(map, cfg)
  if (!channels.length) return primary
  primary.channels = channels
  primary.onPaint = (x, y, amount) => {
    for (const channel of channels) {
      if (!channel.stroke) beginChannel(project, channel)
      const { map: target, stroke, cover } = channel
      if (target.w === map.w && target.h === map.h) {
        stroke.paint(x, y, amount)
        continue
      }
      // Existing maps may have different dimensions. Transfer the texel's UV
      // footprint and use maximum coverage when several texels map to one.
      const sx = target.w / map.w,
        sy = target.h / map.h
      const x0 = Math.floor(x * sx),
        y0 = Math.floor(y * sy)
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx))
      const y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy))
      for (let v = y0; v < y1; v++)
        for (let u = x0; u < x1; u++) {
          const offset = v * target.w + u
          if (cover && cover[offset] >= amount) continue
          if (cover) cover[offset] = amount
          stroke.paint(u, v, amount)
        }
    }
  }
  return primary
}

export function updateStroke(stroke, final = false) {
  stroke.map.update(final ? undefined : stroke)
  for (const c of stroke.channels ?? []) {
    if (c.stroke?.dirty) c.map.update(final ? undefined : c.stroke)
  }
}

export function strokeEntry(stroke) {
  const patch = stroke.patch()
  if (!patch) return
  patch.layer = stroke.map.active
  if (stroke.channels) {
    patch.channels = stroke.channels.map(({ map, stroke, before }) => {
      if (before) return { map, type: 'reset', before }
      return { ...stroke.patch(), layer: map.active }
    })
    patch.bytes = patch.data.byteLength
    for (const c of patch.channels) {
      if (c.before) {
        for (const stack of [...c.before.stacks, c.map])
          for (const l of stack.layers)
            patch.bytes += l.data.byteLength + l.original.byteLength
      } else patch.bytes += c.data.byteLength
    }
  }
  return patch
}
