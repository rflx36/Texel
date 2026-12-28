import { Vector3 } from 'three'

// Keep FBX draw order intact. A combined face owns a list of original
// triangle slots, which can be separated by unrelated triangles in the FBX.
export function joinCoplanar(faces, preserveUV) {
  if (faces.length < 2) return faces
  const { position, uv } = faces[0].mesh.geometry.attributes
  const edges = new Map(),
    parents = faces.map((_, i) => i)
  function root(i) {
    while (parents[i] !== i) {
      parents[i] = parents[parents[i]]
      i = parents[i]
    }
    return i
  }
  const records = faces.map((f) => {
    const vs = f.vertices.map((i) =>
      new Vector3().fromBufferAttribute(position, i),
    )
    const keys = vs.map((v, j) => {
      const i = f.vertices[j]
      return (
        v.toArray().join(',') +
        (preserveUV && uv ? '/' + uv.getX(i) + ',' + uv.getY(i) : '')
      )
    })
    const normal = new Vector3()
    let valid = true
    for (let j = 0; j < f.corners.length; j += 3) {
      const [a, b, c] = f.corners.slice(j, j + 3).map((k) => vs[k])
      const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize()
      if (!n.lengthSq() || (j && normal.dot(n) < 1 - 1e-8)) valid = false
      if (!j) normal.copy(n)
    }
    return { keys, normal, valid }
  })
  records.forEach(({ keys, valid }, i) => {
    if (!valid) return
    keys.forEach((a, j) => {
      const b = keys[(j + 1) % keys.length]
      const key = a < b ? a + '|' + b : b + '|' + a
      if (!edges.has(key)) edges.set(key, [])
      edges.get(key).push([i, a, b])
    })
  })
  for (const list of edges.values()) {
    if (list.length !== 2) continue
    const [[i, a, b], [j, c, d]] = list
    if (a !== d || b !== c || !!faces[i].points !== !!faces[j].points) continue
    const left = root(i),
      right = root(j)
    if (records[left].normal.dot(records[right].normal) >= 1 - 1e-8)
      parents[right] = left
  }
  const groups = new Map()
  faces.forEach((_, i) => {
    const id = root(i)
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id).push(i)
  })
  return [...groups.values()].map((group) => {
    const first = faces[group[0]]
    if (group.length === 1) return first
    const ids = new Map(),
      vertices = [],
      slots = [],
      corners = []
    const points = first.points ? [] : null
    for (const i of group) {
      const f = faces[i]
      const local = records[i].keys.map((key, j) => {
        if (!ids.has(key)) {
          ids.set(key, vertices.length)
          vertices.push(f.vertices[j])
          if (points) points.push(f.points[j])
        }
        return ids.get(key)
      })
      f.corners.forEach((k, j) => {
        corners.push(local[k])
        slots.push(f.start + j)
      })
    }
    return { ...first, vertices, corners, points, slots }
  })
}

export function faceEdges(face) {
  if (face.edges) return face.edges
  const pairs = new Map(),
    inner = []
  const { corners } = face
  for (let i = 0; i < corners.length; i += 3)
    for (let j = 0; j < 3; j++) {
      const a = corners[i + j],
        b = corners[i + ((j + 1) % 3)]
      const key = a < b ? a + '/' + b : b + '/' + a
      if (pairs.has(key)) {
        pairs.delete(key)
        inner.push([a, b])
      } else pairs.set(key, [a, b])
    }
  return (face.edges = { outer: [...pairs.values()], inner })
}

export function planarProjection(face, vs) {
  const [a, b, c] = face.corners.slice(0, 3).map((i) => vs[i])
  const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize()
  const u = new Vector3()
  for (const [i, j] of faceEdges(face).outer) {
    const edge = vs[j].clone().sub(vs[i])
    if (edge.lengthSq() > u.lengthSq()) u.copy(edge)
  }
  u.normalize()
  const v = normal.cross(u).normalize()
  return vs.map((p) => {
    const delta = p.clone().sub(a)
    return [delta.dot(u), delta.dot(v)]
  })
}
