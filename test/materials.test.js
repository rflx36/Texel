import { faceEdges } from '../src/topology.js'
import { focusRegion, faceAt } from '../src/focus.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BufferGeometry, BufferAttribute, Mesh, Group } from 'three'
import { applyDiffuse, upgradeDiffuse, prepareDiffuse } from '../src/diffuse.js'
import { shadeLayer, validMaterial } from '../src/bake.js'
import { setupFaces, assign, syncUV, optimize } from '../src/atlas.js'
import { layer, solid } from '../src/layers.js'
import {
  capture,
  swapSnapshot,
  encodeSession,
  decodeSession,
} from '../src/session.js'
import { tips } from '../src/brushes.js'
import { Stroke, swap } from '../src/paint.js'

function scene() {
  const geometry = new BufferGeometry()
  const coords = []
  const corners = [3, 0, 1, 1, 2, 3]
  geometry.userData.polygons = [0, 1, 5].map((x, i) => {
    const vertices = [
      [x, 0, 0],
      [x + 1, 0, 0],
      [x + 1, 1, 0],
      [x, 1, 0],
    ]
    for (const k of corners) coords.push(...vertices[k])
    return [i * 6, corners]
  })
  geometry.setAttribute(
    'position',
    new BufferAttribute(new Float32Array(coords), 3),
  )
  const p = {
    creator: true,
    model: new Group(),
    meshes: [new Mesh(geometry)],
    maps: [0, 1, 2, 3].map((index) => {
      const data = solid(8, 8, index)
      const l = layer('Background', data, data.slice())
      return { w: 8, h: 8, index, layers: [l], active: l.id, update() {} }
    }),
  }
  setupFaces(p)
  return p
}
const settings = { mode: 'Manual', w: 4, h: 4 }
test('cancelling a bake leaves the UVs, texture sizes and layer stacks intact', () => {
  const p = scene()
  const task = prepareDiffuse(p, 'Model', null, { ...settings, w: 8 }, '#ef3678', 85)
  assert.equal(task.next().value, 1 / 3)
  task.return()
  assert.ok(p.faces.every(f => !f.points))
  assert.ok(p.maps.every(m => m.w === 8 && m.h === 8 && m.layers.length === 1))
})
test('SimpleDiffuse on an empty model assigns unique patches at density, expands all maps and undoes as one edit', () => {
  const p = scene(),
    m = p.maps[0]
  const item = { map: m, type: 'atlas', before: capture(p, m, 'atlas') }
  assert.equal(
    applyDiffuse(
      p,
      'Model',
      null,
      { mode: 'Auto', density: 20, studs: 4, units: 'studs' },
      '#327b01',
      68,
    ),
    3,
  )
  syncUV(p)
  assert.equal(p.assigned, 3)
  assert.deepEqual(
    p.faces.map((f) => f.points[0]),
    [
      [0, 0],
      [5, 0],
      [10, 0],
    ],
  )
  for (const map of p.maps) assert.deepEqual([map.w, map.h], [16, 16])
  const fill = m.layers[1]
  assert.equal(fill.id, m.active)
  assert.equal(fill.opacity, 68)
  assert.equal(fill.diffuse.baseColor, '#327b01')
  assert.equal(fill.data[3], 255)
  assert.equal(fill.bake.length, 16 * 16 * 4)
  assert.equal(fill.data.filter((v, i) => i % 4 === 3 && v === 255).length, 75)
  swapSnapshot(p, item)
  assert.equal(p.assigned, 0)
  assert.equal(m.layers.length, 1)
  assert.equal(m.w, 8)
  swapSnapshot(p, item)
  assert.equal(p.assigned, 3)
  assert.equal(m.layers.at(-1), fill)
})
test('mesh scope affects only edge-connected faces, face scope leaves the rest unmapped', () => {
  for (const [scope, count] of [
    ['Mesh', 2],
    ['Face', 1],
  ]) {
    const p = scene()
    assert.equal(
      applyDiffuse(p, scope, p.faces[0], settings, '#ffee02', 100),
      count,
    )
    assert.equal(p.faces.filter((f) => f.points).length, count)
    assert.equal(p.faces[2].points, null)
    assert.equal(
      p.maps[0].layers.at(-1).data.filter((v, i) => i % 4 === 3 && v === 255)
        .length,
      count * 16,
    )
  }
})
test('face fill isolates overlapping UVs and copies original pixels and paint on every map', () => {
  const p = scene()
  for (const f of p.faces) assign(f, { x: 0, y: 0, w: 8, h: 8 })
  for (const m of p.maps) {
    const l = m.layers[0]
    l.data[0] = 21 + m.index
    l.original[0] = 61 + m.index
  }
  applyDiffuse(p, 'Face', p.faces[0], settings, '#ff0011', 100)
  assert.deepEqual(
    p.faces.map((f) => f.points[0]),
    [
      [8, 0],
      [0, 0],
      [0, 0],
    ],
  )
  for (const m of p.maps) {
    assert.equal(m.layers[0].data[32], 21 + m.index)
    assert.equal(m.layers[0].original[32], 61 + m.index)
  }
  const fill = p.maps[0].layers.at(-1)
  assert.equal(fill.data[3], 0)
  assert.equal(fill.data[35], 255)
})
test('failed atlas growth leaves the project untouched', () => {
  const p = scene()
  p.maps[3].w = 4
  assert.throws(
    () =>
      applyDiffuse(
        p,
        'Model',
        null,
        { mode: 'Manual', w: 8, h: 8 },
        '#8899aa',
        100,
      ),
    /Match map sizes/,
  )
  assert.ok(p.faces.every((f) => !f.points))
  assert.ok(p.maps.every((m) => m.layers.length === 1))
})

function draw(tip, override = {}, split = false) {
  const m = { w: 96, h: 96, data: new Uint8ClampedArray(96 * 96 * 4), index: 0 }
  const s = new Stroke(m, {
    tool: 'Brush',
    tip: tip.name,
    seed: 12,
    shape: 'Round',
    size: 22,
    hardness: tip.hardness,
    opacity: 100,
    color: '#ffd093',
    end: '#766351',
    ...override,
  })
  const start = { x: 20, y: 29 },
    end = { x: 74, y: 29 }
  s.dab(start)
  if (split) {
    for (let x = 20; x < 74; x++) s.line({ x, y: 29 }, { x: x + 1, y: 29 })
  } else s.line(start, end)
  return [m.data, s]
}
test('all ten brushes produce distinct marks, respect hardness, size, opacity, selections and undo', () => {
  const signatures = new Set()
  const mask = new Uint8Array(96 * 96)
  for (let i = 0; i < mask.length; i++) mask[i] = i % 96 < 55 ? 1 : 0
  for (const tip of tips) {
    const [d, s] = draw(tip)
    assert.ok(s.dirty, tip.name)
    signatures.add(Buffer.from(d).toString('base64'))
    assert.notDeepEqual(d, draw(tip, { size: 10 })[0], tip.name)
    assert.notDeepEqual(
      draw(tip, { hardness: 0 })[0],
      draw(tip, { hardness: 100 })[0],
      tip.name,
    )
    const [limited] = draw(tip, {
      opacity: 40,
      focusMask: mask,
      selection: { x: 10, y: 15, w: 70, h: 26 },
    })
    assert.ok(
      limited.some((v) => v),
      tip.name,
    )
    for (let i = 3; i < limited.length; i += 4)
      if (limited[i]) {
        const n = (i - 3) / 4
        assert.ok(
          limited[i] <= 102 &&
            n % 96 >= 10 &&
            n % 96 < 55 &&
            n / 96 >= 15 &&
            n / 96 < 41,
          tip.name,
        )
      }
    const patch = s.patch(),
      saved = d.slice()
    swap(patch)
    assert.ok(d.every((v) => v === 0))
    swap(patch)
    assert.deepEqual(d, saved)
  }
  assert.equal(signatures.size, 10)
})
test('spacing follows drag distance for stitch and particle brushes', () => {
  for (const name of ['Stitch', 'Rain', 'Leaks', 'Fracture']) {
    const tip = tips.find((t) => t.name === name)
    assert.deepEqual(draw(tip)[0], draw(tip, {}, true)[0], name)
  }
})

test('shadow tint, power, spread and seed can be changed without rebaking or overwriting hand paint', () => {
  const p = scene()
  applyDiffuse(p, 'Model', null, settings, '#c89664', 100)
  const fill = p.maps[0].layers.at(-1)
  assert.ok(validMaterial(fill.diffuse))
  assert.ok(!validMaterial({ ...fill.diffuse, shadow: 'oops' }))
  const flat = { ...fill.diffuse, variation: 0, ao: 0, shadowPower: 0 }
  const solid = shadeLayer(fill, flat)
  assert.deepEqual([...solid.data.slice(0, 4)], [200, 150, 100, 255])
  const shadow = shadeLayer(fill, {
    ...flat,
    shadow: '#ff0000',
    shadowPower: 100,
  })
  assert.equal(shadow.data[0], 200)
  assert.ok(shadow.data[1] < 150)
  assert.notEqual(
    shadow.data[1],
    shadeLayer(shadow, { ...shadow.diffuse, shadowSpread: 80 }).data[1],
  )
  const varied = shadeLayer(fill, { ...fill.diffuse, seed: 974 })
  assert.notDeepEqual(varied.data, fill.data)
  assert.deepEqual(shadeLayer(varied, fill.diffuse).data, fill.data)
  assert.equal(varied.bake, fill.bake)
  varied.data.set([3, 4, 5, 255])
  const edited = shadeLayer(varied, { ...flat, baseColor: '#112233' })
  assert.deepEqual(
    [...edited.data.slice(0, 8)],
    [3, 4, 5, 255, 17, 34, 51, 255],
  )
  assert.deepEqual([...edited.original.slice(0, 4)], [17, 34, 51, 255])
})

test('an unmapped surface above the target produces real local AO, an open plane does not', () => {
  function fill(occluded) {
    const p = scene()
    if (occluded) {
      const pos = p.meshes[0].geometry.attributes.position
      for (let i = 6; i < 12; i++)
        pos.setXYZ(i, pos.getX(i) - 1, pos.getY(i), 0.07)
    }
    applyDiffuse(p, 'Face', p.faces[0], settings, '#ffffff', 100, {
      variation: 0,
      shadowPower: 0,
      ao: 100,
      aoColor: '#000000',
    })
    return p.maps[0].layers.at(-1)
  }
  const open = fill(false),
    blocked = fill(true)
  const center = (8 + 1) * 4
  assert.equal(open.data[center], 255)
  assert.ok(blocked.data[center] < 160)
  assert.equal(
    shadeLayer(blocked, { ...blocked.diffuse, ao: 0 }).data[center],
    255,
  )
  assert.notDeepEqual(
    blocked.data,
    shadeLayer(blocked, { ...blocked.diffuse, aoSpread: 90 }).data,
  )
})

test('editable shading survives packing, session recovery and history', async () => {
  const p = scene()
  p.buffer = new ArrayBuffer(8)
  const m = p.maps[0]
  assign(p.faces[0], { x: 4, y: 4, w: 4, h: 4 })
  applyDiffuse(p, 'Face', p.faces[0], settings, '#8855ee', 85)
  const original = m.layers.at(-1)
  const item = { type: 'atlas', map: m, before: capture(p, m, 'atlas') }
  assert.ok(optimize(p))
  const packed = m.layers.at(-1)
  assert.deepEqual(packed.bake.slice(0, 4), original.bake.slice(144, 148))
  assert.deepEqual(shadeLayer(packed, packed.diffuse).data, packed.data)
  const q = await decodeSession(
    encodeSession(p, { undo: [item], redo: [] }, {}),
    scene,
  )
  assert.deepEqual(q.maps[0].layers.at(-1).bake, packed.bake)
  swapSnapshot(q, q.restored.history.undo[0])
  const restored = q.maps[0].layers.at(-1)
  assert.deepEqual(restored.bake, original.bake)
  assert.deepEqual(restored.diffuse, original.diffuse)
})

test('legacy flat fills can opt into shading without losing their target or base color', () => {
  const p = scene()
  assign(p.faces[0], { x: 0, y: 0, w: 4, h: 4 })
  const data = new Uint8ClampedArray(8 * 8 * 4)
  data.set([116, 170, 223, 255])
  const old = layer('SimpleDiffuse · Face', data, data.slice())
  const next = upgradeDiffuse(p, old)
  assert.equal(next.diffuse.baseColor, '#74aadf')
  assert.equal(next.diffuse.scope, 'Face')
  assert.ok(next.data.slice(4).every((v) => !v))
  assert.equal(old.bake, undefined)
})

test('coplanar triangles remain one projected face across interleaved FBX slots', () => {
  const p = scene(), mesh = p.meshes[0], g = mesh.geometry
  const a = [0,0,0], b = [1,0,0], c = [1,1,0], d = [0,1,0]
  const xyz = [a,b,c, b,a,[0,0,1], a,c,d]
  g.setAttribute('position',new BufferAttribute(new Float32Array(xyz.flat()),3))
  g.deleteAttribute('uv')
  g.userData.polygons = [0,3,6].map(i=>[i,[0,1,2]])
  setupFaces(p,'geometry')
  const f = p.faces[0]
  assert.equal(p.faces.length,2)
  assert.equal(mesh.faceLookup[2],f)
  assert.equal(faceEdges(f).outer.length,4)
  assert.equal(faceEdges(f).inner.length,1)
  assert.equal(applyDiffuse(p,'Face',f,settings,'#fe1034',100),1)
  syncUV(p)
  assert.equal(p.maps[0].layers.at(-1).data.filter((v,i)=>i%4===3 && v).length,16)
  assert.deepEqual(g.groups.map(g=>g.materialIndex),[0,1,0])
  assert.equal(g.attributes.uv.getX(2),g.attributes.uv.getX(7))
  assert.equal(g.attributes.uv.getY(2),g.attributes.uv.getY(7))
  assert.equal(g.attributes.uv.getY(5),0)
  assert.equal(focusRegion(p,p.maps[0],f,'Face').mask.reduce((a,b)=>a+b),16)
  assert.equal(faceAt(p,p.maps[0],{x:1,y:3}),f)
  g.attributes.uv.setX(7,0.875)
  p.creator=false
  setupFaces(p,'mapped')
  assert.equal(p.faces.length,3)
})

test('a coplanar concave surface has one outline, fixed interior and no coverage in the notch', () => {
  const p = scene(), g = p.meshes[0].geometry
  const vertices = [[0,0],[2,0],[2,1],[1,1],[1,2],[0,2]]
  const tris = [0,1,3,1,2,3,0,3,5,3,4,5]
  g.setAttribute('position',new BufferAttribute(new Float32Array(tris.flatMap(i=>[...vertices[i],0])),3))
  g.deleteAttribute('uv')
  g.userData.polygons = [0,3,6,9].map(i=>[i,[0,1,2]])
  setupFaces(p,'geometry')
  assert.equal(p.faces.length,1)
  const f = p.faces[0]
  assert.equal(faceEdges(f).outer.length,6)
  assert.equal(faceEdges(f).inner.length,3)
  applyDiffuse(p,'Model',null,{mode:'Auto',density:2,units:'studs',studs:1},'#ffffff',100)
  const mask = focusRegion(p,p.maps[0],f,'Face').mask
  assert.equal(mask.reduce((a,b)=>a+b),12)
  assert.equal(faceAt(p,p.maps[0],{x:3,y:3}),undefined)
})

test('SimpleDiffuse intersects model scope, focused faces and feathered selection before separating shared UVs', () => {
  const p = scene(), m = p.maps[0]
  for(const f of p.faces.slice(0,2)) assign(f,{x:0,y:0,w:4,h:4})
  const region = focusRegion(p,m,p.faces[0],'Face')
  const selection = {x:1,y:1,w:2,h:1,mask:new Uint8Array(64)}
  selection.mask.set([128,255],9)
  assert.equal(applyDiffuse(p,'Model',null,settings,'#ffffff',100,{}, {region,selection}),1)
  const fill=m.layers.at(-1)
  assert.deepEqual([...fill.data.filter((v,i)=>i%4===3 && v)],[128,255])
  assert.equal(fill.data[9*4+3],0)
  assert.deepEqual(p.faces[1].points[0],[0,0])
  assert.deepEqual(p.faces[0].points[0],[4,0])
  assert.equal(p.faces[2].points,null)
})

test('marquee filters Model even without focus and never assigns unrelated faces', () => {
  const p = scene()
  assign(p.faces[0],{x:0,y:0,w:4,h:4})
  assign(p.faces[1],{x:4,y:0,w:4,h:4})
  const selection = {x:1,y:1,w:2,h:2}
  assert.equal(applyDiffuse(p,'Model',null,settings,'#ffffff',100,{}, {selection}),1)
  assert.equal(p.maps[0].layers.at(-1).data.filter((v,i)=>i%4===3 && v).length,4)
  assert.equal(p.faces[2].points,null)
})
