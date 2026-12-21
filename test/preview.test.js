import test from 'node:test'
import assert from 'node:assert/strict'
import { tips } from '../src/brushes.js'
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
