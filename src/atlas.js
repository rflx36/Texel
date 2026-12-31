import { BufferAttribute, Vector3 } from 'three'
import { joinCoplanar, planarProjection } from './topology.js'
import { planAtlas, atlasPages } from './packing.js'
import { solid } from './layers.js'

export function setupFaces(project, topology = false) {
  project.topology = topology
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
    const polygons = []
    for (const [start, indices] of g.userData.polygons || []) {
      const unique = [...new Set(indices)].sort((a, b) => a - b)
      const vertices = unique.map((k) => start + indices.indexOf(k))
      const corners = indices.map((k) => unique.indexOf(k))
      const points =
        (!creator || topology === 'mapped') && uv
          ? vertices.map((i) => [uv.getX(i) * w, (1 - uv.getY(i)) * h])
          : null
      const face = {
        id: faces.length,
        mesh,
        start,
        vertices,
        corners,
        points: project.format === 'glb' || points?.some(([x, y]) => x || y !== h) ? points : null,
      }
      polygons.push(face)
    }
    const parts = topology ? joinCoplanar(polygons, topology === 'mapped') : polygons
    for (const face of parts) {
      face.id = faces.length
      faces.push(face)
      for (let i = 0; i < face.corners.length; i += 3)
        mesh.faceLookup[(face.slots?.[i] ?? face.start + i) / 3] = face
    }
    if (mesh.faceLookup.length * 3 !== position.count)
      throw Error('Incomplete model polygon data.')
  }
  project.faces = faces
  syncUV(project)
}
export function setFocusGroups(project, selected) {
  for (const m of project.meshes) {
    const g = m.geometry
    g.clearGroups()
    m.faceLookup.forEach((f, i) => {
      const group = g.groups.at(-1)
      const material = (f.points ? 0 : 1) + (selected && !selected.has(f) ? 2 : 0)
      if (group?.materialIndex === material) group.count += 3
      else g.addGroup(i * 3, 3, material)
    })
  }
}
// The paint canvas shows both pages side by side. The mesh itself uses
// page-local UVs so its coordinates can be exported without resampling.
function assignPages(project, w, h) {
  const pages = atlasPages(project.fullAtlas)
  if (!pages || pages[0].w + pages[1].w !== w || pages[0].h !== h) return null
  const assigned = new Map()
  for (const f of project.faces) {
    if (!f.points) continue
    const index = pages.findIndex(p => f.points.every(([x,y]) =>
      x >= p.x && x <= p.x + p.w && y >= 0 && y <= p.h))
    if (index < 0 || (assigned.has(f.mesh) && assigned.get(f.mesh) !== index)) return null
    assigned.set(f.mesh, index)
  }
  for (const mesh of project.meshes) mesh.atlasIndex = assigned.get(mesh) ?? 0
  return pages
}

export function syncUV(project) {
  project.uvRevision = (project.uvRevision || 0) + 1
  setFocusGroups(project, null)
  const { w, h } = project.maps[0]
  project.pages = assignPages(project, w, h)
  for (const m of project.meshes) {
    if (!project.pages) m.atlasIndex = 0
    m.geometry.attributes.uv.needsUpdate = true
  }
  let count = 0
  for (const f of project.faces) {
    const g = f.mesh.geometry,
      uv = g.attributes.uv,
      page = project.pages?.[f.mesh.atlasIndex]
    if (f.points) count++
    f.corners.forEach((k, j) => {
      const p = f.points?.[k]
      uv.setXY(f.slots?.[j] ?? f.start + j, p ? (p[0] - (page?.x ?? 0)) / (page?.w ?? w) : 0, p ? 1 - p[1] / (page?.h ?? h) : 0)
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
  const projection = face.slots ? planarProjection(face, vs) : offsets.map((p) => [p.dot(u), p.dot(v)])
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
  if (face.slots)
    points = planarProjection(face, face.vertices.map(i =>
      face.mesh.getVertexPosition(i, new Vector3())))
  else if (n === 4)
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
export function contains(points, x, y, face) {
  if (face?.slots) {
    for (let i = 0; i < face.corners.length; i += 3)
      if (contains(face.corners.slice(i, i+3).map(k => points[k]), x, y)) return true
    return false
  }
  let inside = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [a, b] = points[i],
      [c, d] = points[j]
    if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a)
      inside = !inside
  }
  return inside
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
export function rebuild(project, w, h, moves) {
  const resized = project.maps.map((m) => {
    function copy(src, base) {
      const out = base
        ? solid(w, h, m.index, project.creator)
        : new Uint8ClampedArray(w * h * 4)
      for (const { from, to } of moves) {
        // Growth copies the full canvas. Packing copies just the referenced
        // runs so other islands can use gaps in an irregular shape.
        const dx = to.x - from.x, dy = to.y - from.y
        for (const run of from.runs) {
          const off = (run.y * m.w + run.x) * 4
          out.set(
            src.subarray(off, off + run.w * 4),
            ((run.y + dy) * w + run.x + dx) * 4,
          )
        }
      }
      return out
    }
    return m.layers.map((l, i) => ({
      ...l,
      data: copy(l.data, !i),
      original: copy(l.original, !i),
      ...(l.bake && { bake: copy(l.bake, false) }),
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
export function allocate(project, face, width, height, projection, padding = 0) {
  let { w, h } = project.maps[0]
  const used = occupied(project).map((r) => ({
    ...r, x: r.x - padding, y: r.y - padding,
    w: r.w + padding * 2, h: r.h + padding * 2,
  }))
  let rect
  while (!(rect = firstFit(used, w, h, width + padding * 2, height + padding * 2))) {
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
  rect = { x: rect.x + padding, y: rect.y + padding, w: width, h: height }
  const base = project.maps[0]
  if (w !== base.w || h !== base.h) {
    const runs = Array.from({ length: base.h }, (_, y) => ({ x: 0, y, w: base.w }))
    rebuild(project, w, h, [{ from: { x: 0, y: 0, runs }, to: { x: 0, y: 0 } }])
  }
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
export function optimize(p, shrink = false) {
  return applyLayout(p, planAtlas(p, shrink))
}

export function applyLayout(p, { width, height, moves, full = null }) {
  const { w, h } = p.maps[0]
  if (
    !!full === !!p.fullAtlas &&
    width === w &&
    height === h &&
    moves.every(({ from, to }) => !from.aliases && from.x === to.x && from.y === to.y)
  )
    return false
  rebuild(p, width, height, moves)
  p.fullAtlas = full
  for (const { from, to } of moves)
    for (const island of [from, ...(from.aliases ?? [])])
      for (const f of island.faces)
        f.points = f.points.map(([x, y]) => [
          x + (to.x - island.x),
          y + (to.y - island.y),
        ])
  return true
}
