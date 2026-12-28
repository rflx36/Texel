import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyLayout, optimize } from '../src/atlas.js'
import { planAtlas } from '../src/packing.js'
import { layer, installStack, refreshPadding } from '../src/layers.js'

function rect(x, y, w, h) {
  return {
    points: [
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
    ],
    corners: [3, 0, 1, 1, 2, 3],
  }
}
function project(faces, side = 128) {
  return {
    faces,
    maps: Array.from({ length: 4 }, (_, index) => ({
      w: side,
      h: side,
      index,
      layers: ['Background', 'Paint'].map((name) => {
        const pixels = Uint8ClampedArray.from(
          { length: side * side * 4 },
          (_, i) => (i + index) % 251,
        )
        return layer(
          name,
          pixels,
          pixels.map((x) => 255 - x),
        )
      }),
    })),
  }
}

test('3,000 unique pixels including a shared L shape and a separate square fit 64 × 64', () => {
  // The previous box count was 60² + 25² = 4,225, forcing 128².
  const p = project([
    rect(5, 6, 60, 25),
    rect(5, 6, 25, 60),
    rect(97, 98, 25, 25),
    rect(5, 6, 60, 25),
  ])
  const old = p.maps.map((m) => m.layers)
  const plan = planAtlas(p, true)
  assert.deepEqual(
    [plan.used, plan.target, plan.width, plan.height],
    [3000, 64, 64, 64],
  )
  assert.equal(plan.moves.length, 2)
  assert.equal(p.maps[0].w, 128)
  assert.equal(applyLayout(p, plan), true)
  assert.deepEqual(
    p.faces.map((f) => f.points[0]),
    [
      [0, 0],
      [0, 0],
      [25, 25],
      [0, 0],
    ],
  )
  p.maps.forEach((m, i) => {
    assert.deepEqual([m.w, m.h], [64, 64])
    m.layers.forEach((l, j) => {
      for (const field of ['data', 'original']) {
        for (const [x, y, dx, dy] of [
          [5, 6, 0, 0],
          [64, 30, 59, 24],
          [29, 65, 24, 59],
          [97, 98, 25, 25],
          [121, 122, 49, 49],
        ]) {
          const src = (y * 128 + x) * 4,
            dst = (dy * 64 + dx) * 4
          assert.deepEqual(
            l[field].slice(dst, dst + 4),
            old[i][j][field].slice(src, src + 4),
          )
        }
      }
    })
  })
  assert.equal(optimize(p, true), false)
})

test('the same first-fit pass fills triangle gaps for Layout and Size', () => {
  const triangle = {
    points: [
      [8, 8],
      [16, 8],
      [8, 16],
    ],
    corners: [0, 1, 2],
  }
  const p = project([triangle, rect(0, 0, 4, 4)], 16)
  const plan = planAtlas(p, true)
  assert.deepEqual([plan.used, plan.width, plan.height], [36 + 16, 8, 8])
  assert.deepEqual(plan.moves[1].to, { x: 4, y: 4 })
  applyLayout(p, plan)
  assert.equal(optimize(p), false)
  assert.equal(planAtlas(p).used, 52)
})

test('power-of-two thresholds are inclusive, even for thousands of individual faces', () => {
  const faces = []
  const p = project(faces)
  // Keep all 1px regions distinct even beyond the fixture's 251-color cycle.
  const pixels = p.maps[0].layers[0].data
  for (let i = 0; i < 4097; i++) {
    pixels[i * 4] = i & 255
    pixels[i * 4 + 1] = i >> 8
  }
  for (const [count, expected] of [
    [1, 8],
    [64, 8],
    [65, 16],
    [256, 16],
    [257, 32],
    [1024, 32],
    [1025, 64],
    [3000, 64],
    [4096, 64],
    [4097, 128],
  ]) {
    while (faces.length < count) {
      const i = faces.length
      faces.push(rect(i % 128, Math.floor(i / 128), 1, 1))
    }
    const plan = planAtlas(p, true)
    assert.deepEqual(
      [plan.used, plan.target, plan.width],
      [count, expected, expected],
    )
    assert.deepEqual(plan.moves.at(-1).to, {
      x: (count - 1) % expected,
      y: Math.floor((count - 1) / expected),
    })
  }
})

test('sliver and subpixel UVs keep touched texels, including off-center samples', () => {
  const p = project([
    {
      points: [
        [0.9, 0.1],
        [7.1, 0.1],
        [1.1, 0.2],
      ],
      corners: [0, 1, 2],
    },
    rect(2, 0, 1, 1),
    rect(4.2, 1.2, 0.1, 0.1),
  ])
  const plan = planAtlas(p, true)
  assert.equal(plan.used, 9)
  assert.equal(plan.moves.length, 2)
})

test('the preview distinguishes area from the width required by a continuous strip', () => {
  const p = project([rect(30, 10, 65, 1)])
  const plan = planAtlas(p, true)
  assert.deepEqual([plan.used, plan.target, plan.width], [65, 16, 128])
  assert.equal(p.maps[0].w, 128)
  assert.deepEqual(p.faces[0].points[0], [30, 10])
})

test('Size links matching regions once while Layout and different layer data stay independent', () => {
  const p = project([rect(0, 0, 6, 6), rect(8, 8, 6, 6)], 16)
  for (const m of p.maps)
    for (const l of m.layers) {
      l.data.fill(8)
      l.original.fill(9)
    }
  assert.equal(planAtlas(p, false, 1).moves.length, 2)
  const extra = p.maps[3].layers[1]
  extra.visible = false
  for (const field of ['original', 'data']) {
    extra[field][(13 * 16 + 13) * 4]++
    assert.equal(planAtlas(p, true, 1).duplicates, 0)
    extra[field][(13 * 16 + 13) * 4]--
  }
  const plan = planAtlas(p, true, 1)
  assert.deepEqual([plan.used, plan.width, plan.duplicates], [36, 8, 1])
  applyLayout(p, plan)
  assert.deepEqual(p.faces[0].points, p.faces[1].points)
  assert.equal(planAtlas(p, true, 1).duplicates, 0)
})

function liveAtlas(faces) {
  const p = project(faces, 8)
  for (const m of p.maps) {
    const ctx = {
      putImageData(image, x, y, left = 0, top = 0, width = 8, height = 8) {
        for (let row = top; row < top + height; row++) {
          const start = (row * 8 + left) * 4
          m.canvas.data.set(
            image.data.subarray(start, start + width * 4),
            start,
          )
        }
      },
    }
    m.canvas = { data: new Uint8ClampedArray(256), getContext: () => ctx }
    m.texture = { needsUpdate: false }
    installStack(m, { width: 8, height: 8, data: new Uint8ClampedArray(256) })
  }
  return p
}

test('real 2D canvas and merged sampler contain padded edge and corner colors across all maps', () => {
  const p = liveAtlas([rect(2, 2, 2, 1), rect(6, 2, 1, 1)])
  for (const m of p.maps)
    new Uint32Array(m.data.buffer).set([11, 22, 0, 0, 33], 18)
  refreshPadding(p, 1)
  for (const m of p.maps) {
    const out = new Uint32Array(m.canvas.data.buffer)
    assert.deepEqual([...out.slice(8, 16)], [0, 11, 11, 22, 22, 33, 33, 33])
    assert.equal(out[18], 11)
    assert.equal(m.data[9 * 4], 0)
    assert.deepEqual(m.merged, m.canvas.data)
    assert.equal(m.texture.needsUpdate, true)
  }
})

test('painting an edge updates its entire padding and reducing the radius restores underlying paint', () => {
  const p = liveAtlas([rect(3, 3, 2, 1)])
  const m = p.maps[0]
  m.data[9 * 4] = 87
  refreshPadding(p, 2)
  assert.equal(m.paddingSources.filter((v) => v > 0).length, 28)
  assert.equal(m.paddingSources[27], -1)
  assert.equal(m.paddingSources[0], 0)
  m.texture.needsUpdate = false
  m.data.set([125, 41, 10, 255], 27 * 4)
  m.update({ dirty: true, left: 3, right: 3, top: 3, bottom: 3 })
  assert.deepEqual([...m.canvas.data.slice(36, 40)], [125, 41, 10, 255])
  assert.deepEqual(m.canvas.data, m.merged)
  assert.equal(m.texture.needsUpdate, true)
  refreshPadding(p, 1)
  assert.equal(m.canvas.data[9 * 4], 87)
  assert.equal(m.canvas.data[18 * 4], 125)
  refreshPadding(p, 0)
  assert.deepEqual(m.canvas.data, m.data)
  assert.equal(m.paddingSources, null)
})

test('moving or unassigning UVs clears stale padding from the shared canvas', () => {
  const p = liveAtlas([rect(0, 0, 1, 1)])
  const m = p.maps[0]
  m.data.set([255, 60, 10, 255], 0)
  m.data.set([70, 80, 90, 255], 63 * 4)
  refreshPadding(p, 1)
  assert.equal(m.canvas.data[4], 255)
  p.faces[0] = rect(7, 7, 1, 1)
  refreshPadding(p, 1)
  assert.equal(m.canvas.data[4], 0)
  assert.equal(m.canvas.data[62 * 4], 70)
  p.faces[0].points = null
  refreshPadding(p, 1)
  assert.deepEqual(m.canvas.data, m.data)
})
