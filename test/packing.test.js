import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyLayout, optimize } from '../src/atlas.js'
import { planAtlas } from '../src/packing.js'
import { layer } from '../src/layers.js'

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
