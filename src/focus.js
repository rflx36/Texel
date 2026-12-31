import { faceEdges } from './topology.js'
import { contains, bounds } from './atlas.js'

// FBX duplicates vertices at triangle and UV boundaries. Weld matching
// positions for adjacency, without merging faces that only touch at a point.
const components = new WeakMap()
function connected(mesh) {
  if (components.has(mesh.faceLookup)) return components.get(mesh.faceLookup)
  const faces = [...new Set(mesh.faceLookup)],
    edges = new Map(),
    parents = new Map()
  const attr = mesh.geometry.attributes.position
  function root(f) {
    let p = f
    while (parents.get(p) !== p) p = parents.get(p)
    parents.set(f, p)
    return p
  }
  for (const f of faces) {
    parents.set(f, f)
    const keys = f.vertices.map((i) =>
      [attr.getX(i), attr.getY(i), attr.getZ(i)].join(','),
    )
    faceEdges(f).outer.forEach(([i,j]) => {
      const a = keys[i], b = keys[j]
      if (a === b) return
      const k = a < b ? a + '|' + b : b + '|' + a
      if (edges.has(k)) parents.set(root(f), root(edges.get(k)))
      else edges.set(k, f)
    })
  }
  const groups = new Map(),
    lookup = new Map()
  for (const f of faces) {
    const key = root(f)
    if (!groups.has(key)) groups.set(key, new Set())
    const group = groups.get(key)
    group.add(f)
    lookup.set(f, group)
  }
  components.set(mesh.faceLookup, lookup)
  return lookup
}
export function targetFaces(face, scope) {
  if (scope === 'Object') return new Set(face.mesh.faceLookup)
  if (scope === 'Mesh') return connected(face.mesh).get(face)
  return new Set([face])
}
export function faceAt(project, map, p, preferred) {
  if (!p) return
  if (p.face) return p.face
  const { w, h } = project.maps[0]
  const x = ((p.fx ?? p.x + 0.5) * w) / map.w,
    y = ((p.fy ?? p.y + 0.5) * h) / map.h
  const hit = (f) => f?.points && contains(f.points, x, y, f)
  return hit(preferred) ? preferred : project.faces.find(hit)
}

// Build a binary selection in the current channel's resolution. Pixel-center
// scan conversion gives a common boundary for the preview and all paint tools.
export function focusRegion(project, map, face, scope) {
  if (!face) return null
  const selected = targetFaces(face, scope)
  const { w, h } = map,
    base = project.maps[0],
    mask = new Uint8Array(w * h)
  for (const f of selected) {
    if (!f.points) continue
    const pts = f.points.map(([x, y]) => [(x * w) / base.w, (y * h) / base.h])
    const edges = f.slots ? faceEdges(f).outer : pts.map((_, i) => [i, (i+1) % pts.length])
    const b = bounds(pts)
    // Repeat the same way as the texture sampler on tiled UVs.
    const wrap = (x, n) => ((x % n) + n) % n
    let any = false
    const y0 = Math.ceil(b.y - 0.5),
      y1 = Math.ceil(b.y + b.h - 0.5)
    for (let row = y0; row < y1 && row - y0 < Math.max(h * 8, 32768); row++) {
      const y = row + 0.5,
        xs = []
      for (const [i, j] of edges) {
        const [u, v] = pts[i],
          [s, t] = pts[j]
        if (v > y !== t > y) xs.push(u + ((s - u) * (y - v)) / (t - v))
      }
      xs.sort((a, b) => a - b)
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const left = Math.ceil(xs[i] - 0.5),
          right = Math.ceil(xs[i + 1] - 0.5)
        if (right <= left) continue
        const start = wrap(row, h) * w,
          x = wrap(left, w),
          n = Math.min(w, right - left)
        mask.fill(1, start + x, start + Math.min(x + n, w))
        if (x + n > w) mask.fill(1, start, start + x + n - w)
        any = true
      }
    }
    if (!any)
      mask[
        wrap(Math.floor(b.y + b.h / 2), h) * w +
          wrap(Math.floor(b.x + b.w / 2), w)
      ] = 1
  }
  // A channel or UV edit rebuilds the mask without changing the orbit target.
  const key = [scope, selected.values().next().value.id, selected.size].join('/')
  return { selected, mask, w, h, key }
}

export function boundary({ mask, w, h }) {
  const lines = []
  // Coalesce adjacent pixel edges so a big rectangle takes only four segments.
  for (let y = 0; y <= h; y++) {
    let start = -1
    for (let x = 0; x <= w; x++) {
      const edge = x < w && !!mask[y * w + x] !== !!mask[(y - 1) * w + x]
      if (edge && start < 0) start = x
      if (!edge && start >= 0) {
        lines.push('M' + start + ' ' + y + 'H' + x)
        start = -1
      }
    }
  }
  for (let x = 0; x <= w; x++) {
    let start = -1
    for (let y = 0; y <= h; y++) {
      const edge =
        y < h &&
        !!(x < w && mask[y * w + x]) !== !!(x > 0 && mask[y * w + x - 1])
      if (edge && start < 0) start = y
      if (!edge && start >= 0) {
        lines.push('M' + x + ' ' + start + 'V' + y)
        start = -1
      }
    }
  }
  return lines.join('')
}
