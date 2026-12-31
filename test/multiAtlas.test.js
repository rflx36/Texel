import test from 'node:test'
import assert from 'node:assert/strict'
import { Group, Mesh, PlaneGeometry } from 'three'
import { unzipSync } from 'fflate'
import { planAtlas } from '../src/packing.js'
import { applyLayout, setupFaces, syncUV } from '../src/atlas.js'
import { installStack, solid, refreshPadding } from '../src/layers.js'
import {
  capture,
  swapSnapshot,
  encodeSession,
  decodeSession,
} from '../src/session.js'
import { mapDownload, glbDownload } from '../src/output.js'

class Canvas {
  constructor(width, height) {
    Object.assign(this, { width, height })
  }
  getContext() {
    return this
  }
  createImageData(width, height) {
    return { width, height, data: new Uint8ClampedArray(width * height * 4) }
  }
  putImageData() {}
  drawImage(src, x, y) {
    this.origin = x
  }
  translate() {}
  scale() {}
  toBlob(cb) {
    cb(new Blob([[this.width, this.height, this.origin].join(',')]))
  }
  convertToBlob() {
    return Promise.resolve(new Blob(['png'], { type: 'image/png' }))
  }
}
function scene() {
  const meshes = ['Body', 'Tip'].map((name) => {
    const mesh = new Mesh(new PlaneGeometry().toNonIndexed())
    mesh.geometry.userData.polygons = [[0, [0, 1, 2, 2, 1, 3]]]
    mesh.name = name
    return mesh
  })
  const model = new Group().add(new Group().add(...meshes))
  const maps = [0, 1, 2, 3].map((index) =>
    installStack(
      {
        w: 64,
        h: 64,
        index,
        canvas: new Canvas(64, 64),
        texture: { dispose() {} },
      },
      { width: 64, height: 64, data: solid(64, 64, index) },
    ),
  )
  const p = {
    maps,
    meshes,
    model,
    creator: true,
    name: 'Unit',
    buffer: new ArrayBuffer(2),
  }
  setupFaces(p)
  p.faces[0].points = [
    [3, 4],
    [14, 4],
    [3, 14],
    [14, 14],
  ]
  p.faces[1].points = [
    [21, 22],
    [25, 22],
    [21, 26],
    [25, 26],
  ]
  maps[0].data.set([201, 5, 0, 255], 4 * (4 * 64 + 3))
  maps[0].data.set([30, 40, 50, 255], 4 * (22 * 64 + 21))
  syncUV(p)
  return p
}
function pack(p, shrink = false, multi = true) {
  const result = planAtlas(p, shrink, 1, multi)
  applyLayout(p, result)
  syncUV(p)
  p.maps.forEach((m) => m.update())
  refreshPadding(p, 1)
  return result
}
test('both commands pack half and quarter pages, including local UVs, padding and recovery', async () => {
  const p = scene()
  const item = {
    map: p.maps[0],
    type: 'atlas',
    before: capture(p, null, 'atlas'),
  }
  pack(p)
  assert.deepEqual(
    p.pages.map((page) => page.w),
    [32, 16],
  )
  assert.deepEqual(
    p.meshes.map((m) => m.atlasIndex),
    [0, 1],
  )
  assert.equal(p.meshes[1].geometry.attributes.uv.getX(0), 1 / 16)
  assert.equal(p.meshes[1].geometry.attributes.uv.getY(0), 15 / 16)
  assert.equal(p.maps[0].merged[0], 201)
  assert.equal(p.maps[0].merged[32 * 4], 30)
  assert.equal(p.maps[0].data[(48 + 33) * 4], 30)
  const q = await decodeSession(
    encodeSession(p, { undo: [item], redo: [] }, {}),
    scene,
  )
  assert.equal(q.pages[1].w, 16)
  const saved = q.restored.history.undo[0]
  swapSnapshot(q, saved)
  assert.equal(q.pages, null)
  assert.equal(q.maps[0].w, 64)
  swapSnapshot(q, saved)
  assert.equal(q.meshes[1].atlasIndex, 1)
  pack(q)
  assert.equal(q.pages[0].w, 32)
  pack(q, true)
  assert.deepEqual(
    q.pages.map((page) => page.w),
    [16, 8],
  )
  assert.equal(q.faces[1].points[1][0] - q.faces[1].points[0][0], 4)
  pack(q, false, false)
  assert.equal(q.pages, null)
  assert.equal(q.maps[0].w, 32)
})

test('shared islands stay together, deduplicated aliases follow their mesh and failed fits leave all data untouched', () => {
  const p = scene()
  const small = p.faces[1]
  const copy = { ...small, points: small.points.map(([x, y]) => [x + 10, y]) }
  p.faces.push(copy)
  p.maps[0].data.set([30, 40, 50, 255], 4 * (22 * 64 + 31))
  const plan = planAtlas(p, true, 1, true)
  assert.equal(plan.duplicates, 1)
  assert.equal(plan.moves.length, 2)
  const normal = planAtlas(p, false, 1, true)
  assert.equal(normal.moves.filter((m) => m.to.x >= 32).length, 2)
  const before = p.maps[0].data.slice()
  const points = p.faces.map((f) => f.points)
  assert.throws(() => planAtlas(p, false, 2048, true), /do not fit/)
  assert.deepEqual(p.maps[0].data, before)
  assert.deepEqual(
    p.faces.map((f) => f.points),
    points,
  )
  copy.points = p.faces[0].points
  assert.ok(planAtlas(p, false, 1, true).fallback)
})

test('ZIP includes both page crops and GLB carries separate materials with distinct textures', async (t) => {
  globalThis.OffscreenCanvas = Canvas
  globalThis.FileReader = class {
    async readAsArrayBuffer(blob) {
      this.result = await blob.arrayBuffer()
      this.onloadend()
    }
  }
  t.after(() => {
    delete globalThis.OffscreenCanvas
    delete globalThis.FileReader
  })
  const p = scene()
  pack(p)
  const zip = await mapDownload(p, -1)
  const files = unzipSync(new Uint8Array(await zip.blob.arrayBuffer()))
  assert.equal(
    new TextDecoder().decode(files['Unit_Primary_BaseColor.png']),
    '32,32,0',
  )
  assert.equal(
    new TextDecoder().decode(files['Unit_Secondary_BaseColor.png']),
    '16,16,32',
  )
  const data = await (await glbDownload(p)).arrayBuffer()
  const end = 20 + new DataView(data).getUint32(12, true)
  const gltf = JSON.parse(new TextDecoder().decode(data.slice(20, end)))
  assert.deepEqual(
    gltf.materials.map((m) => m.name),
    ['Primary', 'Secondary'],
  )
  assert.deepEqual(
    gltf.meshes.map((m) => m.primitives[0].material),
    [0, 1],
  )
  assert.equal(gltf.images.length, 2)
})

test('shared mode grows the secondary first, then uses one full atlas, then a larger pair', () => {
  const rect = (x, y, w, h) => [
    [x, y],
    [x + w, y],
    [x, y + h],
    [x + w, y + h],
  ]
  for (const shrink of [false, true]) {
    const p = scene()
    p.faces[0].points = rect(0, 0, 28, 28)
    p.faces[1].points = rect(32, 0, 24, 24)
    pack(p, shrink)
    assert.deepEqual(
      p.pages.map((page) => page.w),
      [32, 32],
    )
    assert.equal(p.meshes[1].geometry.attributes.uv.getX(0), 1 / 32)
    assert.equal(p.meshes[1].geometry.attributes.uv.getY(0), 31 / 32)
    const single = scene()
    single.faces[0].points = rect(0, 0, 38, 38)
    single.faces[1].points = rect(42, 0, 18, 18)
    const plan = pack(single, shrink)
    assert.equal(plan.fallback, true)
    assert.equal(single.pages, null)
    assert.equal(single.maps[0].w, 64)
    const overflow = scene()
    overflow.faces[0].points = rect(0, 0, 50, 56)
    overflow.faces[1].points = rect(52, 0, 12, 20)
    pack(overflow, shrink)
    assert.deepEqual(
      overflow.pages.map((page) => page.w),
      [64, 32],
    )
  }
})

test('large islands get both pages before 80 small details can force an upgrade', () => {
  const sizes = [
    [24, 24],
    [11, 11],
    [16, 8],
    [8, 15],
    ...Array(80).fill([1, 1]),
  ]
  const data = new Uint8ClampedArray(64 * 64 * 4)
  const faces = sizes.map(([w, h], i) => {
    const x = [0, 28, 44, 0][i] ?? i % 60
    const y = i < 3 ? 0 : i === 3 ? 26 : 48 + Math.floor(i / 60)
    data[(y * 64 + x) * 4] = i + 1
    return {
      mesh: {},
      points: [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
      ],
      corners: [0, 1, 2, 0, 2, 3],
    }
  })
  const project = {
    maps: [{ w: 64, h: 64, layers: [{ data, original: data }] }],
    faces,
  }
  for (const shrink of [false, true]) {
    const plan = planAtlas(project, shrink, 0, true)
    assert.deepEqual([plan.width, plan.height], [48, 32])
    assert.equal(plan.moves.length, 84)
    assert.equal(
      plan.moves.find((m) => m.from.faces.includes(faces[1])).to.x,
      32,
    )
    const seen = new Set()
    for (const { from, to } of plan.moves) {
      const right = to.x >= 32
      assert.ok(to.x + from.w <= (right ? 48 : 32))
      assert.ok(to.y + from.h <= (right ? 16 : 32))
      for (let y = 0; y < from.h; y++)
        for (let x = 0; x < from.w; x++) {
          const key = (to.y + y) * 48 + to.x + x
          assert.ok(!seen.has(key))
          seen.add(key)
        }
    }
  }
})

test('Optimize size shares matching islands locally without joining independent meshes', () => {
  const p = scene()
  const small = p.faces[1]
  const duplicate = {
    ...small,
    mesh: p.meshes[0],
    points: small.points.map(([x, y]) => [x + 10, y]),
  }
  const samePage = {
    ...small,
    points: small.points.map(([x, y]) => [x + 20, y]),
  }
  p.faces[0].points = [
    [0, 0],
    [24, 0],
    [0, 24],
    [24, 24],
  ]
  const secondLarge = {
    ...small,
    points: [
      [30, 30],
      [54, 30],
      [30, 54],
      [54, 54],
    ],
  }
  p.faces[0].points = p.faces[0].points.map(([x, y]) => [x, y + 30])
  p.maps[0].data[4 * 64 * 30] = 77
  p.faces.push(duplicate, samePage, secondLarge)
  for (const x of [31, 41])
    p.maps[0].data.set([30, 40, 50, 255], 4 * (22 * 64 + x))
  const plan = planAtlas(p, true, 1, true)
  assert.ok(plan.full)
  assert.equal(plan.duplicates, 1)
  assert.equal(plan.used, 2 * 24 * 24 + 16 + 16)
  applyLayout(p, plan)
  assert.deepEqual(small.points, samePage.points)
  assert.notDeepEqual(small.points, duplicate.points)
  for (const face of [small, duplicate]) {
    const [x, y] = face.points[0]
    assert.equal(p.maps[0].data[(y * p.maps[0].w + x) * 4], 30)
  }
})
