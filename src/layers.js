import { paddingSources } from './packing.js'
import { defaults, rgb, stats, normalize } from './paint.js'

let serial = 0
export function layer(
  name,
  data,
  original = new Uint8ClampedArray(data.length),
) {
  return {
    id: ++serial,
    name,
    data,
    original,
    opacity: 100,
    visible: true,
    blend: 'Normal',
    locked: false,
  }
}
export function neutralColor(index, creator) {
  return index === 0 && creator ? '#000000' : defaults[index]
}
export function solid(w, h, index, creator = true) {
  const pixels = new Uint8ClampedArray(w * h * 4)
  const [r, g, b] = rgb(neutralColor(index, creator))
  new Uint32Array(pixels.buffer).fill((255 << 24) | (b << 16) | (g << 8) | r)
  return pixels
}
export function resetMap(project, map) {
  const { w, h } = project.maps[0]
  const pixels = solid(w, h, map.index, !!project.creator)
  const base = layer('Background', pixels, pixels.slice())
  // Keep the canvas and texture bound to the material. Undo owns the old stack.
  Object.assign(map, { w, h, layers: [base], active: base.id })
}
export function compose(m, part) {
  const { w, h, layers, merged } = m
  const x0 = part?.dirty ? part.left : 0,
    x1 = part?.dirty ? part.right + 1 : w
  const y0 = part?.dirty ? part.top : 0,
    y1 = part?.dirty ? part.bottom + 1 : h
  const visible = layers.filter((l) => l.visible && l.opacity)
  if (visible.length === 1 && visible[0].opacity === 100) {
    const d = visible[0].data
    if (x0 === 0 && x1 === w)
      merged.set(d.subarray(y0 * w * 4, y1 * w * 4), y0 * w * 4)
    else
      for (let y = y0; y < y1; y++)
        merged.set(
          d.subarray((y * w + x0) * 4, (y * w + x1) * 4),
          (y * w + x0) * 4,
        )
    return
  }
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * 4
      let a = 0
      merged.fill(0, i, i + 4)
      for (const l of visible) {
        const d = l.data,
          k = (d[i + 3] * l.opacity) / 25500
        if (!k) continue
        const next = k + a * (1 - k)
        for (let j = i; j < i + 3; j++) {
          const base = merged[j],
            src = d[j]
          const mix =
            l.blend === 'Multiply'
              ? (base * src) / 255
              : l.blend === 'Screen'
                ? 255 - ((255 - base) * (255 - src)) / 255
                : l.blend === 'Overlay'
                  ? base < 128
                    ? (2 * base * src) / 255
                    : 255 - (2 * (255 - base) * (255 - src)) / 255
                  : src
          merged[j] =
            ((1 - k) * a * base + k * ((1 - a) * src + a * mix)) / next
        }
        a = next
      }
      if (m.index === 1 && a) normalize(merged.subarray(i, i + 3))
      merged[i + 3] = a * 255
    }
}
// Channels at the same resolution use the same UV-to-margin lookup.
export function refreshPadding(project, padding) {
  const plans = new Map()
  let changed = false
  for (const m of project.maps) {
    const key = m.w + '/' + m.h
    if (!plans.has(key)) plans.set(key, paddingSources(project, m, padding))
    const sources = plans.get(key)
    if (!sources && !m.paddingSources) continue
    m.paddingSources = sources
    m.paddingRadius = padding
    m.update()
    changed = true
  }
  return changed
}

function extendEdges(m, part) {
  const { w, h, paddingRadius: radius, paddingSources: sources, merged } = m
  if (!sources) return part
  const dirty = part?.dirty
  const left = dirty ? Math.max(0, part.left - radius) : 0
  const right = dirty ? Math.min(w - 1, part.right + radius) : w - 1
  const top = dirty ? Math.max(0, part.top - radius) : 0
  const bottom = dirty ? Math.min(h - 1, part.bottom + radius) : h - 1
  const pixels = new Uint32Array(merged.buffer, merged.byteOffset, w * h)
  for (let y = top; y <= bottom; y++)
    for (let i = y * w + left; i <= y * w + right; i++)
      if (sources[i] > 0) pixels[i] = pixels[sources[i] - 1]
  return dirty ? { dirty, left, right, top, bottom } : null
}

export function installStack(m, pixels) {
  const ctx = m.canvas.getContext('2d')
  let image = pixels
  m.layers = [layer('Background', pixels.data.slice(), pixels.data.slice())]
  m.active = m.layers[0].id
  m.merged = pixels.data
  Object.defineProperties(m, {
    current: {
      get() {
        return this.layers.find((l) => l.id === this.active) || this.layers[0]
      },
    },
    data: {
      get() {
        return this.current.data
      },
    },
    original: {
      get() {
        return this.current.original
      },
    },
  })
  m.update = function (part) {
    if (image.width !== m.w || image.height !== m.h) {
      m.paddingSources = null
      m.texture.dispose()
      m.canvas.width = m.w
      m.canvas.height = m.h
      image = ctx.createImageData(m.w, m.h)
      m.merged = image.data
      part = null
    }
    compose(m, part)
    part = extendEdges(m, part)
    if (part?.dirty)
      ctx.putImageData(
        image,
        0,
        0,
        part.left,
        part.top,
        part.right - part.left + 1,
        part.bottom - part.top + 1,
      )
    else {
      ctx.putImageData(image, 0, 0)
      m.stats = stats(m.merged)
    }
    m.texture.needsUpdate = true
  }
  return m
}
export function editLayer(m, action, id, changes) {
  const at = m.layers.findIndex((l) => l.id === id),
    l = m.layers[at]
  const stack = m.layers.slice()
  let active = m.active
  if (action === 'add' || action === 'duplicate') {
    const fresh =
      action === 'add'
        ? layer('Layer ' + stack.length, new Uint8ClampedArray(m.w * m.h * 4))
        : {
            ...l,
            ...layer(l.name + ' copy', l.data.slice(), l.original.slice()),
            blend: l.blend,
            opacity: l.opacity,
          }
    stack.splice(at + 1, 0, fresh)
    active = fresh.id
  } else if (action === 'delete' && stack.length > 1) {
    stack.splice(at, 1)
    if (active === id) active = stack[Math.max(0, at - 1)].id
  } else if (action === 'up' || action === 'down') {
    const i = at + (action === 'up' ? 1 : -1)
    if (i < 0 || i >= stack.length) return
    ;[stack[at], stack[i]] = [stack[i], stack[at]]
  } else if (action === 'merge' && at > 0) {
    // Bake the visible pair without touching lower layers.
    const pair = stack.slice(at - 1, at + 1),
      merged = new Uint8ClampedArray(l.data.length)
    compose({ layers: pair, merged, w: m.w, h: m.h, index: m.index })
    const flat = layer(pair[0].name, merged, pair[0].original.slice())
    active = flat.id
    stack.splice(at - 1, 2, flat)
  } else if (action === 'change') stack[at] = { ...l, ...changes }
  else return
  m.layers = stack
  m.active = active
}
