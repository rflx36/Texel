import test from 'node:test'
import assert from 'node:assert/strict'
import { Stroke, stats, swap, rectangle, normal, rgb } from '../src/paint.js'

function setup(options = {}, index = 0) {
  const w = 12,
    h = 12,
    data = new Uint8ClampedArray(w * h * 4)
  for (let i = 3; i < data.length; i += 4) data[i] = 255
  const map = { w, h, index, data, original: data.slice() }
  const draw = (config = {}) =>
    new Stroke(map, {
      tool: 'Brush',
      size: 1,
      opacity: 100,
      color: '#ffffff',
      end: '#000000',
      hardness: 100,
      shape: 'Square',
      contiguous: true,
      tolerance: 0,
      ...options,
      ...config,
    })
  const read = (x, y) =>
    Array.from(data.slice((x + w * y) * 4, (x + w * y + 1) * 4))
  return { map, draw, read }
}
test('exact pixel brush and history round trip', () => {
  const { map, draw, read } = setup({ size: 4 }),
    s = draw()
  s.dab({ x: 6, y: 6 })
  assert.equal(map.data.filter((v, i) => i % 4 === 0 && v === 255).length, 16)
  assert.deepEqual(read(6, 6), [255, 255, 255, 255])
  let p = s.patch()
  swap(p)
  assert.deepEqual(map.data, map.original)
  swap(p)
  assert.equal(stats(map.data).unique, 2)
})
test('opacity is applied once per gesture, restore and transparent erase differ', () => {
  const { draw, read } = setup(),
    s = draw({ opacity: 50 }),
    p = { x: 1, y: 4 }
  s.dab(p)
  s.dab(p)
  assert.equal(read(1, 4)[0], 128)
  draw({ tool: 'Eraser', erase: 'Transparent' }).dab(p)
  assert.equal(read(1, 4)[3], 0)
  draw({ tool: 'Eraser', erase: 'Restore' }).dab(p)
  assert.deepEqual(read(1, 4), [0, 0, 0, 255])
})
test('marquee clips a fill and a linear gradient', () => {
  const { draw, read } = setup({
    selection: rectangle({ x: 5, y: 6 }, { x: 1, y: 3 }),
  })
  draw().fill({ x: 2, y: 4 })
  assert.equal(read(3, 6)[0], 255)
  assert.equal(read(3, 7)[0], 0)
  draw().gradient({ x: 1, y: 3 }, { x: 5, y: 3 })
  assert.equal(read(3, 5)[0], 128)
  assert.equal(read(1, 1)[0], 0)
})
test('flood fill stops at boundaries and the noncontiguous option crosses them', () => {
  const { draw, read } = setup()
  draw().line({ x: 5, y: -1 }, { x: 5, y: 11 })
  draw({ color: '#ff2233' }).fill({ x: 1, y: 1 })
  assert.equal(read(8, 2)[0], 0)
  draw({ color: '#666666', tolerance: 255, contiguous: false }).fill({
    x: 0,
    y: 0,
  })
  assert.deepEqual(read(8, 2), [102, 102, 102, 255])
})
test('normal gradients stay unit length and scalar gradients remain achromatic', () => {
  const { draw, read } = setup(
    { color: normal(0.75, 0), end: normal(0, 0.85) },
    1,
  )
  draw().gradient({ x: 1, y: 0 }, { x: 10, y: 0 })
  for (let x = 0; x < 12; x++)
    assert.ok(
      Math.abs(
        Math.hypot(
          ...read(x, 2)
            .slice(0, 3)
            .map((n) => n / 127.5 - 1),
        ) - 1,
      ) < 0.01,
    )
  const g = setup({ gradientBrush: true, size: 7 }, 3)
  g.draw().dab({ x: 6, y: 6 })
  assert.equal(g.read(6, 6)[0], 255)
  assert.ok(g.read(8, 6)[0] < 255)
  assert.equal(new Set(g.read(8, 6).slice(0, 3)).size, 1)
})
test('soft brush, radial gradient and unique RGB statistics ignore invisible texels', () => {
  const { draw, read, map } = setup({ shape: 'Round', size: 7, hardness: 0 })
  draw().dab({ x: 5, y: 5 })
  assert.ok(read(7, 5)[0] < read(6, 5)[0])
  draw({ gradient: 'Radial' }).gradient({ x: 5, y: 5 }, { x: 7, y: 5 })
  assert.equal(read(6, 5)[0], read(5, 6)[0])
  assert.equal(stats(map.data).bits, 2)
  assert.equal(stats(new Uint8Array([1, 2, 3, 0, 1, 2, 5, 255])).unique, 1)
})
