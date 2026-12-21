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
export function place(order, width, height, reserved = []) {
  if (order.some((g) => g.w > width || g.h > height)) return null
  const grid = new Uint16Array(width * height)
  for (const group of reserved)
    for (const {x,y,w} of group.runs)
      grid.fill(x + w, y * width + x, y * width + x + w)
  const starts = new Map()
  const moves = []
  for (const from of order) {
    const key = from.area === from.w * from.h ? from.w * 8192 + from.h : null
    const start = starts.get(key) || 0
    let to
    search: for (let y = Math.floor(start / width); y <= height - from.h; y++) {
      let x = y === Math.floor(start / width) ? start % width : 0
      next: while (x <= width - from.w) {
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
      const row = (to.y + r.y - from.y) * width
      grid.fill(x + r.w, row + x, row + x + r.w)
    }
    moves.push({ from, to })
  }
  return moves
}

function layout(groups, width, height) {
  const orders = [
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
    const moves = place(order, width, height)
    if (moves) return moves
  }
  // A translated version of the source is always safe if its extent fits.
  const x = groups.reduce((v, g) => Math.min(v, g.x), Infinity)
  const y = groups.reduce((v, g) => Math.min(v, g.y), Infinity)
  if (groups.every((g) => g.right - x <= width && g.bottom - y <= height))
    return groups.map((from) => ({
      from,
      to: { x: from.x - x, y: from.y - y },
    }))
}

export function planAtlas(project, shrink = false) {
  const { w, h } = project.maps[0]
  if (project.maps.some((m) => m.w !== w || m.h !== h))
    throw Error('Packing requires maps with matching dimensions.')
  const { groups, used } = coverage(project.faces, w, h)
  let target = 8
  while (target * target < used) target *= 2
  groups.sort((a, b) => b.h - a.h || b.w - a.w || a.y - b.y || a.x - b.x)
  let width = shrink ? target : w,
    height = shrink ? target : h
  while (width <= 4096 && height <= 4096) {
    const moves = layout(groups, width, height)
    if (moves) return { used, target, width, height, moves }
    if (!shrink) break
    width *= 2
    height *= 2
  }
  throw Error('No square atlas fits within 4096 × 4096.')
}
