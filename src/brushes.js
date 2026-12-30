// Original procedural tips. Distance along the UV stroke, rather than
// pointer event frequency, drives spacing and the phase of each mark.
export const tips = [
  ['Basic Hard', 'Basic', 4, 100, 0, 'Solid edge for precise texel painting.'],
  ['Basic Soft', 'Basic', 24, 0, 0, 'Feathered edges for blending tones.'],
  ['Dirt', 'Surface', 32, 78, 0.19, 'Scattered grains and clumps.'],
  [
    'Mold',
    'Surface',
    36,
    46,
    0.34,
    'Soft colonies with dark rims and small spores.',
  ],
  ['Grunge', 'Surface', 36, 72, 0.21, 'Broken pigment and worn streaks.'],
  [
    'Dynamic Stroke',
    'Dynamic',
    26,
    82,
    0.05,
    'A flowing ribbon that bends with your stroke.',
  ],
  [
    'Stitch',
    'Dynamic',
    18,
    90,
    0.82,
    'Evenly spaced thread following your path.',
  ],
  ['Leaks', 'Particles', 32, 68, 0.45, 'Pooling drops with winding trails.'],
  ['Rain', 'Particles', 32, 68, 0.32, 'Windblown streaks of varying lengths.'],
  [
    'Fracture',
    'Particles',
    36,
    94,
    0.44,
    'Jagged cracks with branching edges.',
  ],
].map(([name, category, size, hardness, spacing, description]) => ({
  name,
  category,
  size,
  hardness,
  spacing,
  description,
}))

export function findTip(name) {
  return tips.find((t) => t.name === name) || tips[0]
}

function randomSource(seed) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0
    return s / 4294967296
  }
}
function grain(x, y, seed) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + seed
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}

// Sample one variation for the entire gesture. Independent noise streams
// keep the procedural pattern unchanged when adjusting either offset.
export function brushVariation(cfg) {
  const brush = cfg.tool === 'Brush'
  const random = brush && cfg.randomize
  const seed = cfg.seed ?? (random ? Math.floor(Math.random() * 2147483647) : 0)
  const range = random ? cfg.rotationOffset || 0 : 0
  const steps = random ? cfg.shadeOffset || 0 : 0
  const offset = Math.floor(grain(19, 17, seed) * (2 * range + 1)) - range
  const shade = Math.floor(grain(47, 23, seed) * (2 * steps + 1)) - steps
  const angle = ((brush ? cfg.rotation || 0 : 0) + offset + 360) % 360
  const radians = (angle * Math.PI) / 180
  // Avoid rounding a boundary pixel to its neighbor at quarter turns.
  const cos = angle % 90 ? Math.cos(radians) : Math.round(Math.cos(radians))
  const sin = angle % 90 ? Math.sin(radians) : Math.round(Math.sin(radians))
  return { angle, cos, sin, shade }
}

export class TipPath {
  constructor(stroke, tip) {
    this.stroke = stroke
    this.tip = tip
    this.seed = stroke.cfg.seed ?? Math.floor(Math.random() * 2147483647)
    this.rand = randomSource(this.seed)
    this.step = Math.max(1, stroke.cfg.size * tip.spacing)
    this.cover = new Uint8Array(stroke.map.w * stroke.map.h)
  }
  start(p) {
    this.next = this.step
    this.distance = 0
    this.mark(p.x, p.y, 1, 0)
  }
  line(a, b) {
    const dx = b.x - a.x,
      dy = b.y - a.y,
      d = Math.hypot(dx, dy)
    if (!d) return
    for (; this.next <= d; this.next += this.step) {
      this.distance += this.step
      this.mark(
        a.x + (dx * this.next) / d,
        a.y + (dy * this.next) / d,
        dx / d,
        dy / d,
      )
    }
    this.next -= d
  }
  mark(cx, cy, ux, uy) {
    const { stroke, rand, seed } = this
    const { cfg, map } = stroke
    const size = cfg.size,
      r = size / 2,
      soft = 1 - cfg.hardness / 100
    const name = this.tip.name
    const square = cfg.shape === 'Square'
    const { cos, sin } = stroke
    const extent = square ? Math.abs(cos) + Math.abs(sin) : 1
    const ink = (x, y, d, opacity = 1) => {
      // Cropped hover previews still generate noise in atlas coordinates.
      x -= map.offsetX ?? 0
      y -= map.offsetY ?? 0
      if (x < 0 || y < 0 || x >= map.w || y >= map.h || d >= 1) return
      const t = Math.min(1, d)
      const amount = opacity * (soft ? Math.min(1, (1 - d) / soft) : 1)
      const k = Math.ceil(amount * 255),
        i = y * map.w + x
      if (k <= this.cover[i]) return
      this.cover[i] = k
      stroke.paint(x, y, amount, cfg.gradientBrush ? t : 0)
    }
    const metric = (x, y) =>
      square ? Math.max(Math.abs(x), Math.abs(y)) : Math.hypot(x, y)
    // Small elements still leave one pixel even on a low-resolution atlas.
    const dot = (x, y, radius, power = 1, ring = false) => {
      // Rotate the element center, then inverse-sample its footprint.
      // This leaves no holes at oblique angles.
      if (stroke.angle) {
        const dx = x - cx,
          dy = y - cy
        x = cx + dx * cos - dy * sin
        y = cy + dx * sin + dy * cos
      }
      if (radius < 0.85) {
        ink(Math.round(x), Math.round(y), 0, power * (1 - soft * 0.35))
        return
      }
      const reach = radius * extent
      for (let j = Math.ceil(y - reach); j <= y + reach; j++)
        for (let i = Math.ceil(x - reach); i <= x + reach; i++) {
          const dx = i - x,
            dy = j - y
          const d = metric(dx * cos + dy * sin, dy * cos - dx * sin) / radius
          if (d >= 1) continue
          const strength = ring
            ? (0.32 + 0.68 * Math.exp(-35 * (d - 0.68) ** 2)) *
              (0.55 +
                0.45 *
                  grain(
                    Math.round(cx + (i - cx) * cos + (j - cy) * sin),
                    Math.round(cy + (j - cy) * cos - (i - cx) * sin),
                    seed,
                  ))
            : 1
          ink(i, j, d, power * strength)
        }
    }
    const segment = (x, y, tx, ty, radius, power = 1) => {
      const n = Math.max(
        1,
        Math.ceil(Math.hypot(tx - x, ty - y) / Math.max(0.65, radius * 0.5)),
      )
      for (let i = 0; i <= n; i++)
        dot(x + ((tx - x) * i) / n, y + ((ty - y) * i) / n, radius, power)
    }
    const scatter = () => {
      let x, y
      do {
        x = rand() * 2 - 1
        y = rand() * 2 - 1
      } while (metric(x, y) > 1)
      return [x * r, y * r]
    }
    if (size === 1) {
      ink(Math.round(cx), Math.round(cy), 0)
      return
    }
    if (name === 'Dirt' || name === 'Mold') {
      const mold = name === 'Mold'
      const count = mold ? 13 : Math.ceil(10 + size * 0.85)
      for (let i = 0; i < count; i++) {
        const [x, y] = i ? scatter() : [0, 0]
        const radius = mold
          ? r * (i < 4 ? 0.26 + rand() * 0.3 : 0.04 + rand() * 0.1)
          : r * (0.018 + 0.16 * rand() ** 3)
        dot(
          cx + x * 0.88,
          cy + y * 0.88,
          radius,
          0.38 + rand() * 0.62,
          mold && i < 4,
        )
      }
    } else if (name === 'Grunge') {
      const cell = Math.max(2, size / 7)
      const reach = r * extent
      for (let j = Math.ceil(cy - reach); j <= cy + reach; j++)
        for (let i = Math.ceil(cx - reach); i <= cx + reach; i++) {
          const dx = (i - cx) * cos + (j - cy) * sin,
            dy = (j - cy) * cos - (i - cx) * sin
          const x = Math.round(cx + dx),
            y = Math.round(cy + dy)
          const d = metric(dx, dy) / r
          if (d >= 1) continue
          const macro = grain(
            Math.floor((x + y * 0.42) / cell),
            Math.floor(y / cell),
            seed,
          )
          const scratch = grain(
            Math.floor(x / (cell * 2)),
            Math.round(y - x * 0.16),
            seed,
          )
          const value = macro * 0.48 + scratch * 0.3 + grain(x, y, seed) * 0.45
          if (value > 0.51) ink(i, j, d, Math.min(1, (value - 0.51) * 2.6))
        }
      dot(cx, cy, 0.5, 0.52)
    } else if (name === 'Dynamic Stroke') {
      const t = this.distance / size
      const width =
        r * (0.43 + 0.26 * Math.sin(t * 5) + 0.18 * Math.sin(t * 2.3))
      dot(cx, cy, Math.max(0.8, width), 0.95)
      for (const sign of [-1, 1]) {
        const off = sign * (width + r * 0.22)
        dot(cx - uy * off, cy + ux * off, r * 0.065, 0.67)
      }
    } else if (name === 'Stitch') {
      const turns = Math.PI * 0.055
      const dx = (ux * Math.cos(turns) - uy * Math.sin(turns)) * r * 0.55
      const dy = (uy * Math.cos(turns) + ux * Math.sin(turns)) * r * 0.55
      segment(cx - dx, cy - dy, cx + dx, cy + dy, r * 0.14)
      segment(
        cx - dx * 0.76 - uy * r * 0.13,
        cy - dy * 0.76 + ux * r * 0.13,
        cx + dx * 0.76 - uy * r * 0.13,
        cy + dy * 0.76 + ux * r * 0.13,
        r * 0.075,
        0.46,
      )
    } else if (name === 'Leaks' || name === 'Rain') {
      const rain = name === 'Rain'
      for (let i = 0; i < (rain ? 7 : 3); i++) {
        const [sx, sy] = i ? scatter() : [0, 0]
        let x = cx + sx,
          y = cy + sy * 0.65
        const length =
          size * (rain ? 0.22 + rand() * 0.52 : 0.45 + rand() * 1.1)
        const power = 0.34 + rand() * 0.66
        const radius = (rain ? 0.012 : 0.022 + rand() * 0.036) * size
        const drift = rain ? -0.28 + rand() * 0.08 : (rand() - 0.5) * 0.12
        const steps = rain ? 1 : 9
        for (let j = 0; j < steps; j++) {
          const next =
            x +
            (drift * length) / steps +
            (rain ? 0 : (rand() - 0.5) * r * 0.15)
          segment(
            x,
            y,
            next,
            y + length / steps,
            radius,
            power * (0.45 + (0.55 * (j + 1)) / steps),
          )
          x = next
          y += length / steps
        }
        if (!rain) dot(x, y, radius * 1.65, power)
      }
    } else if (name === 'Fracture') {
      function crack(x, y, angle, length, depth) {
        for (let j = 0; j < 5; j++) {
          const a = angle + (rand() - 0.5) * 1.48
          const tx = x + (Math.cos(a) * length) / 5,
            ty = y + (Math.sin(a) * length) / 5
          segment(x, y, tx, ty, r * (depth ? 0.059 : 0.027), depth ? 1 : 0.65)
          if (depth && (j === 1 || j === 3))
            crack(tx, ty, a + (rand() < 0.5 ? -1 : 1) * 1.1, length * 0.49, 0)
          x = tx
          y = ty
        }
      }
      const angle = Math.atan2(uy, ux)
      crack(cx, cy, angle, r, 1)
      crack(cx, cy, angle + Math.PI, r, 1)
      crack(cx, cy, angle + 1.5, r * 0.8, 0)
    }
  }
}
