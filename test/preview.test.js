import test from 'node:test'
import assert from 'node:assert/strict'
import { tips, brushVariation } from '../src/brushes.js'
import { previewDab } from '../src/brushPreview.js'
import { Stroke } from '../src/paint.js'
import { layer, compose, solid } from '../src/layers.js'

function scene(index) {
  const w = 191,
    h = 217
  const ground = layer('Base', solid(w, h, index))
  const brush = layer('Paint', new Uint8ClampedArray(w * h * 4))
  brush.opacity = 86
  brush.blend = 'Screen'
  const top = layer('Wash', solid(w, h, 0, false))
  top.opacity = 14
  const map = {
    w,
    h,
    index,
    layers: [ground, brush, top],
    current: brush,
    active: brush.id,
    data: brush.data,
    merged: new Uint8ClampedArray(w * h * 4),
  }
  compose(map)
  return map
}
const base = {
  tool: 'Brush',
  tip: 'Grunge',
  color: '#fb8340',
  end: '#1a3057',
  opacity: 71,
  seed: 13579,
  shape: 'Round',
  hardness: 50,
  size: 28,
  gradientBrush: true,
}

test('all textured tips preview the exact composited first click without changing stored paint', () => {
  for (const [i, tip] of tips.filter((t) => t.spacing).entries()) {
    const m = scene(i % 4)
    const point = { x: 86, y: 65 }
    const settings = {
      ...base,
      tip: tip.name,
      seed: i * 417,
      shape: i % 2 ? 'Square' : 'Round',
      focusMask: Uint8Array.from({ length: m.w * m.h }, (_, k) =>
        k % m.w > 70 ? 1 : 0,
      ),
      selection: {
        x: 41,
        y: 49,
        w: 90,
        h: 90,
        mask: Uint8Array.from({ length: m.w * m.h }, (_, k) => 128 + (k % 128)),
      },
      clip: { x: 52, y: 50, w: 41, h: 62 },
    }
    const original = m.merged.slice(),
      stored = m.data.slice()
    const patch = previewDab(m, settings, point)
    assert.ok(patch, tip.name)
    assert.deepEqual(m.data, stored)
    assert.deepEqual(m.merged, original)
    for (let y = 0; y < patch.h; y++) {
      const offset = 4 * (m.w * (patch.y + y) + patch.x)
      original.set(
        patch.data.subarray(y * patch.w * 4, (y + 1) * patch.w * 4),
        offset,
      )
    }
    const stroke = new Stroke(m, settings)
    stroke.dab(point)
    compose(m)
    assert.ok(
      m.data.some((v) => v !== 0),
      tip.name,
    )
    assert.ok(Buffer.from(original).equals(Buffer.from(m.merged)), tip.name)
  }
})

test('preview respects map edges, locked or hidden layers and basic tools', () => {
  const m = scene(0)
  const point = { x: 0, y: 0 }
  const patch = previewDab(m, base, point)
  assert.deepEqual([patch.x, patch.y], [0, 0])
  for (const cfg of [
    { tool: 'Eraser' },
    { tip: 'Basic Soft' },
    { tip: 'Basic Hard' },
    { opacity: 0 },
    { clip: { x: 80, y: 80, w: 2, h: 2 } },
  ])
    assert.equal(previewDab(m, { ...base, ...cfg }, point), undefined)
  m.current.visible = false
  assert.equal(previewDab(m, base, point), undefined)
  m.current.visible = true
  m.current.locked = true
  assert.equal(previewDab(m, base, point), undefined)
})

test('a 90 degree turn rotates every procedural footprint clockwise around its anchor', () => {
  const side = 121,
    c = 60
  function draw(tip, rotation) {
    const data = new Uint8ClampedArray(side * side * 4)
    new Stroke(
      { data, w: side, h: side, index: 0 },
      { ...base, tip, rotation, size: 24 },
    ).dab({ x: c, y: c })
    return new Uint32Array(data.buffer)
  }
  for (const { name } of tips.filter((t) => t.spacing)) {
    const initial = draw(name, 0),
      turned = draw(name, 90)
    for (let y = 0; y < side; y++)
      for (let x = 0; x < side; x++)
        assert.equal(
          initial[y * side + x],
          turned[x * side + side - 1 - y],
          name,
        )
  }
})

test('rotation and shade vary per stroke, stay within range and honor intensity', () => {
  const cfg = {
    ...base,
    tip: 'Basic Hard',
    size: 1,
    rotation: 350,
    randomize: true,
    rotationOffset: 23,
    shadeOffset: 3,
    shadeIntensity: 100,
    opacity: 100,
  }
  const offsets = new Set(),
    shades = new Set()
  for (let seed = 0; seed < 128; seed++) {
    const settings = { ...cfg, seed }
    const { angle, shade } = brushVariation(settings)
    const diff = ((angle - cfg.rotation + 540) % 360) - 180
    assert.ok(Math.abs(diff) <= 23 && Math.abs(shade) <= 3)
    offsets.add(diff)
    shades.add(shade)
    const data = new Uint8ClampedArray(20 * 4)
    const map = { w: 20, h: 1, index: 0, data }
    const stroke = new Stroke(map, settings)
    stroke.dab({ x: 0, y: 0 })
    stroke.line({ x: 0, y: 0 }, { x: 19, y: 0 })
    assert.equal(stroke.angle, angle)
    const pixels = new Uint32Array(data.buffer)
    assert.equal(new Set(pixels).size, 1)
    const disabled = new Stroke(map, { ...settings, randomize: false })
    assert.equal(disabled.angle, 350)
    const zero = new Stroke(map, { ...settings, shadeIntensity: 0 })
    assert.deepEqual(zero.a, disabled.a)
    const half = new Stroke(map, { ...settings, shadeIntensity: 50 })
    assert.deepEqual(
      half.a,
      stroke.a.map((v, i) => (v + disabled.a[i]) / 2),
    )
  }
  assert.ok(offsets.size > 25)
  assert.equal(shades.size, 7)
})

test('seeded rotated hover matches the painted stroke for all brush tips', () => {
  for (const { name } of tips) {
    const m = scene(0),
      p = { x: 131, y: 106 }
    const cfg = {
      ...base,
      tip: name,
      shape: 'Square',
      rotation: 244,
      rotationOffset: 40,
      randomize: true,
      shadeOffset: 5,
      shadeIntensity: 70,
    }
    const patch = previewDab(m, cfg, p)
    const preview = m.merged.slice()
    for (let y = 0; y < patch.h; y++) {
      const n = patch.w * 4
      preview.set(
        patch.data.subarray(y * n, (y + 1) * n),
        ((patch.y + y) * m.w + patch.x) * 4,
      )
    }
    new Stroke(m, cfg).dab(p)
    compose(m)
    assert.ok(Buffer.from(preview).equals(Buffer.from(m.merged)), name)
  }
})
