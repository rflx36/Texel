import { assign, faceSize, remap, rebuild } from './atlas.js'
import { coverage, place, triangleRows } from './packing.js'
import { targetFaces } from './focus.js'
import { layer } from './layers.js'
import { rgb, hex, inside } from './paint.js'
import { bakeSurface, materialDefaults, shadeLayer } from './bake.js'

function groups(faces, w, h) {
  return faces.some((f) => f.points) ? coverage(faces, w, h).groups : []
}

// Older files store only the flat pixels and their restore mask. Keep
// those files unchanged until the user explicitly enables shading.
export function* prepareUpgrade(project, current) {
  const { w, h } = project.maps[0]
  const faces = project.faces.filter((f) => f.points)
  const index = current.original.findIndex((v, i) => i % 4 === 3 && v)
  if (index < 0 || !faces.length) throw Error('No mapped fill to shade.')
  coverage(faces, w, h)
  const bake = yield* bakeSurface(project, faces, new Map(), w, h)
  return shadeLayer(
    { ...current, bake },
    {
      ...materialDefaults,
      scope: current.name.split(' · ')[1],
      baseColor: hex(current.original.subarray(index - 3, index)),
    },
  )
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
export function* prepareDiffuse(
  project,
  scope,
  face,
  settings,
  color,
  opacity,
  parameters = {},
  { region, selection } = {},
) {
  const base = project.maps[0]
  if (scope !== 'Model' && !face) throw Error('Pick a face on the model first.')
  const { w, h } = base
  const candidates =
    scope === 'Model' ? project.faces : targetFaces(face, scope)
  function weight(x, y) {
    if (!inside(selection, x, y)) return 0
    const i = y * w + x
    if (region && !region.mask[i]) return 0
    return selection?.mask?.[i] ?? 255
  }
  function touches(f) {
    if (region && !region.selected.has(f)) return false
    if (!selection) return true
    if (!f.points) return false
    if (f.points.some(([x, y]) => x < 0 || y < 0 || x > w || y > h))
      throw Error('Move tiled UVs inside the atlas first.')
    let hit = false
    for (let j = 0; j < f.corners.length && !hit; j += 3) {
      triangleRows(
        (y, left, right) => {
          if (y < selection.y || y >= selection.y + selection.h) return
          for (
            let x = Math.max(selection.x, left);
            x < Math.min(right, selection.x + selection.w);
            x++
          )
            if (weight(x, y)) {
              hit = true
              break
            }
        },
        ...f.corners.slice(j, j + 3).map((k) => f.points[k]),
        w,
        h,
      )
    }
    return hit
  }
  const targets = [...candidates].filter(touches)
  const selected = new Set(targets)
  if (!targets.length)
    throw Error('No target faces inside the focus or selection.')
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
    while (
      !(moves = place(pending, width, height, reserved, settings.padding))
    ) {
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
  const newPoints = new Map(),
    origins = new Map()
  for (const { from, to } of moves)
    for (const f of from.faces) {
      origins.set(f, { dx: from.x - to.x, dy: from.y - to.y })
      newPoints.set(
        f,
        (from.points || f.points).map(([x, y]) => [
          x + (to.x - from.x),
          y + (to.y - from.y),
        ]),
      )
    }
  const painted = newPoints.size
    ? groups(
        targets.map((f) =>
          newPoints.has(f)
            ? { ...f, sourceFace: f, points: newPoints.get(f) }
            : f,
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
      const colorBits = (b << 16) | (g << 8) | r
      const source = group.faces[0].sourceFace ?? group.faces[0]
      if ((!selection && !region) || !source.points) {
        pixels.fill((255 << 24) | colorBits, offset, offset + run.w)
        continue
      }
      // A shared region may have been moved to isolate the fill. Sample
      // the selection in the original atlas, before that translation.
      const { dx, dy } = origins.get(source) ?? { dx: 0, dy: 0 }
      for (let i = 0; i < run.w; i++) {
        const alpha = weight(run.x + i + dx, run.y + dy)
        if (alpha) pixels[offset + i] = (alpha << 24) | colorBits
      }
    }
  const mask = layer('SimpleDiffuse · ' + scope, data, data)
  mask.opacity = opacity
  mask.bake = yield* bakeSurface(project, targets, newPoints, width, height)
  const fill = shadeLayer(mask, {
    ...materialDefaults,
    ...parameters,
    scope,
    baseColor: color,
  })
  // Commit only after all samples have been baked, so cancelling is safe.
  return () => {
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
}

function finish(job) {
  let step
  do step = job.next()
  while (!step.done)
  return step.value
}
export function applyDiffuse(...args) {
  return finish(prepareDiffuse(...args))()
}
export function upgradeDiffuse(...args) {
  return finish(prepareUpgrade(...args))
}
