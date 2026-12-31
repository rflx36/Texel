// The renderer samples any texel touched by a UV triangle, including thin
// slivers that miss its center. Intersect each triangle with one row at a
// time and retain horizontal runs instead of reserving its whole rectangle.
export function triangleRows(emit, a, b, c, width, height) {
  if (a[1] > b[1]) [a, b] = [b, a]
  if (b[1] > c[1]) [b, c] = [c, b]
  if (a[1] > b[1]) [a, b] = [b, a]
  const first = Math.min(height - 1, Math.floor(a[1]))
  const end = Math.max(first + 1, Math.ceil(c[1]))
  const at = (p, q, y) => {
    if (y <= p[1]) return p[0]
    if (y >= q[1]) return q[0]
    return p[0] + (q[0] - p[0]) * ((y - p[1]) / (q[1] - p[1]))
  }
  for (let y = first; y < end; y++) {
    const top = y <= b[1] ? at(a, b, y) : at(b, c, y)
    const bottom = y + 1 >= b[1] ? at(b, c, y + 1) : at(a, b, y + 1)
    const middle = b[1] >= y && b[1] <= y + 1 ? b[0] : top
    const x0 = at(a, c, y),
      x1 = at(a, c, y + 1)
    const left = Math.min(
      width - 1,
      Math.floor(Math.min(top, bottom, middle, x0, x1)),
    )
    const right = Math.max(
      left + 1,
      Math.ceil(Math.max(top, bottom, middle, x0, x1)),
    )
    emit(y, left, right)
  }
}

// Merge only when faces actually reference the same texel. Two touching
// runs and two disjoint shapes with overlapping bounds can move separately.
export function coverage(faces, width, height) {
  const rows = Array.from({ length: height }, () => [])
  const assigned = faces.filter((f) => f.points)
  if (!assigned.length) throw Error('Assign a face first.')
  const parents = assigned.map((_, i) => i)
  function root(i) {
    while (parents[i] !== i) {
      parents[i] = parents[parents[i]]
      i = parents[i]
    }
    return i
  }
  assigned.forEach(({ points, corners }, i) => {
    if (
      points.some(([x, y]) => !(x >= 0 && y >= 0 && x <= width && y <= height))
    )
      throw Error('Move tiled UVs inside the atlas first.')
    for (let j = 0; j < corners.length; j += 3) {
      triangleRows(
        (y, left, right) => rows[y].push({ left, right, owner: i }),
        points[corners[j]],
        points[corners[j + 1]],
        points[corners[j + 2]],
        width,
        height,
      )
    }
  })
  let used = 0
  for (const row of rows) {
    row.sort((a, b) => a.left - b.left)
    let n = 0
    for (const span of row) {
      const prev = row[n - 1]
      if (prev && span.left < prev.right) {
        parents[root(span.owner)] = root(prev.owner)
        prev.right = Math.max(prev.right, span.right)
      } else row[n++] = span
    }
    row.length = n
  }
  const groups = new Map()
  assigned.forEach((f, i) => {
    const id = root(i)
    if (!groups.has(id))
      groups.set(id, {
        x: width,
        y: height,
        right: 0,
        bottom: 0,
        area: 0,
        runs: [],
        faces: [],
      })
    groups.get(id).faces.push(f)
  })
  rows.forEach((row, y) => {
    for (const { left, right, owner } of row) {
      const g = groups.get(root(owner))
      const last = g.runs.at(-1)
      if (last && last.y === y && last.x + last.w === left)
        last.w += right - left
      else g.runs.push({ x: left, y, w: right - left })
      g.x = Math.min(g.x, left)
      g.y = Math.min(g.y, y)
      g.right = Math.max(g.right, right)
      g.bottom = y + 1
      g.area += right - left
      used += right - left
    }
  })
  for (const g of groups.values()) {
    g.w = g.right - g.x
    g.h = g.bottom - g.y
  }
  return { groups: [...groups.values()], used }
}

// Both commands use the same top-left placement. Occupied cells point to
// the end of the blocking run, so each search can jump over that obstacle.
export function place(order, width, height, reserved = [], padding = 0) {
  if (
    order.some((g) => g.w + 2 * padding > width || g.h + 2 * padding > height)
  )
    return null
  const insert = pagePlacer(width, height, reserved, padding)
  const moves = []
  for (const from of order) {
    const to = insert(from)
    if (!to) return null
    moves.push({ from, to })
  }
  return moves
}

// Keep a live occupancy grid for each page so a failed placement can
// immediately try the other page without repacking prior islands.
function pagePlacer(width, height, reserved, padding) {
  const grid = new Uint16Array(width * height)
  // Reserve both islands' margins around each occupied scanline.
  function block(x, y, w) {
    const gap = 2 * padding
    const left = Math.max(0, x - gap)
    const right = Math.min(width, x + w + gap)
    for (
      let row = Math.max(0, y - gap);
      row <= Math.min(height - 1, y + gap);
      row++
    )
      grid.fill(right, row * width + left, row * width + right)
  }
  for (const group of reserved)
    for (const { x, y, w } of group.runs) block(x, y, w)
  const starts = new Map()
  return function insert(from) {
    const key = from.area === from.w * from.h ? from.w * 8192 + from.h : null
    const start = starts.get(key) ?? padding * width + padding
    let to
    search: for (
      let y = Math.floor(start / width);
      y <= height - from.h - padding;
      y++
    ) {
      let x = y === Math.floor(start / width) ? start % width : padding
      next: while (x <= width - from.w - padding) {
        for (const run of from.runs) {
          const dx = run.x - from.x
          const row = (y + run.y - from.y) * width
          for (let col = x + dx; col < x + dx + run.w; col++) {
            const blocked = grid[row + col]
            if (blocked) {
              x = blocked - dx
              continue next
            }
          }
        }
        to = { x, y }
        break search
      }
    }
    if (!to) return null
    if (key !== null) starts.set(key, to.y * width + to.x + from.w)
    for (const r of from.runs) {
      const x = to.x + r.x - from.x
      block(x, to.y + r.y - from.y, r.w)
    }
    return to
  }
}

function layout(groups, width, height, padding, prioritizeArea = false) {
  const orders = [
    ...(prioritizeArea ? [groups.slice().sort(byFootprint)] : []),
    groups,
    groups.slice().sort((a, b) => b.w - a.w || b.h - a.h),
    groups.slice().sort((a, b) => b.area - a.area),
    groups
      .slice()
      .sort(
        (a, b) => Math.max(b.h, b.w) - Math.max(a.h, a.w) || b.area - a.area,
      ),
  ]
  for (const order of orders) {
    const moves = place(order, width, height, [], padding)
    if (moves) return moves
  }
  if (padding) return null
  // A translated version of the source is always safe if its extent fits.
  const x = groups.reduce((v, g) => Math.min(v, g.x), Infinity)
  const y = groups.reduce((v, g) => Math.min(v, g.y), Infinity)
  if (groups.every((g) => g.right - x <= width && g.bottom - y <= height))
    return groups.map((from) => ({
      from,
      to: { x: from.x - x, y: from.y - y },
    }))
}

// Group by a cheap fingerprint, then verify every byte before linking UVs.
function uniqueIslands(groups, maps, width) {
  const buffers = maps.flatMap((m) =>
    m.layers.flatMap((l) => [l.data, l.original, l.bake].filter(Boolean)),
  )
  const offset = (r) => (r.y * width + r.x) * 4
  function equal(a, b) {
    return (
      a.runs.length === b.runs.length &&
      a.runs.every((r, i) => {
        const s = b.runs[i]
        if (r.x - a.x !== s.x - b.x || r.y - a.y !== s.y - b.y || r.w !== s.w)
          return false
        const x = offset(r),
          y = offset(s)
        for (const data of buffers)
          for (let j = 0; j < r.w * 4; j++)
            if (data[x + j] !== data[y + j]) return false
        return true
      })
    )
  }
  const buckets = new Map(),
    unique = []
  for (const g of groups) {
    let hash = 2166136261
    for (const r of g.runs) {
      const start = offset(r),
        end = start + r.w * 4
      for (const data of buffers)
        for (let i = start; i < end; i++)
          hash = Math.imul(hash ^ data[i], 16777619)
    }
    const key = [g.w, g.h, g.area, hash].join('/')
    if (!buckets.has(key)) buckets.set(key, [])
    const bucket = buckets.get(key)
    const match = bucket.find((other) => equal(g, other))
    if (match) (match.aliases ??= []).push(g)
    else {
      bucket.push(g)
      unique.push(g)
    }
  }
  return unique
}

// Use verified pixel matches as keys, without joining meshes across pages.
// A mesh referencing an already shared UV can reuse it or own a local copy.
function meshInventory(groups, padding) {
  const meshes = new Map()
  const cost = (g) => g.area + 2 * padding * (g.w + g.h + 2 * padding)
  for (const key of groups) {
    for (const island of [key, ...(key.aliases ?? [])]) {
      for (const face of island.faces) {
        if (!meshes.has(face.mesh))
          meshes.set(face.mesh, { keys: new Map(), weight: 0 })
        const mesh = meshes.get(face.mesh)
        if (!mesh.keys.has(key)) {
          mesh.keys.set(key, new Map())
          mesh.weight += cost(key)
        }
        const copies = mesh.keys.get(key)
        if (!copies.has(island)) copies.set(island, [])
        copies.get(island).push(face)
      }
    }
  }
  return {
    meshes: [...meshes.values()].sort((a, b) => b.weight - a.weight),
    cost,
  }
}

function localSplit({ meshes, cost }, full, padding, used) {
  const pages = atlasPages(full)
  const capacity = pages.map((p) => p.w * p.h)
  if (meshes.length < 2 || used > capacity[0] + capacity[1]) return
  for (const bias of [1, 0.92, 1.08, 0.82, 1.18]) {
    const bins = pages.map(() => ({ load: 0, groups: new Map() }))
    for (const mesh of meshes) {
      const scores = bins.map((bin, i) => {
        let load = bin.load
        for (const key of mesh.keys.keys()) {
          if (
            key.w + 2 * padding > pages[i].w ||
            key.h + 2 * padding > pages[i].h
          )
            return Infinity
          if (!bin.groups.has(key)) load += cost(key)
        }
        return (load / capacity[i]) * (i ? bias : 1)
      })
      if (!Number.isFinite(scores[0])) return
      const useSecond =
        bins[0].groups.size > 0 &&
        (scores[1] < scores[0] ||
          (scores[1] === scores[0] && !bins[1].groups.size))
      const bin = bins[useSecond ? 1 : 0]
      for (const [key, occurrences] of mesh.keys) {
        if (!bin.groups.has(key)) {
          bin.groups.set(key, new Map())
          bin.load += cost(key)
        }
        const local = bin.groups.get(key)
        for (const [island, faces] of occurrences) {
          if (!local.has(island))
            local.set(island, { ...island, faces: [], aliases: [] })
          for (const f of faces) local.get(island).faces.push(f)
        }
      }
    }
    if (!bins[1].groups.size) continue
    const moves = []
    let duplicates = 0,
      pixels = 0
    for (const i of [1, 0]) {
      const page = pages[i]
      const groups = []
      for (const local of bins[i].groups.values()) {
        const [first, ...aliases] = local.values()
        first.aliases = aliases.length ? aliases : undefined
        duplicates += aliases.length
        pixels += first.area
        groups.push(first)
      }
      const fit = layout(
        groups.sort(byFootprint),
        page.w,
        page.h,
        padding,
        true,
      )
      if (!fit) break
      for (const { from, to } of fit)
        moves.push({ from, to: { x: page.x + to.x, y: to.y } })
      if (i === 0)
        return {
          full,
          width: pages[0].w + pages[1].w,
          height: pages[0].h,
          moves,
          used: pixels,
          duplicates,
        }
    }
  }
}

// The linked partition is also useful when all references fit on one page.

function meshBundles(groups) {
  const owner = new Map()
  const parent = groups.map((_, i) => i)
  function root(i) {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  groups.forEach((g, i) => {
    for (const island of [g, ...(g.aliases ?? [])])
      for (const f of island.faces) {
        if (owner.has(f.mesh)) parent[root(i)] = root(owner.get(f.mesh))
        else owner.set(f.mesh, i)
      }
  })
  const bundles = new Map()
  groups.forEach((g, i) => {
    const id = root(i)
    if (!bundles.has(id)) bundles.set(id, { groups: [], area: 0, span: 0 })
    const b = bundles.get(id)
    b.groups.push(g)
    b.area += g.area
    b.span = Math.max(b.span, g.w, g.h)
  })
  return [...bundles.values()].sort(
    (a, b) => b.area - a.area || b.span - a.span,
  )
}

function byFootprint(a, b) {
  return (
    b.area - a.area ||
    b.w * b.h - a.w * a.h ||
    Math.max(b.w, b.h) - Math.max(a.w, a.h)
  )
}

function packLargestFirst(bundles, eligible, full, padding) {
  const flexible = new Set(eligible)
  const islands = []
  for (const bundle of bundles)
    for (const group of bundle.groups) islands.push({ bundle, group })
  const orders = [
    byFootprint,
    // Squarer islands cannot use the narrow strips left by a large UV.
    (a, b) => Math.min(b.w, b.h) - Math.min(a.w, a.h) || byFootprint(a, b),
    (a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h) || byFootprint(a, b),
  ]
  for (const compare of orders) {
    const pages = atlasPages(full).map((p) => ({
      ...p,
      capacity: p.w * p.h,
      load: 0,
      insert: pagePlacer(p.w, p.h, [], padding),
    }))
    const [primary, secondary] = pages
    const assigned = new Map()
    const moves = []
    islands.sort((a, b) => compare(a.group, b.group))
    for (const { bundle, group } of islands) {
      let page = assigned.get(bundle)
      let to
      if (page) to = page.insert(group)
      else {
        // Reserve the entire mesh's area on its first island. Its smaller
        // islands wait their turn alongside the other meshes' details.
        const preferSecond =
          primary.load / primary.capacity > secondary.load / secondary.capacity
        const choices = preferSecond ? [secondary, primary] : pages
        for (const candidate of choices) {
          if (candidate === secondary && !flexible.has(bundle)) continue
          if (candidate.load + bundle.area > candidate.capacity) continue
          to = candidate.insert(group)
          if (!to) continue
          page = candidate
          assigned.set(bundle, page)
          page.load += bundle.area
          break
        }
      }
      if (!to) break
      moves.push({ from: group, to: { x: page.x + to.x, y: to.y } })
    }
    if (moves.length === islands.length && secondary.load && primary.load)
      return { width: primary.w + secondary.w, height: primary.h, full, moves }
  }
}

function splitLayout(bundles, full, padding, used) {
  const a = full.w / 2,
    b = full.h / 2
  const second = atlasPages(full)[1]
  const primary = a * b,
    secondary = second.w * second.h
  if (
    used > primary + secondary ||
    bundles.some(
      (s) =>
        s.area > primary ||
        s.groups.some((g) => g.w + 2 * padding > a || g.h + 2 * padding > b),
    )
  )
    return
  const eligible = bundles.filter(
    (s) =>
      s.area <= secondary &&
      s.groups.every(
        (g) => g.w + 2 * padding <= second.w && g.h + 2 * padding <= second.h,
      ),
  )
  if (!eligible.length) return
  const packed = packLargestFirst(bundles, eligible, full, padding)
  if (packed) return packed
  // Retry whole-mesh partitions before allowing a resolution increase.
  let attempts = 0
  function tryPack(chosen, area) {
    if (
      !area ||
      area > secondary ||
      used - area > primary ||
      chosen.size === bundles.length
    )
      return
    attempts++
    const small = [],
      large = []
    for (const bundle of bundles) {
      const target = chosen.has(bundle) ? small : large
      for (const g of bundle.groups) target.push(g)
    }
    const right = layout(small, second.w, second.h, padding, true)
    if (!right) return
    const left = layout(large, a, b, padding, true)
    if (!left) return
    return {
      width: a + second.w,
      height: b,
      full,
      moves: left.concat(
        right.map(({ from, to }) => ({ from, to: { x: to.x + a, y: to.y } })),
      ),
    }
  }
  const wanted = Math.max(used / (full.equal ? 2 : 5), used - primary)
  const ascending = eligible.slice().reverse()
  for (const order of [eligible, ascending]) {
    const chosen = new Set()
    let area = 0
    for (const s of order) {
      if (s === bundles[0] || area + s.area > secondary) continue
      if (
        area &&
        used - area <= primary &&
        area + s.area - wanted > wanted - area
      )
        break
      chosen.add(s)
      area += s.area
      if (area >= wanted) break
    }
    const fit = tryPack(chosen, area)
    if (fit) return fit
  }
  // Bound the fallback search for complex scenes.
  const chosen = new Set()
  let work = 0
  function search(start, area) {
    if (++work > 4000 || attempts >= 64 || chosen.size > 48) return
    const fit = tryPack(chosen, area)
    if (fit) return fit
    for (
      let i = start;
      i < ascending.length && work <= 4000 && attempts < 64;
      i++
    ) {
      const s = ascending[i]
      if (area + s.area > secondary) break
      chosen.add(s)
      const result = search(i + 1, area + s.area)
      if (result) return result
      chosen.delete(s)
    }
  }
  return search(0, 0)
}

export function atlasPages(full) {
  if (!full) return null
  const w = full.w / 2,
    h = full.h / 2
  return [
    { x: 0, w, h, name: 'Primary' },
    {
      x: w,
      w: full.equal ? w : w / 2,
      h: full.equal ? h : h / 2,
      name: 'Secondary',
    },
  ]
}

export function planAtlas(project, shrink = false, padding = 0, multi = false) {
  const { w, h } = project.maps[0]
  if (project.maps.some((m) => m.w !== w || m.h !== h))
    throw Error('Packing requires maps with matching dimensions.')
  const source = coverage(project.faces, w, h)
  const groups = shrink
    ? uniqueIslands(source.groups, project.maps, w)
    : source.groups
  const duplicates = source.groups.length - groups.length
  const used = groups.reduce((sum, g) => sum + g.area, 0)
  let target = 8
  while (target * target < used) target *= 2
  groups.sort((a, b) => b.h - a.h || b.w - a.w || a.y - b.y || a.x - b.x)
  const full = project.fullAtlas ?? { w, h }
  if (multi) {
    const bundles = meshBundles(groups)
    const inventory = shrink ? meshInventory(groups, padding) : null
    const power = (n) => Math.max(8, 2 ** Math.ceil(Math.log2(n)))
    let width = shrink ? target : power(full.w),
      height = shrink ? target : power(full.h)
    // At each size try a small secondary, equal halves, then a single
    // full page. Increasing the size replaces the pair, never adds a third.
    while (width <= 4096 && height <= 4096) {
      if (bundles.length > 1 || inventory) {
        for (const equal of [false, true]) {
          if (inventory && inventory.meshes.length > bundles.length) {
            const local = localSplit(
              inventory,
              { w: width, h: height, equal },
              padding,
              used,
            )
            if (local) return { ...local, target }
          }
          if (bundles.length < 2) continue
          const result = splitLayout(
            bundles,
            { w: width, h: height, equal },
            padding,
            used,
          )
          if (result) return { ...result, used, duplicates, target }
        }
      }
      if (used <= width * height) {
        const moves = layout(groups, width, height, padding)
        if (moves)
          return {
            used,
            duplicates,
            target,
            width,
            height,
            moves,
            fallback: true,
          }
      }
      width *= 2
      height *= 2
    }
    throw Error(
      'Whole meshes do not fit within the atlas limit. Reduce padding or free up space.',
    )
  }
  let width = shrink ? target : full.w,
    height = shrink ? target : full.h
  while (width <= 4096 && height <= 4096) {
    const moves = layout(groups, width, height, padding)
    if (moves) return { used, duplicates, target, width, height, moves }
    if (!shrink)
      throw Error('UVs do not fit. Reduce padding or use Optimize size.')
    width *= 2
    height *= 2
  }
  throw Error('No square atlas fits within 4096 × 4096.')
}

// Cache the original edge texel for each margin pixel so painting needs
// only a local copy. Values are 0 for empty, -1 for UV, or source index + 1.
export function paddingSources(project, map, padding) {
  const { w, h } = map
  if (!padding) return null
  const base = project.maps[0]
  const faces = []
  for (const { points, corners } of project.faces) {
    if (!points) continue
    if (points.some(([x, y]) => x < 0 || y < 0 || x > base.w || y > base.h))
      return null // tiled UVs may sample anywhere
    faces.push({
      corners,
      points: points.map(([x, y]) => [(x * w) / base.w, (y * h) / base.h]),
    })
  }
  if (!faces.length) return null
  const { groups, used } = coverage(faces, w, h)
  if (used === w * h) return null
  const sources = new Int32Array(w * h)
  const queue = new Uint32Array(w * h)
  let start = 0,
    end = 0
  for (const group of groups)
    for (const r of group.runs) {
      const off = r.y * w + r.x
      sources.fill(-1, off, off + r.w)
      for (let j = 0; j < r.w; j++) queue[end++] = off + j
    }
  const seam = project.pages?.[1]
  function extend(i, j) {
    if (sources[j] !== 0) return
    if (
      seam &&
      (i % w < seam.x !== j % w < seam.x ||
        (j % w >= seam.x && j >= seam.h * w))
    )
      return
    sources[j] = sources[i] < 0 ? i + 1 : sources[i]
    queue[end++] = j
  }
  for (let ring = 0; ring < padding && start < end; ring++) {
    const limit = end
    for (let k = start; k < limit; k++) {
      const i = queue[k],
        x = i % w
      if (x) extend(i, i - 1)
      if (x + 1 < w) extend(i, i + 1)
      extend(i, i - w)
      extend(i, i + w)
    }
    for (let k = start; k < limit; k++) {
      const i = queue[k],
        x = i % w
      if (x) {
        extend(i, i - w - 1)
        extend(i, i + w - 1)
      }
      if (x + 1 < w) {
        extend(i, i - w + 1)
        extend(i, i + w + 1)
      }
    }
    start = limit
  }
  return sources
}
