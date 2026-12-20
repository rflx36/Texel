import { BufferAttribute, Vector3 } from 'three'
import { solid } from './layers.js'

export function setupFaces(project) {
  const { creator, meshes, maps } = project,
    { w, h } = maps[0]
  const seen = new Set(),
    faces = []
  for (const mesh of meshes) {
    if (seen.has(mesh.geometry)) mesh.geometry = mesh.geometry.clone()
    const g = mesh.geometry
    seen.add(g)
    const { position, uv } = g.attributes
    if (!uv)
      g.setAttribute(
        'uv',
        new BufferAttribute(new Float32Array(position.count * 2), 2),
      )
    mesh.faceLookup = []
    for (const [start, indices] of g.userData.polygons || []) {
      const unique = [...new Set(indices)].sort((a, b) => a - b)
      const vertices = unique.map((k) => start + indices.indexOf(k))
      const corners = indices.map((k) => unique.indexOf(k))
      const points =
        !creator && uv
          ? vertices.map((i) => [uv.getX(i) * w, (1 - uv.getY(i)) * h])
          : null
      const face = {
        id: faces.length,
        mesh,
        start,
        vertices,
        corners,
        points: points?.some(([x, y]) => x || y !== h) ? points : null,
      }
      faces.push(face)
      for (let i = 0; i < indices.length; i += 3)
        mesh.faceLookup[(start + i) / 3] = face
    }
    if (mesh.faceLookup.length * 3 !== position.count)
      throw Error('Incomplete polygon data in FBX.')
  }
  project.faces = faces
  syncUV(project)
}
export function syncUV(project) {
  const { w, h } = project.maps[0]
  for (const m of project.meshes) {
    m.geometry.clearGroups()
    m.geometry.attributes.uv.needsUpdate = true
  }
  let count = 0
  for (const f of project.faces) {
    const g = f.mesh.geometry,
      uv = g.attributes.uv
    const group = g.groups.at(-1),
      material = f.points ? 0 : 1
    if (group?.materialIndex === material) group.count += f.corners.length
    else g.addGroup(f.start, f.corners.length, material)
    if (f.points) count++
    f.corners.forEach((k, j) => {
      const p = f.points?.[k]
      uv.setXY(f.start + j, p ? p[0] / w : 0, p ? 1 - p[1] / h : 0)
    })
  }
  project.assigned = count
}
export function bounds(points) {
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1])
  const x = Math.min(...xs),
    y = Math.min(...ys)
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}
export function box(points) {
  const b = bounds(points),
    x = Math.floor(b.x),
    y = Math.floor(b.y)
  return {
    x,
    y,
    w: Math.max(1, Math.ceil(b.x + b.w) - x),
    h: Math.max(1, Math.ceil(b.y + b.h) - y),
  }
}
export function remap(points, r, from = bounds(points)) {
  return points.map(([x, y]) => [
    r.x + ((x - from.x) * r.w) / (from.w || 1),
    r.y + ((y - from.y) * r.h) / (from.h || 1),
  ])
}
// Measure in source space, excluding the editor's framing transform.
export function faceSize(project, face, settings) {
  if (settings.mode === 'Manual') return { w: settings.w, h: settings.h }
  const inv = project.model.matrixWorld.clone().invert()
  const vs = face.vertices.map((i) =>
    face.mesh
      .getVertexPosition(i, new Vector3())
      .applyMatrix4(face.mesh.matrixWorld)
      .applyMatrix4(inv),
  )
  const u = vs[1].clone().sub(vs[0]).normalize()
  const offsets = vs.map((v) => v.clone().sub(vs[0]))
  const normal = new Vector3()
  offsets.forEach((p, i) =>
    normal.add(p.clone().cross(offsets[(i + 1) % vs.length])),
  )
  const v = normal.cross(u).normalize()
  const projection = offsets.map((p) => [p.dot(u), p.dot(v)])
  const b = bounds(projection)
  const scale =
    settings.density *
    (settings.units === 'fbx'
      ? (project.model.children[0].userData.unitScaleFactor || 1) / 100
      : 1 / settings.studs)
  const pixels = (x) => Math.max(1, Math.round(x * scale + 1e-7))
  return {
    w: pixels(b.w),
    h: pixels(b.h),
    projection: b.w && b.h ? projection : null,
  }
}
export function assign(face, r) {
  const n = face.vertices.length
  let points
  if (n === 4)
    points = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ]
  else if (n === 3)
    points = [
      [0, 0],
      [1, 0],
      [0, 1],
    ]
  else {
    const vs = face.vertices.map((i) =>
      face.mesh.getVertexPosition(i, new Vector3()),
    )
    const u = vs[1].clone().sub(vs[0]).normalize(),
      normal = new Vector3()
    const offsets = vs.map((v) => v.clone().sub(vs[0]))
    offsets.forEach((v, i) => normal.add(v.clone().cross(offsets[(i + 1) % n])))
    const v = normal.cross(u).normalize()
    points = offsets.map((p) => [p.dot(u), p.dot(v)])
  }
  face.points = remap(points, r)
}
export function contains(points, x, y) {
  let inside = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [a, b] = points[i],
      [c, d] = points[j]
    if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a)
      inside = !inside
  }
  return inside
}
function overlap(a, b) {
  return (
    a.x < b.x + b.w && a.y < b.y + b.h && b.x < a.x + a.w && b.y < a.y + a.h
  )
}
export function firstFit(used, width, height, w, h) {
  // First free horizontal gap, visiting rows in top-to-bottom order.
  const rows = [...new Set([0, ...used.map((b) => b.y + b.h)])].sort(
    (a, b) => a - b,
  )
  for (const y of rows) {
    if (y + h > height) break
    let x = 0
    const line = used
      .filter((b) => b.y < y + h && b.y + b.h > y)
      .sort((a, b) => a.x - b.x)
    for (const r of line) {
      if (x + w <= r.x) break
      x = Math.max(x, r.x + r.w)
    }
    if (x + w <= width) return { x, y, w, h }
  }
}
function rebuild(project, w, h, moves) {
  const resized = project.maps.map((m) => {
    function copy(src, base) {
      const out = base
        ? solid(w, h, m.index, project.creator)
        : new Uint8ClampedArray(w * h * 4)
      for (const { from, to } of moves) {
        for (let row = 0; row < from.h; row++) {
          const off = ((from.y + row) * m.w + from.x) * 4
          out.set(
            src.subarray(off, off + from.w * 4),
            ((to.y + row) * w + to.x) * 4,
          )
        }
      }
      return out
    }
    return m.layers.map((l, i) => ({
      ...l,
      data: copy(l.data, !i),
      original: copy(l.original, !i),
    }))
  })
  project.maps.forEach((m, i) => Object.assign(m, { w, h, layers: resized[i] }))
}
function occupied(p) {
  const { w, h } = p.maps[0]
  const rects = p.faces
    .filter((f) => f.points)
    .map((f) => ({ ...box(f.points), faces: [f] }))
  if (rects.some((r) => r.x < 0 || r.y < 0 || r.x + r.w > w || r.y + r.h > h))
    throw Error('Move tiled UVs inside the atlas first.')
  return rects
}
export function allocate(project, face, width, height, projection) {
  let { w, h } = project.maps[0]
  const used = occupied(project)
  let rect
  while (!(rect = firstFit(used, w, h, width, height))) {
    if (!project.creator)
      throw Error(
        'Imported map is full. Use Set UV to reference existing pixels.',
      )
    // A tightly cropped atlas returns to the square growth sequence.
    let next = 8
    while (next < Math.max(w, h)) next *= 2
    if (next === w && next === h) next *= 2
    w = h = next
    if (w > 4096 || h > 4096)
      throw Error('Atlas limit reached. Optimize or reuse a patch.')
  }
  const base = project.maps[0]
  if (w !== base.w || h !== base.h)
    rebuild(project, w, h, [
      { from: { x: 0, y: 0, w: base.w, h: base.h }, to: { x: 0, y: 0 } },
    ])
  const l = base.layers[0],
    data = l.data.slice(),
    original = l.original.slice()
  for (let row = 0; row < height; row++) {
    const start = ((rect.y + row) * w + rect.x) * 4
    data.fill(255, start, start + width * 4)
    original.fill(255, start, start + width * 4)
  }
  base.layers = [{ ...l, data, original }, ...base.layers.slice(1)]
  if (projection) face.points = remap(projection, rect)
  else assign(face, rect)
  return rect
}
// Try different row widths and orders. Never rotate pixels or split an
// overlapping group. The existing layout's tight crop is always a candidate.
function compact(groups, w, h) {
  let best
  function consider(moves) {
    const width = Math.max(...moves.map(({ to }) => to.x + to.w)),
      height = Math.max(...moves.map(({ to }) => to.y + to.h))
    const area = width * height
    if (
      !best ||
      area < best.area ||
      (area === best.area &&
        Math.max(width, height) < Math.max(best.width, best.height))
    )
      best = { width, height, area, moves }
  }
  const x = Math.min(...groups.map((r) => r.x)),
    y = Math.min(...groups.map((r) => r.y))
  consider(
    groups.map((from) => ({
      from,
      to: { ...from, x: from.x - x, y: from.y - y },
    })),
  )
  const total = groups.reduce((n, r) => n + r.w * r.h, 0)
  // A longer, narrower canvas can have fewer pixels than a square.
  const min = Math.max(Math.ceil(total / 4096), ...groups.map((r) => r.w))
  const max = Math.min(
    4096,
    Math.floor(best.area / Math.max(...groups.map((r) => r.h))),
    groups.reduce((a, r) => a + r.w, 0),
  )
  const step = Math.max(1, Math.ceil(((max - min) * groups.length) / 400000))
  const widths = new Set([Math.ceil(Math.sqrt(total)), min, w, max, best.width])
  for (let width = min; width <= max; width += step) widths.add(width)
  const orders = [
    groups,
    groups.slice().sort((a, b) => b.w - a.w || b.h - a.h),
    groups.slice().sort((a, b) => b.w * b.h - a.w * a.h),
  ]
  // A shelf search is linear for very large meshes. For small sets try
  // first-fit gaps below taller neighbors as well.
  for (const width of widths) {
    if (width < min || width > max) continue
    const limit = Math.min(4096, Math.floor(best.area / width))
    if (width * limit < total) continue
    for (const order of orders) {
      const moves = [],
        used = []
      let x = 0,
        y = 0,
        row = 0
      for (const from of order) {
        let to
        if (groups.length <= 32) {
          to = firstFit(used, width, limit, from.w, from.h)
          if (!to) break
          used.push(to)
        } else {
          if (x + from.w > width) {
            y += row
            row = 0
            x = 0
          }
          if (y + from.h > limit) break
          to = { x, y, w: from.w, h: from.h }
          x += from.w
          row = Math.max(row, from.h)
        }
        moves.push({ from, to })
      }
      if (moves.length === groups.length) consider(moves)
    }
  }
  return best
}
export function optimize(p, shrink = false) {
  const { w, h } = p.maps[0]
  if (p.maps.some((m) => m.w !== w || m.h !== h))
    throw Error('Packing requires maps with matching dimensions.')
  // Shared or partially overlapping references must travel as one block.
  const groups = []
  for (let r of occupied(p)) {
    let i
    while ((i = groups.findIndex((g) => overlap(g, r))) !== -1) {
      const [g] = groups.splice(i, 1)
      const x = Math.min(g.x, r.x),
        y = Math.min(g.y, r.y)
      r = {
        x,
        y,
        w: Math.max(r.x + r.w, g.x + g.w) - x,
        h: Math.max(r.y + r.h, g.y + g.h) - y,
        faces: g.faces.concat(r.faces),
      }
    }
    groups.push(r)
  }
  if (!groups.length) throw Error('Assign a face first.')
  groups.sort((a, b) => b.h - a.h || b.w - a.w || a.y - b.y || a.x - b.x)
  let width = w,
    height = h,
    moves = []
  if (shrink) {
    const packed = compact(groups, w, h)
    ;({ width, height, moves } = packed)
  } else {
    const used = []
    for (const from of groups) {
      const to = firstFit(used, width, height, from.w, from.h)
      if (!to) return false
      moves.push({ from, to })
      used.push(to)
    }
  }
  if (
    width === w &&
    height === h &&
    moves.every(({ from, to }) => from.x === to.x && from.y === to.y)
  )
    return false
  rebuild(p, width, height, moves)
  for (const { from, to } of moves)
    for (const f of from.faces)
      f.points = f.points.map(([x, y]) => [
        x + to.x - from.x,
        y + to.y - from.y,
      ])
  return true
}
