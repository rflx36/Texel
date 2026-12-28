import { Box3, Matrix3, Ray, Vector3 } from 'three'
import { triangleRows } from './packing.js'
import { clamp, rgb } from './paint.js'

// The preview camera and lights are deliberately excluded from the bake.
// UV edits move samples on the canvas without changing object-space lighting.
const cache = new WeakMap()
const light = new Vector3(-0.42, 0.85, 0.32).normalize()
const up = new Vector3(0, 1, 0)
const right = new Vector3(1, 0, 0)
const directions = Array.from({ length: 20 }, (_, i) => {
  const r = Math.sqrt((i + 0.5) / 20),
    angle = i * 2.39996323
  return [r * Math.cos(angle), r * Math.sin(angle), Math.sqrt(1 - r * r)]
})

function buildTree(tris) {
  const box = new Box3()
  for (const t of tris)
    box.expandByPoint(t.a).expandByPoint(t.b).expandByPoint(t.c)
  if (tris.length <= 8) return { box, tris }
  const { x, y, z } = box.getSize(new Vector3())
  const axis = x > y && x > z ? 'x' : y > z ? 'y' : 'z'
  tris.sort((a, b) => a.center[axis] - b.center[axis])
  const mid = tris.length >> 1
  return {
    box,
    left: buildTree(tris.slice(0, mid)),
    right: buildTree(tris.slice(mid)),
  }
}

function geometry(project) {
  if (cache.has(project)) return cache.get(project)
  project.model.updateMatrixWorld(true)
  const tris = [],
    lookup = new Map()
  for (const f of project.faces) {
    const mesh = f.mesh,
      matrix = mesh.matrixWorld
    const attr = mesh.geometry.attributes.normal
    const nm = new Matrix3().getNormalMatrix(matrix)
    const vs = f.vertices.map((i) =>
      mesh.getVertexPosition(i, new Vector3()).applyMatrix4(matrix),
    )
    const ns =
      attr &&
      f.vertices.map((i) =>
        new Vector3().fromBufferAttribute(attr, i).applyNormalMatrix(nm),
      )
    const entries = []
    for (let j = 0; j < f.corners.length; j += 3) {
      const corners = f.corners.slice(j, j + 3)
      const [a, b, c] = corners.map((k) => vs[k])
      const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize()
      if (!normal.lengthSq()) normal.copy(up)
      if (matrix.determinant() < 0) normal.negate()
      const normals = corners.map((k, i) => {
        const n = attr && f.slots
          ? new Vector3().fromBufferAttribute(attr, f.slots[j + i]).applyNormalMatrix(nm)
          : ns?.[k]
        return n?.lengthSq() ? n : normal
      })
      const center = a
        .clone()
        .add(b)
        .add(c)
        .multiplyScalar(1 / 3)
      const t = { a, b, c, normal, normals, center, corners }
      entries.push(t)
      tris.push(t)
    }
    lookup.set(f.id, entries)
  }
  const tree = buildTree(tris)
  const scale = tree.box.getSize(new Vector3()).length() || 1
  const state = {
    tree,
    scale,
    lookup,
    center: tree.box.getCenter(new Vector3()),
  }
  cache.set(project, state)
  return state
}

function nearest(node, ray, source, best, temp) {
  if (
    !node.box.containsPoint(ray.origin) &&
    (!ray.intersectBox(node.box, temp) ||
      ray.origin.distanceToSquared(temp) >= best)
  )
    return best
  if (node.tris) {
    for (const t of node.tris) {
      if (t !== source && ray.intersectTriangle(t.a, t.b, t.c, false, temp))
        best = Math.min(best, ray.origin.distanceToSquared(temp))
    }
    return best
  }
  return nearest(
    node.right,
    ray,
    source,
    nearest(node.left, ray, source, best, temp),
    temp,
  )
}

// Interpolate a bounded lattice of cosine-weighted hemisphere samples.
// Cache per triangle so subsequent fills don't repeat the same ray casts.
function ambient(scene, t) {
  if (t.ambient) return t.ambient
  const { a, b, c, normal: n } = t
  const edge = Math.max(a.distanceTo(b), a.distanceTo(c), b.distanceTo(c))
  const steps = Math.max(1, Math.min(32, Math.ceil((44 * edge) / scene.scale)))
  const stride = steps + 1
  const field = new Float32Array(stride * stride).fill(-1)
  const tangent = new Vector3()
    .crossVectors(n, Math.abs(n.y) < 0.9 ? up : right)
    .normalize()
  const bitangent = new Vector3().crossVectors(n, tangent)
  const ray = new Ray(),
    temp = new Vector3(),
    distance = scene.scale * 0.13
  function sample(i, j) {
    const key = i * stride + j
    if (field[key] >= 0) return field[key]
    const u = i / steps,
      v = j / steps
    ray.origin
      .copy(a)
      .multiplyScalar(1 - u - v)
      .addScaledVector(b, u)
      .addScaledVector(c, v)
      .lerp(t.center, 0.002)
      .addScaledVector(n, scene.scale * 0.00002)
    let sum = 0
    for (const [x, y, z] of directions) {
      ray.direction
        .copy(n)
        .multiplyScalar(z)
        .addScaledVector(tangent, x)
        .addScaledVector(bitangent, y)
      const d = nearest(scene.tree, ray, t, distance * distance, temp)
      sum += 1 - Math.sqrt(d) / distance
    }
    // Preserve distance falloff even in a fully enclosed corner.
    field[key] = sum / directions.length
    return field[key]
  }
  t.ambient = (u, v) => {
    const x = u * steps,
      y = v * steps
    const i = Math.floor(x),
      j = Math.floor(y)
    const dx = x - i,
      dy = y - j
    if (i + j >= steps) return sample(i, j)
    const p = sample(i + 1, j),
      q = sample(i, j + 1)
    if (dx + dy <= 1 || i + j === steps - 1)
      return sample(i, j) * (1 - dx - dy) + p * dx + q * dy
    return sample(i + 1, j + 1) * (dx + dy - 1) + p * (1 - dy) + q * (1 - dx)
  }
  return t.ambient
}

// RGBA storage here holds form shadow, ambient occlusion and two continuous
// position coordinates. It travels with UV packing, history and project files.
export function* bakeSurface(project, targets, newPoints, w, h) {
  const scene = geometry(project)
  const bake = new Uint8ClampedArray(w * h * 4)
  const weights = new Float32Array(w * h)
  const p = new Vector3(),
    n = new Vector3()
  let done = 0
  for (const f of targets) {
    const uv = newPoints.get(f) || f.points
    for (const t of scene.lookup.get(f.id)) {
      const [a, b, c] = t.corners.map((k) => uv[k])
      const [na, nb, nc] = t.normals
      const bx = b[0] - a[0],
        by = b[1] - a[1],
        cx = c[0] - a[0],
        cy = c[1] - a[1]
      const det = bx * cy - by * cx
      const occlusion = ambient(scene, t)
      triangleRows(
        (row, left, right) => {
          const y = row + 0.5 - a[1]
          for (let col = left; col < right; col++) {
            const x = col + 0.5 - a[0],
              k = row * w + col,
              i = k * 4
            let u = det ? (x * cy - y * cx) / det : 1 / 3,
              v = det ? (y * bx - x * by) / det : 1 / 3
            // Shared and mirrored UVs can hold only one color. Blend the
            // surfaces instead of alternating winners across a shared patch.
            const weight = clamp(1 + 12 * Math.min(u, v, 1 - u - v), 0.01, 1)
            const mix = weight / (weights[k] + weight)
            weights[k] += weight
            u = clamp(u)
            v = clamp(v)
            if (u + v > 1) {
              u /= u + v
              v = 1 - u
            }
            p.copy(t.a)
              .multiplyScalar(1 - u - v)
              .addScaledVector(t.b, u)
              .addScaledVector(t.c, v)
              .sub(scene.center)
              .multiplyScalar(1 / scene.scale)
            n.copy(na)
              .multiplyScalar(1 - u - v)
              .addScaledVector(nb, u)
              .addScaledVector(nc, v)
              .normalize()
            const shade = clamp(0.45 - 0.52 * n.dot(light) - 0.24 * p.y)
            bake[i] += mix * (255 * shade - bake[i])
            bake[i + 1] += mix * (255 * occlusion(u, v) - bake[i + 1])
            bake[i + 2] += mix * (128 + 164 * (p.x + 0.48 * p.z) - bake[i + 2])
            bake[i + 3] += mix * (128 + 164 * (p.y - 0.42 * p.z) - bake[i + 3])
          }
        },
        a,
        b,
        c,
        w,
        h,
      )
    }
    yield ++done / targets.length
  }
  return bake
}

export const materialDefaults = {
  seed: 1,
  variation: 7,
  shadow: '#735879',
  shadowPower: 65,
  shadowSpread: 50,
  aoColor: '#563845',
  ao: 76,
  aoSpread: 50,
}
export function validMaterial(m) {
  return (
    m &&
    ['baseColor', 'shadow', 'aoColor'].every(
      (k) => typeof m[k] === 'string' && /^#[a-f0-9]{6}$/i.test(m[k]),
    ) &&
    ['Model', 'Face', 'Mesh'].includes(m.scope) &&
    Object.keys(materialDefaults).every(
      (k) =>
        typeof materialDefaults[k] !== 'number' ||
        (Number.isInteger(m[k]) &&
          m[k] >= 0 &&
          m[k] <= (k === 'seed' ? 999999 : 100)),
    )
  )
}

export function shadeLayer(layer, material) {
  const base = rgb(material.baseColor),
    shadow = rgb(material.shadow),
    ao = rgb(material.aoColor)
  const { bake } = layer
  const original = layer.original.slice(),
    data = layer.data.slice()
  const power = material.shadowPower / 100,
    strength = material.ao / 100
  const variation = material.variation / 100
  const form = [],
    contact = [],
    sx = [],
    sy = []
  for (let i = 0; i < 256; i++) {
    form[i] = power * (i / 255) ** (2 ** ((50 - material.shadowSpread) / 40))
    contact[i] = strength * (i / 255) ** (2 ** ((50 - material.aoSpread) / 40))
    sx[i] = Math.sin(i * 0.115 + material.seed * 1.79)
    sy[i] = Math.cos(i * 0.087 + material.seed * 3.11)
  }
  for (let i = 0; i < original.length; i += 4) {
    if (!original[i + 3]) continue
    const untouched =
      data[i] === original[i] &&
      data[i + 1] === original[i + 1] &&
      data[i + 2] === original[i + 2] &&
      data[i + 3] === original[i + 3]
    const shade = form[bake[i]],
      occlusion = contact[bake[i + 1]]
    const tint = 1 + variation * (sx[bake[i + 2]] + sy[bake[i + 3]]) * 0.5
    for (let j = 0; j < 3; j++) {
      original[i + j] =
        base[j] *
        tint *
        (1 - shade * (1 - shadow[j] / 255)) *
        (1 - occlusion * (1 - ao[j] / 255))
      if (untouched) data[i + j] = original[i + j]
    }
  }
  return { ...layer, data, original, diffuse: material }
}
