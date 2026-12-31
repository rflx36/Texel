import { Mesh, PlaneGeometry } from 'three'
import { setupFaces } from '../src/atlas.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { installStack, solid, editLayer } from '../src/layers.js'
import { startStroke, strokeEntry, updateStroke } from '../src/materialBrush.js'
import { encodeSession, decodeSession, swapPaint } from '../src/session.js'

const colors = [['#d32569'], ['#ff8080'], ['#333333'], ['#ffffff']]
const cfg = {
  tool: 'Brush',
  size: 1,
  hardness: 100,
  shape: 'Square',
  opacity: 100,
  color: colors[0][0],
  end: '#000000',
}
const all = { enabled: true, 1: true, 2: true, 3: true }
function scene(sizes = [16, 16, 16, 16]) {
  const maps = sizes.map((w, index) => {
    const ctx = {
      createImageData: (width, height) => ({
        width,
        height,
        data: new Uint8ClampedArray(width * height * 4),
      }),
      putImageData() {},
    }
    return installStack(
      {
        w,
        h: w,
        index,
        texture: { dispose() {} },
        canvas: { getContext: () => ctx },
      },
      { width: w, height: w, data: solid(w, w, index) },
    )
  })
  const mesh = new Mesh(new PlaneGeometry().toNonIndexed())
  mesh.geometry.userData.polygons = [[0, [0, 1, 2, 2, 1, 3]]]
  const p = { maps, meshes: [mesh], name: 'Brush', buffer: new ArrayBuffer(4) }
  setupFaces(p)
  return p
}
function run(p, opts = all, settings = cfg) {
  const stroke = startStroke(p, p.maps[0], settings, opts, colors)
  stroke.dab({ x: 6, y: 4 })
  updateStroke(stroke, true)
  return strokeEntry(stroke)
}
function sample(m, x = 6, y = 4) {
  const i = (m.w * y + x) * 4
  return Array.from(m.merged.slice(i, i + 4))
}

test('material stroke uses active layers with one undo and redo, and restores history after reload', async () => {
  const p = scene()
  const metallic = p.maps[3]
  editLayer(metallic, 'add', metallic.active)
  const entry = run(p)
  assert.deepEqual(sample(p.maps[0]), [211, 37, 105, 255])
  assert.deepEqual(sample(p.maps[1]), [255, 128, 128, 255])
  assert.deepEqual(sample(p.maps[2]), [51, 51, 51, 255])
  assert.deepEqual(sample(metallic), [255, 255, 255, 255])
  assert.equal(metallic.layers[0].data[(4 * 16 + 6) * 4], 0)
  const painted = p.maps.map((m) => m.merged.slice())
  const bytes = encodeSession(
    p,
    { undo: [entry], redo: [] },
    { configs: { materialBrush: all } },
  )
  const q = await decodeSession(bytes, () => scene())
  const restored = q.restored.history.undo[0]
  swapPaint(q, restored)
  q.maps.forEach((m) => assert.deepEqual(m.merged, solid(16, 16, m.index)))
  swapPaint(q, restored)
  q.maps.forEach((m) => assert.deepEqual(m.merged, painted[m.index]))
})

test('an empty material map adopts base dimensions on first covered pixel, including history and UVs', async () => {
  const create = () => scene([16, 4, 8, 32])
  const p = create(),
    points = p.faces[0].points
  const opts = { enabled: true, 2: true }
  const missed = run(p, opts, { ...cfg, focusMask: new Uint8Array(256) })
  assert.equal(missed, undefined)
  assert.equal(p.maps[2].w, 8)
  const entry = run(p, opts)
  assert.deepEqual(
    p.maps.map((m) => m.w),
    [16, 4, 16, 32],
  )
  assert.equal(p.faces[0].points, points)
  assert.deepEqual(sample(p.maps[2]), [51, 51, 51, 255])
  assert.deepEqual(sample(p.maps[2], 0, 0), [191, 191, 191, 255])
  swapPaint(p, entry)
  assert.equal(p.maps[2].w, 8)
  const q = await decodeSession(
    encodeSession(p, { undo: [], redo: [entry] }, {}),
    create,
  )
  swapPaint(q, q.restored.history.redo[0])
  assert.equal(q.maps[2].w, 16)
  assert.deepEqual(sample(q.maps[2]), [51, 51, 51, 255])
})

test('a populated channel preserves its native resolution and receives the same UV footprint', () => {
  const p = scene([16, 16, 8, 32])
  const [, , rough, metal] = p.maps
  rough.data[0] = 22
  metal.data[0] = 7
  run(p, { enabled: true, 2: true, 3: true })
  assert.equal(rough.w, 8)
  assert.equal(metal.w, 32)
  assert.equal(sample(rough, 0, 0)[0], 22)
  assert.equal(sample(metal, 0, 0)[0], 7)
  assert.equal(sample(rough, 3, 2)[0], 51)
  for (const x of [12, 13])
    for (const y of [8, 9]) assert.equal(sample(metal, x, y)[0], 255)
  assert.equal(sample(metal, 14, 9)[0], 0)
})

test('disabled channels, separate map edits, lock checks and cancel preserve pixels', () => {
  const p = scene()
  const [base, norm, rough, metal] = p.maps
  metal.current.locked = true
  assert.throws(() => run(p), /Metallic/)
  assert.deepEqual(base.data, solid(16, 16, 0))
  for (const opts of [
    {},
    { enabled: false, 1: true, 2: true, 3: true },
    { enabled: true },
  ]) {
    const entry = run(p, opts)
    assert.equal(entry.channels, undefined)
    swapPaint(p, entry)
  }
  const stroke = startStroke(p, rough, cfg, all, colors)
  assert.equal(stroke.channels, undefined)
  const active = startStroke(p, base, cfg, { enabled: true, 2: true }, colors)
  active.dab({ x: 6, y: 4 })
  updateStroke(active)
  assert.equal(sample(rough)[0], 51)
  assert.deepEqual(norm.data, solid(16, 16, 1))
  assert.deepEqual(metal.data, solid(16, 16, 3))
  swapPaint(p, strokeEntry(active))
  p.maps.forEach((m) => assert.deepEqual(m.merged, solid(16, 16, m.index)))
})

test('textured tips share feathered coverage, rotation, focus and clipping without changing material values', () => {
  const p = scene()
  const [base, , , metal] = p.maps
  const mask = new Uint8Array(256).fill(128)
  const focusMask = mask.map((_, i) => (i % 16 < 10 ? 1 : 0))
  const settings = {
    ...cfg,
    color: '#ffffff',
    tip: 'Grunge',
    size: 10,
    seed: 1524,
    rotation: 37,
    opacity: 70,
    selection: { x: 0, y: 0, w: 16, h: 16, mask },
    focusMask,
    clip: { x: 0, y: 2, w: 16, h: 12 },
  }
  const stroke = startStroke(
    p,
    base,
    settings,
    { enabled: true, 3: true },
    colors,
  )
  stroke.dab({ x: 4, y: 4 })
  stroke.line({ x: 4, y: 4 }, { x: 12, y: 12 })
  updateStroke(stroke, true)
  assert.deepEqual(base.merged, metal.merged)
  assert.ok(metal.merged.some((v, i) => i % 4 === 0 && v > 0))
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 16; x++) {
      const value = sample(metal, x, y)[0]
      assert.ok(value <= 90)
      if (x >= 10 || y < 2 || y >= 14) assert.equal(value, 0)
    }
})
