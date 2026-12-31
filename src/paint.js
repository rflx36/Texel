import { findTip, TipPath, brushVariation } from './brushes.js'

export const names = ['Base Color', 'Normal', 'Roughness', 'Metallic']
export const suffix = ['BaseColor', 'NormalGL', 'Roughness', 'Metalness']
export const defaults = ['#bfc0c0', '#8080ff', '#bfbfbf', '#000000']
export const clamp = (v, l = 0, h = 1) => Math.max(l, Math.min(v, h))
export const hex = (rgb) =>
  '#' +
  Array.from(rgb)
    .slice(0, 3)
    .map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0'))
    .join('')
export const rgb = (s) =>
  s
    .slice(1)
    .match(/../g)
    .map((v) => parseInt(v, 16))
export const gray = (x) => hex([x, x, x])
export function hsv(c) {
  let [r, g, b] = rgb(c).map((x) => x / 255),
    v = Math.max(r, g, b),
    d = v - Math.min(r, g, b)
  return [
    d
      ? 60 *
        ((v === r
          ? (g - b) / d + 6
          : v === g
            ? (b - r) / d + 2
            : (r - g) / d + 4) %
          6)
      : 0,
    v ? d / v : 0,
    v,
  ]
}
export function fromHSV(h, s, v) {
  return hex(
    [5, 3, 1].map((n) => {
      const k = (n + h / 60) % 6
      return 255 * v * (1 - s * Math.max(0, Math.min(k, 4 - k, 1)))
    }),
  )
}

// Use the same hue and value steps as the color panel's shade ramp.
export function shade(value, offset) {
  const [h, s, v] = hsv(value)
  const t = Math.abs(offset) / 9
  return offset < 0
    ? fromHSV((h - 15 * t + 360) % 360, s + (1 - s) * s * t, v * (1 - t))
    : fromHSV((h + 10 * t) % 360, s * (1 - t), v + (1 - v) * t)
}

function strokeColor(color, offset, intensity) {
  const base = rgb(color)
  if (!offset || !intensity) return base
  const target = rgb(shade(color, offset))
  return base.map((v, i) => v + ((target[i] - v) * intensity) / 100)
}

export function normal(x, y) {
  const len = Math.max(1, Math.hypot(x, y))
  return hex(
    [x / len, y / len, Math.sqrt(Math.max(0, 1 - x * x - y * y))].map(
      (n) => 127.5 * (n + 1),
    ),
  )
}
export function normalize(data) {
  let x = data[0] - 127.5,
    y = data[1] - 127.5,
    z = data[2] - 127.5
  const scale = 127.5 / (Math.hypot(x, y, z) || 1)
  data[0] = x * scale + 127.5
  data[1] = y * scale + 127.5
  data[2] = z * scale + 127.5
  return data
}
export function stats(data) {
  const dense = data.length > 4 * 1024 * 1024
  const count = dense ? new Uint32Array(1 << 24) : new Map()
  let unique = 0
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue
    let key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2]
    if (dense) count[key]++
    else count.set(key, (count.get(key) || 0) + 1)
  }
  let common = []
  function add(key, n) {
    unique++
    if (common.length < 16 || n > common[15][1]) {
      common.push([key, n])
      common.sort((a, b) => b[1] - a[1])
      common.length = Math.min(16, common.length)
    }
  }
  if (dense) {
    for (let k = 0; k < count.length; k++) if (count[k]) add(k, count[k])
  } else count.forEach((n, k) => add(k, n))
  return {
    unique,
    bits: unique ? Math.max(1, Math.ceil(Math.log2(unique))) : 0,
    palette: common.map(([v]) => '#' + v.toString(16).padStart(6, '0')),
  }
}
export const rectangle = (a, b) => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  w: Math.abs(a.x - b.x) + 1,
  h: Math.abs(a.y - b.y) + 1,
})
export const inside = (p, x, y) =>
  !p || (x >= p.x && x < p.x + p.w && y >= p.y && y < p.y + p.h)
export class Stroke {
  constructor(map, settings) {
    this.map = map
    this.cfg = settings
    this.before = map.data.slice()
    const variation = brushVariation(settings)
    this.angle = variation.angle
    this.cos = variation.cos
    this.sin = variation.sin
    this.a = strokeColor(
      settings.color,
      variation.shade,
      settings.shadeIntensity,
    )
    this.b = strokeColor(settings.end, variation.shade, settings.shadeIntensity)
    this.area = settings.selection || { x: 0, y: 0, w: map.w, h: map.h }
    this.dirty = false
    this.left = map.w
    this.top = map.h
    this.right = 0
    this.bottom = 0
    const tip = findTip(settings.tip)
    if (settings.tool === 'Brush' && tip.spacing)
      this.path = new TipPath(this, tip)
  }
  paint(x, y, amount = 1, t = 0) {
    const { map: m, cfg: s } = this
    if (
      !inside(this.area, x, y) ||
      !inside(s.clip, x, y) ||
      x < 0 ||
      y < 0 ||
      x >= m.w ||
      y >= m.h
    )
      return
    const i = (m.w * y + x) * 4,
      d = m.data,
      b = this.before
    if (s.focusMask && !s.focusMask[i / 4]) return
    let k = (amount * s.opacity) / 100
    if (s.selection?.mask) k *= s.selection.mask[i / 4] / 255
    if (!k) return
    if (s.tool === 'Eraser') {
      if (s.erase === 'Restore') {
        for (let n = 0; n < 4; n++)
          d[i + n] = b[i + n] + k * (m.original[i + n] - b[i + n])
      } else d[i + 3] = b[i + 3] * (1 - k)
    } else {
      const alpha = k + ((1 - k) * b[i + 3]) / 255
      for (let n = 0; n < 3; n++) {
        let c = this.a[n] + t * (this.b[n] - this.a[n])
        d[i + n] = b[i + n] + ((c - b[i + n]) * k) / alpha
      }
      if (m.index === 1) normalize(d.subarray(i, i + 3))
      d[i + 3] = 255 * alpha
    }
    this.onPaint?.(x, y, k)
    this.dirty = true
    this.left = Math.min(x, this.left)
    this.right = Math.max(x, this.right)
    this.top = Math.min(y, this.top)
    this.bottom = Math.max(y, this.bottom)
  }
  dab(p) {
    if (this.path) return this.path.start(p)
    let { size, hardness, shape } = this.cfg
    const r = size / 2,
      off = size % 2 === 0 ? 0.5 : 0
    const extent =
      shape === 'Square' ? r * (Math.abs(this.cos) + Math.abs(this.sin)) : r
    this.cover ??= new Uint8Array(this.map.w * this.map.h)
    for (
      let y = Math.max(0, Math.ceil(p.y - off - extent));
      y < Math.min(this.map.h, Math.ceil(p.y - off + extent));
      y++
    )
      for (
        let x = Math.max(0, Math.ceil(p.x - off - extent));
        x < Math.min(this.map.w, Math.ceil(p.x - off + extent));
        x++
      ) {
        const dx = x - p.x + off,
          dy = y - p.y + off
        const d =
          (shape === 'Square'
            ? Math.max(
                Math.abs(dx * this.cos + dy * this.sin),
                Math.abs(dy * this.cos - dx * this.sin),
              )
            : Math.hypot(dx, dy)) / r
        if (d >= 1) continue
        const alpha =
          hardness === 100 ? 1 : clamp((1 - d) / (1 - hardness / 100))
        const k = Math.ceil(255 * (this.cfg.gradientBrush ? 1 - d : alpha))
        let i = y * this.map.w + x
        if (this.cover[i] < k) {
          this.cover[i] = k
          this.paint(x, y, alpha, this.cfg.gradientBrush ? d : 0)
        }
      }
  }
  line(a, b) {
    if (this.path) return this.path.line(a, b)
    let n = Math.max(
      1,
      Math.ceil(
        Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) /
          Math.max(1, this.cfg.size / 6),
      ),
    )
    for (let i = 1; i <= n; i++)
      this.dab({
        x: Math.round(a.x + ((b.x - a.x) * i) / n),
        y: Math.round(a.y + ((b.y - a.y) * i) / n),
      })
  }
  gradient(a, b) {
    const { x, y, w, h } = this.area
    let dx = b.x - a.x,
      dy = b.y - a.y,
      length = dx * dx + dy * dy
    if (!length) return
    for (let j = y; j < y + h; j++)
      for (let i = x; i < x + w; i++) {
        let t =
          this.cfg.gradient === 'Radial'
            ? Math.hypot(i - a.x, j - a.y) / Math.sqrt(length)
            : ((i - a.x) * dx + (j - a.y) * dy) / length
        this.paint(i, j, 1, clamp(t))
      }
  }
  fill(p) {
    const { w, h } = this.map,
      { tolerance, contiguous } = this.cfg
    const start = p.y * w + p.x,
      d = this.before
    const matches = (i) => {
      for (let j = 0; j < 4; j++)
        if (Math.abs(d[i * 4 + j] - d[start * 4 + j]) > tolerance) return false
      return true
    }
    if (!contiguous) {
      for (let i = 0; i < w * h; i++)
        if (matches(i)) this.paint(i % w, Math.floor(i / w))
      return
    }
    const queue = new Uint32Array(w * h),
      seen = new Uint8Array(w * h)
    let n = 0
    function push(i) {
      if (!seen[i]) {
        seen[i] = 1
        queue[n++] = i
      }
    }
    push(start)
    while (n) {
      const i = queue[--n],
        x = i % w,
        y = Math.floor(i / w)
      if (
        !inside(this.area, x, y) ||
        !inside(this.cfg.clip, x, y) ||
        (this.cfg.selection?.mask && !this.cfg.selection.mask[i]) ||
        (this.cfg.focusMask && !this.cfg.focusMask[i]) ||
        !matches(i)
      )
        continue
      this.paint(x, y)
      if (x > 0) push(i - 1)
      if (x < w - 1) push(i + 1)
      if (y > 0) push(i - w)
      if (y < h - 1) push(i + w)
    }
  }
  patch() {
    if (!this.dirty) return
    let w = this.right - this.left + 1,
      h = this.bottom - this.top + 1
    let data = new Uint8ClampedArray(w * h * 4)
    for (let y = 0; y < h; y++) {
      let i = ((y + this.top) * this.map.w + this.left) * 4
      data.set(this.before.subarray(i, i + 4 * w), y * w * 4)
    }
    return { x: this.left, y: this.top, w, h, data, map: this.map }
  }
}
export function swap(p) {
  const { map: m, x, y, w, h, data } = p
  for (let j = 0; j < h; j++) {
    let i = ((y + j) * m.w + x) * 4,
      a = m.data.slice(i, i + w * 4)
    m.data.set(data.subarray(j * w * 4, (j + 1) * w * 4), i)
    data.set(a, j * w * 4)
  }
}
