import { assign, faceSize, remap, rebuild } from './atlas.js'
import { coverage, place } from './packing.js'
import { targetFaces } from './focus.js'
import { layer } from './layers.js'
import { rgb } from './paint.js'

function groups(faces, w, h) {
  return faces.some((f) => f.points) ? coverage(faces, w, h).groups : []
}

function freshPatch(project, face, settings) {
  const { w, h, projection } = faceSize(project, face, settings)
  if (!(w >= 1 && h >= 1 && w <= 4096 && h <= 4096))
    throw Error(
      'Face exceeds 4096 px. Lower the UV density or use manual sizing.',
    )
  const tmp = { ...face }
  const rect = { x: 0, y: 0, w, h }
  if (projection) tmp.points = remap(projection, rect)
  else assign(tmp, rect)
  return {
    ...rect,
    area: w * h,
    faces: [face],
    points: tmp.points,
    runs: Array.from({ length: h }, (_, y) => ({ x: 0, y, w })),
  }
}

// Stage all placements and pixels before publishing a single history entry.
// Existing mapped faces stay in place unless painting would affect another target.
export function applyDiffuse(project, scope, face, settings, color, opacity) {
  const base = project.maps[0]
  if (scope !== 'Model' && !face) throw Error('Pick a face on the model first.')
  const selected =
    scope === 'Model' ? new Set(project.faces) : targetFaces(face, scope)
  const targets = [...selected]
  if (!targets.length) throw Error('No faces to fill.')
  const { w, h } = base
  const mapped = groups(targets, w, h)
  const others = groups(
    project.faces.filter((f) => !selected.has(f)),
    w,
    h,
  )
  const copies = []
  if (mapped.length && others.length) {
    const outside = new Uint8Array(w * h)
    for (const g of others)
      for (const r of g.runs)
        outside.fill(1, r.y * w + r.x, r.y * w + r.x + r.w)
    for (const g of mapped) {
      if (
        g.runs.some((r) =>
          outside.subarray(r.y * w + r.x, r.y * w + r.x + r.w).includes(1),
        )
      )
        copies.push(g)
    }
  }
  const missing = targets.filter((f) => !f.points)
  const pending = [...copies]
  let required = 0
  for (const f of missing) {
    const patch = freshPatch(project, f, settings)
    required += patch.area
    if (required > 4096 ** 2)
      throw Error('Atlas full. Lower the UV density or use manual sizing.')
    pending.push(patch)
  }
  pending.sort((a, b) => b.h - a.h || b.w - a.w)
  let width = w,
    height = h,
    moves = []
  if (pending.length) {
    const reserved = [...mapped, ...others]
    while (!(moves = place(pending, width, height, reserved))) {
      let side = 8
      while (
        side < Math.max(width, height) ||
        (width === side && height === side)
      )
        side *= 2
      if (side > 4096)
        throw Error('Atlas full. Reduce the face size in UV settings.')
      width = height = side
    }
  }
  const newPoints = new Map()
  for (const { from, to } of moves)
    for (const f of from.faces)
      newPoints.set(
        f,
        (from.points || f.points).map(([x, y]) => [
          x + (to.x - from.x),
          y + (to.y - from.y),
        ]),
      )
  const painted = newPoints.size
    ? groups(
        targets.map((f) =>
          newPoints.has(f) ? { ...f, points: newPoints.get(f) } : f,
        ),
        width,
        height,
      )
    : mapped
  const data = new Uint8ClampedArray(width * height * 4)
  const pixels = new Uint32Array(data.buffer)
  const [r, g, b] = rgb(color)
  for (const group of painted)
    for (const run of group.runs) {
      const offset = run.y * width + run.x
      pixels.fill(
        (255 << 24) | (b << 16) | (g << 8) | r,
        offset,
        offset + run.w,
      )
    }
  const fill = layer('SimpleDiffuse · ' + scope, data, data.slice())
  fill.opacity = opacity
  if (width !== w || height !== h || copies.length) {
    if (project.maps.some((m) => m.w !== w || m.h !== h))
      throw Error(
        'Match map sizes in UV before expanding or separating shared UVs.',
      )
    const runs = Array.from({ length: h }, (_, y) => ({ x: 0, y, w }))
    rebuild(project, width, height, [
      { from: { x: 0, y: 0, runs }, to: { x: 0, y: 0 } },
      ...moves.filter((m) => !m.from.points),
    ])
  }
  for (const [f, points] of newPoints) f.points = points
  base.layers = [...base.layers, fill]
  base.active = fill.id
  return targets.length
}
