import { BufferGeometry, BufferAttribute, Matrix3, Vector3 } from 'three'
import { syncUV } from './atlas.js'

// Imported nodes have stable preorder IDs even when names repeat. Store only
// overrides in the project, and always rebuild merges from the original data.
const originals = new WeakMap()
function source(project) {
  if (originals.has(project)) return originals.get(project)
  const records = []
  project.model.updateMatrixWorld(true)
  function visit(object, parent) {
    const id = records.length
    records.push({
      id,
      object,
      parent,
      name: object.name,
      world: object.matrixWorld.clone(),
      local: object.matrix.clone(),
      auto: object.matrixAutoUpdate,
      geometry: object.geometry,
      lookup: object.faceLookup,
    })
    for (const child of object.children) visit(child, id)
  }
  visit(project.model.children[0], null)
  originals.set(project, records)
  return records
}

export function sceneTree(project, state = project.hierarchy ?? {}) {
  const base = source(project)
  const nodes = base.map((r) => {
    const patch = state[r.id] ?? {}
    return {
      ...r,
      parent: patch.parent ?? r.parent,
      name: patch.name ?? r.name,
      into: patch.into,
      hide: !!patch.hide,
      lock: !!patch.lock,
      children: [],
      parts: [r],
    }
  })
  const check = (ok) => {
    if (!ok) throw Error('Invalid model hierarchy.')
  }
  for (const n of nodes) {
    check(typeof n.name === 'string')
    if (n.into != null) {
      check(Number.isInteger(n.into))
      const dest = nodes[n.into]
      check(n.id && isStatic(n) && dest && isStatic(dest) && dest.into == null)
      dest.parts.push(base[n.id])
    } else if (n.id) {
      check(Number.isInteger(n.parent))
      const parent = nodes[n.parent]
      check(parent && parent.into == null)
      parent.children.push(n)
    } else check(n.parent == null)
  }
  const rows = []
  function walk(n, depth, hidden, locked) {
    n.depth = depth
    n.hidden = hidden || n.hide
    n.locked = locked || n.lock
    n.label =
      n.name ||
      (n.object.isMesh ? 'Mesh ' + n.id : n.id ? 'Group ' + n.id : 'Scene root')
    n.start = rows.length
    rows.push(n)
    for (const child of n.children) walk(child, depth + 1, n.hidden, n.locked)
    n.end = rows.length
  }
  walk(nodes[0], 0, false, false)
  check(rows.length === nodes.filter((n) => n.into == null).length)
  return { nodes, rows }
}

function isStatic(n) {
  const o = n.object
  return (
    o.isMesh &&
    !o.isSkinnedMesh &&
    !o.isInstancedMesh &&
    !Object.keys(n.geometry.morphAttributes).length &&
    !n.geometry.index &&
    n.world.determinant() !== 0
  )
}

export function mergePlan(tree, node) {
  if (!node) return null
  const parent = tree.nodes[node.parent]
  if (node.object.isMesh && parent?.object.isMesh)
    return { target: parent, sources: [node], title: 'Merge into parent' }
  const meshes = tree.rows
    .slice(node.start, node.end)
    .filter((n) => n.object.isMesh)
  if (meshes.length > 1)
    return {
      target: meshes[0],
      sources: meshes.slice(1),
      title: 'Merge meshes',
    }
  return null
}

export function mergeState(project, plan) {
  if (!plan)
    throw Error('Choose a mesh parent or a group with multiple meshes.')
  const { target, sources } = plan
  const next = { ...project.hierarchy }
  for (const n of [target, ...sources]) {
    if (!isStatic(n)) throw Error('Only static meshes can be merged.')
    if (n.locked || n.hidden)
      throw Error('Unlock and show the meshes before merging.')
  }
  const removed = new Set(sources.map((n) => n.id))
  for (const n of sources) {
    for (const part of n.parts) next[part.id] = { into: target.id }
    for (const child of n.children)
      if (!removed.has(child.id))
        next[child.id] = { ...next[child.id], parent: target.id }
  }
  return next
}

function buildMesh(node) {
  const count = node.parts.reduce(
    (sum, p) => sum + p.geometry.attributes.position.count,
    0,
  )
  const geometry = new BufferGeometry(),
    lookup = [],
    faces = []
  const positions = new BufferAttribute(new Float32Array(count * 3), 3)
  const normals = new BufferAttribute(new Float32Array(count * 3), 3)
  geometry.setAttribute('position', positions)
  geometry.setAttribute('normal', normals)
  geometry.setAttribute(
    'uv',
    new BufferAttribute(new Float32Array(count * 2), 2),
  )
  const v = new Vector3()
  let offset = 0
  for (const part of node.parts) {
    const matrix = node.world.clone().invert().multiply(part.world)
    const normalMatrix = new Matrix3().getNormalMatrix(matrix)
    const mirrored = matrix.determinant() < 0
    const slot = (i) => offset + i + (mirrored ? [0, 1, -1][i % 3] : 0)
    const { position, normal } = part.geometry.attributes
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i).applyMatrix4(matrix)
      positions.setXYZ(slot(i), v.x, v.y, v.z)
      v.fromBufferAttribute(normal, i).applyNormalMatrix(normalMatrix)
      normals.setXYZ(slot(i), v.x, v.y, v.z)
    }
    for (const f of part.lookup) lookup.push(f)
    for (const [face, data] of part.faces) {
      faces.push([
        face,
        {
          mesh: node.object,
          start: data.start + offset,
          vertices: data.vertices.map(slot),
          slots: data.slots?.map((i) => i + offset),
          corners: mirrored
            ? data.corners.map((_, i, a) => a[i + [0, 1, -1][i % 3]])
            : data.corners,
        },
      ])
    }
    offset += position.count
  }
  return { geometry, lookup, faces }
}

// A mesh's original triangles never change identity. UV edits, focus and
// history all refer to the same face objects across merges and undo.
export function applyHierarchy(project, state) {
  const { rows, nodes } = sceneTree(project, state)
  const base = source(project)
  const builds = new Map()
  for (const n of rows) {
    const key = n.parts.map((p) => p.id).join()
    if (n.parts.length === 1 || base[n.id].key === key) continue
    for (const p of n.parts)
      p.faces ??= Array.from(new Set(p.lookup), (face) => {
        const { mesh, start, vertices, corners, slots } = face
        return [face, { mesh, start, vertices, corners, slots }]
      })
    builds.set(n.id, { ...buildMesh(n), key })
  }
  let geometryChanged = builds.size > 0
  for (const r of base) {
    const o = r.object
    if (
      r.key &&
      (builds.has(r.id) ||
        state[r.id]?.into != null ||
        nodes[r.id].parts.length === 1)
    ) {
      geometryChanged = true
      o.geometry.dispose()
      o.geometry = r.geometry
      o.faceLookup = r.lookup
      r.key = null
      for (const p of r.merged)
        for (const [face, data] of p.faces) Object.assign(face, data)
      r.merged = null
    }
  }
  const hierarchyChanged = base.some((r) => {
    const parent = state[r.id]?.parent ?? r.parent
    return (
      r.id &&
      r.object.parent !==
        (state[r.id]?.into != null ? null : base[parent].object)
    )
  })
  if (hierarchyChanged)
    for (const r of base) if (r.id) r.object.removeFromParent()
  for (const n of rows) {
    const o = n.object,
      r = base[n.id]
    if (hierarchyChanged && n.id) {
      const parent = base[n.parent]
      parent.object.add(o)
      o.matrixAutoUpdate = n.parent === r.parent ? r.auto : false
      if (n.parent === r.parent) o.matrix.copy(r.local)
      else o.matrix.copy(parent.world).invert().multiply(r.world)
      o.matrix.decompose(o.position, o.quaternion, o.scale)
    }
    o.name = n.name
    if (!o.isMesh) continue
    // Camera and raycaster use layer zero. Export still includes hidden meshes.
    if (n.hidden) o.layers.disable(0)
    else o.layers.enable(0)
    o.texelLocked = n.locked
    const built = builds.get(n.id)
    if (built) {
      r.key = built.key
      r.merged = n.parts
      o.geometry = built.geometry
      o.faceLookup = built.lookup
      for (const [face, data] of built.faces) Object.assign(face, data)
    }
  }
  project.model.updateMatrixWorld(true)
  project.meshes = rows.filter((n) => n.object.isMesh).map((n) => n.object)
  project.hierarchy = state
  if (geometryChanged) syncUV(project)
}

export function disposeMeshes(project) {
  const all = new Set(project.meshes.map((m) => m.geometry))
  for (const r of originals.get(project) ?? [])
    if (r.object.isMesh) all.add(r.geometry)
  for (const g of all) g.dispose()
}
