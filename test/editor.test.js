import test from 'node:test'
import { planAtlas } from '../src/packing.js'
import assert from 'node:assert/strict'
import { BufferGeometry, BufferAttribute, Mesh, Group } from 'three'
import {
  assign,
  setupFaces,setFocusGroups,
  allocate,
  optimize,
  syncUV,
  firstFit,
  faceSize,
} from '../src/atlas.js'
import { solid, layer, editLayer, compose, resetMap } from '../src/layers.js'
import {boundary,focusRegion,faceAt} from '../src/focus.js'
import { wand, soften } from '../src/selection.js'
import {
  encodeSession,
  decodeSession,
  capture,
  swapSnapshot,
} from '../src/session.js'
import { Stroke, swap } from '../src/paint.js'

function scene() {
  const g = new BufferGeometry()
  g.setAttribute(
    'position',
    new BufferAttribute(new Float32Array(6 * 6 * 3), 3),
  )
  g.userData.polygons = Array.from({ length: 6 }, (_, i) => [
    6 * i,
    [3, 0, 1, 1, 2, 3],
  ])
  const p = {
    creator: true,
    meshes: [new Mesh(g)],
    maps: Array.from({ length: 4 }, (_, index) => {
      const data = solid(8, 8, index)
      const l = layer('Background', data, data.slice())
      return { w: 8, h: 8, index, layers: [l], active: l.id }
    }),
  }
  setupFaces(p)
  return p
}
test('removing a map resets both paint and eraser data to the project defaults', () => {
  const p = recoverable()
  p.creator = false
  const values = [[191, 192, 192], [128, 128, 255], [191, 191, 191], [0, 0, 0]]
  for (const m of p.maps) {
    m.layers[0].data.fill(42)
    resetMap(p, m)
    assert.equal(m.layers.length, 1)
    const [base] = m.layers
    assert.equal(base.id, m.active)
    assert.equal(base.name, 'Background')
    assert.deepEqual([...base.data], Array(64).fill([...values[m.index], 255]).flat())
    assert.deepEqual(base.original, base.data)
    assert.notEqual(base.original, base.data)
  }
  p.creator = true
  resetMap(p, p.maps[0])
  assert.deepEqual([...p.maps[0].data.slice(0, 4)], [0, 0, 0, 255])
})
test('reset fixes mismatched dimensions, survives recovery and supports undo, redo and both packers', async () => {
  const p = recoverable()
  p.creator = false
  for (const m of p.maps) {
    m.w = m.index === 3 ? 4 : 16
    m.h = m.index === 3 ? 2 : 8
    m.layers[0].data = solid(m.w, m.h, m.index, false)
    m.layers[0].original = m.data.slice()
  }
  const metal = p.maps[3]
  editLayer(metal, 'add', metal.active)
  metal.data.fill(255)
  assign(p.faces[0], { x: 10, y: 2, w: 4, h: 4 })
  syncUV(p)
  const points = p.faces[0].points
  const other = p.maps.slice(0, 3).map((m) => m.layers)
  assert.throws(() => optimize(p), /matching dimensions/)
  const item = { map: metal, type: 'reset', before: capture(p, metal, 'reset') }
  resetMap(p, metal)
  assert.equal(p.faces[0].points, points)
  other.forEach((stack, i) => assert.equal(p.maps[i].layers, stack))
  assert.deepEqual(metal.data, solid(16, 8, 3))
  const q = await decodeSession(encodeSession(p, { undo: [item], redo: [] }, {}), recoverable)
  const entry = q.restored.history.undo[0]
  const m = q.maps[3]
  swapSnapshot(q, entry)
  assert.deepEqual([m.w, m.h, m.layers.length], [4, 2, 2])
  assert.equal(m.active, m.layers[1].id)
  assert.ok(m.data.every((v) => v === 255))
  swapSnapshot(q, entry)
  assert.deepEqual([m.w, m.h, m.layers.length], [16, 8, 1])
  assert.equal(optimize(q), true)
  assert.equal(optimize(q, true), true)
  assert.deepEqual([m.w, m.h], [8, 8])
  assert.deepEqual(m.data, solid(8, 8, 3))
})
test('a mesh with no UVs starts black, each polygon owns both triangles', () => {
  const p = scene(),
    m = p.meshes[0]
  assert.equal(m.faceLookup[0], m.faceLookup[1])
  assert.equal(p.assigned, 0)
  assert.equal(p.maps[0].layers[0].data[0], 0)
  const patch = allocate(p, p.faces[0], 4, 4)
  syncUV(p)
  assert.deepEqual(patch, { x: 0, y: 0, w: 4, h: 4 })
  assert.equal(p.maps[0].layers[0].data[0], 255)
  assert.equal(p.maps[0].layers[0].data[4 * 4], 0)
  assert.equal(m.geometry.attributes.uv.getX(2), 0.5)
  assert.equal(m.geometry.groups[0].count, 6)
})
test('growth preserves all layers and restore pixels across four maps and halves UV scale', () => {
  const p = scene()
  for (let i = 0; i < 4; i++)
    assert.deepEqual(allocate(p, p.faces[i], 4, 4), {
      x: (i % 2) * 4,
      y: Math.floor(i / 2) * 4,
      w: 4,
      h: 4,
    })
  for (const m of p.maps) {
    editLayer(m, 'add', m.active)
    m.layers.forEach((l, i) => {
      l.data[36] = 20 + i + m.index
      l.original[36] = 50 + i + m.index
    })
  }
  assert.deepEqual(allocate(p, p.faces[4], 4, 4), { x: 8, y: 0, w: 4, h: 4 })
  syncUV(p)
  for (const m of p.maps) {
    assert.equal(m.w, 16)
    assert.equal(m.h, 16)
    m.layers.forEach((l, i) => {
      assert.equal(l.data[68], 20 + i + m.index)
      assert.equal(l.original[68], 50 + i + m.index)
    })
  }
  assert.equal(p.meshes[0].geometry.attributes.uv.getX(2), 0.25)
})
test('packing preserves shared subregions and shrinks a sparse atlas', () => {
  const p = scene()
  for (let i = 0; i < 5; i++) allocate(p, p.faces[i], 4, 4)
  p.faces.slice(0, 4).forEach((f) => (f.points = null))
  assign(p.faces[5], { x: 10, y: 2, w: 1, h: 1 })
  for (const m of p.maps) m.layers[0].data[(16 * 2 + 10) * 4] = 81
  assert.ok(optimize(p, true))
  assert.deepEqual(p.faces[4].points[0], [0, 0])
  assert.deepEqual(p.faces[5].points[0], [2, 2])
  for (const m of p.maps) {
    assert.equal(m.w, 8)
    assert.equal(m.layers[0].data[(8 * 2 + 2) * 4], 81)
  }
})
test('row-major placement handles uneven occupied rectangles', () => {
  const used = [
    { x: 0, y: 0, w: 5, h: 2 },
    { x: 5, y: 0, w: 3, h: 6 },
  ]
  assert.deepEqual(firstFit(used, 8, 8, 3, 1), { x: 0, y: 2, w: 3, h: 1 })
})
test('layer opacity, visibility, blend mode, duplication and merge', () => {
  const l = layer('Base', new Uint8ClampedArray([100, 100, 100, 255]))
  const m = {
    w: 1,
    h: 1,
    layers: [l],
    active: l.id,
    merged: new Uint8ClampedArray(4),
  }
  editLayer(m, 'duplicate', l.id)
  m.layers[1].data[0] = 200
  editLayer(m, 'change', m.active, { opacity: 50 })
  compose(m)
  assert.equal(m.merged[0], 150)
  editLayer(m, 'change', m.active, { visible: false })
  compose(m)
  assert.equal(m.merged[0], 100)
  editLayer(m, 'change', m.active, { visible: true, blend: 'Multiply' })
  compose(m)
  assert.equal(m.merged[0], 89)
  editLayer(m, 'merge', m.active)
  assert.equal(m.layers.length, 1)
  assert.equal(m.layers[0].data[0], 89)
})
test('wand tolerance, disconnected regions, add, subtract and feather affect paint', () => {
  const data = new Uint8ClampedArray(
      [10, 12, 80, 10].flatMap((v) => [v, v, v, 255]),
    ),
    p = { x: 0, y: 0 }
  const a = wand(data, 4, 1, p, { tolerance: 2 })
  assert.deepEqual([...a.mask], [255, 255, 0, 0])
  const b = wand(data, 4, 1, p, { tolerance: 0, contiguous: false })
  assert.deepEqual([...b.mask], [255, 0, 0, 255])
  const c = wand(data, 4, 1, { x: 3, y: 0 }, {}, a, 'add')
  assert.deepEqual([...c.mask], [255, 255, 0, 255])
  assert.deepEqual(
    [...wand(data, 4, 1, p, {}, c, 'subtract').mask],
    [0, 0, 0, 255],
  )
  const selection = soften(a.hard, 4, 1, 1)
  assert.deepEqual([...selection.mask], [255, 170, 85, 0])
  const s = new Stroke(
    { w: 4, h: 1, data },
    { selection, color: '#ffffff', end: '#000000', opacity: 100 },
  )
  for (let x = 0; x < 4; x++) s.paint(x, 0)
  assert.equal(data[0], 255)
  assert.equal(data[4], 174)
  assert.equal(data[8], 138)
  assert.equal(data[12], 10)
})
test('layout preserves canvas and size keeps the 8px minimum', () => {
  const p = scene()
  assign(p.faces[0], { x: 5, y: 3, w: 3, h: 5 })
  assign(p.faces[1], { x: 0, y: 0, w: 2, h: 5 })
  assert.ok(optimize(p))
  assert.equal(p.maps[0].w, 8)
  optimize(p, true)
  assert.equal(p.maps[0].w * p.maps[0].h, 64)
  allocate(p, p.faces[2], 2, 1)
  assert.equal(p.maps[0].w, 8)
  assert.equal(p.maps[0].h, 8)
})
test('three equal squares stay within the minimum power of two', () => {
  const p = scene()
  for (let i = 0; i < 3; i++) allocate(p, p.faces[i], 4, 4)
  optimize(p, true)
  assert.equal(p.maps[0].w * p.maps[0].h, 64)
})
test('texel density uses scaled model dimensions without viewport normalization', () => {
  const p = scene(),
    f = p.faces[0],
    m = p.meshes[0]
  p.model = new Group()
  p.model.scale.setScalar(0.07)
  p.model.position.set(7, 2, 0)
  p.model.add(m)
  m.scale.set(2, 1, 1)
  m.rotation.z = 0.75
  m.userData.unitScaleFactor = 100
  p.model.updateMatrixWorld(true)
  const positions = [
    [0, 0, 0],
    [2, 0, 0],
    [2, 2, 0],
    [0, 2, 0],
  ]
  f.vertices.forEach((v, i) =>
    m.geometry.attributes.position.setXYZ(v, ...positions[i]),
  )
  const settings = { mode: 'Auto', density: 10, studs: 4, units: 'studs' }
  const dims = (patch) => {
    const { w, h } = faceSize(p, f, { ...settings, ...patch })
    return [w, h]
  }
  assert.deepEqual(dims(), [10, 5])
  assert.deepEqual(dims({ density: 16 }), [16, 8])
  assert.deepEqual(dims({ units: 'fbx' }), [40, 20])
  assert.deepEqual(dims({ mode: 'Manual', w: 3, h: 7 }), [3, 7])
})
function recoverable() {
  const p = scene()
  p.name = 'Recovery'
  p.buffer = new Uint8Array([1, 2, 3]).buffer
  for (const m of p.maps) {
    m.update = () => {}
    Object.defineProperty(m, 'data', {
      get() {
        return this.layers.find((l) => l.id === this.active).data
      },
    })
  }
  return p
}
test('session restores selection, layers, shared buffers and both history stacks across UV and growth edits', async () => {
  const p = recoverable(),
    m = p.maps[0],
    undo = [],
    redo = []
  const snap = (type) => ({
    map: m,
    type,
    before: capture(p, m, type),
    bytes: 100,
  })
  undo.push(snap('layer'))
  editLayer(m, 'add', m.active)
  const stroke = new Stroke(m, {
    tool: 'Brush',
    color: '#204060',
    end: '#ffffff',
    opacity: 100,
  })
  stroke.paint(1, 1)
  undo.push({ ...stroke.patch(), layer: m.active })
  undo.push(snap('layer'))
  editLayer(m, 'change', m.active, { opacity: 50 })
  undo.push(snap('atlas'))
  allocate(p, p.faces[0], 10, 8)
  const uv = snap('uv')
  assign(p.faces[1], { x: 3, y: 3, w: 1, h: 1 })
  swapSnapshot(p, uv)
  redo.push(uv)
  const selection = soften(new Uint8Array(256).fill(255), 16, 16, 1)
  const archive = encodeSession(
    p,
    { undo, redo },
    { index: 0, selection, view: 'UV' },
  )
  const restored = await decodeSession(archive, recoverable)
  const r = restored.maps[0],
    hist = restored.restored.history
  assert.equal(restored.restored.ui.view, 'UV')
  assert.deepEqual(restored.restored.ui.selection.mask, selection.mask)
  assert.equal(r.w, 16)
  assert.equal(r.data[68], 32)
  assert.equal(r.layers[1].opacity, 50)
  const link = hist.redo.pop()
  swapSnapshot(restored, link)
  assert.deepEqual(restored.faces[1].points[0], [3, 3])
  swapSnapshot(restored, link)
  swapSnapshot(restored, hist.undo.pop())
  assert.equal(r.w, 8)
  assert.equal(r.data[36], 32)
  const opacity = hist.undo.pop()
  swapSnapshot(restored, opacity)
  const brush = hist.undo.pop()
  assert.equal(r.active, brush.layer)
  swap(brush)
  assert.equal(r.data[36], 0)
  swapSnapshot(restored, opacity)
  assert.equal(r.data[36], 0)
  swapSnapshot(restored, hist.undo.pop())
  assert.equal(r.layers.length, 1)
})
test('padding reserves edges and both margins without changing UV size', () => {
  const p = scene()
  const add = (i) => allocate(p, p.faces[i], 2, 2, undefined, 1)
  assert.deepEqual(add(0), { x: 1, y: 1, w: 2, h: 2 })
  assert.deepEqual(add(1), { x: 5, y: 1, w: 2, h: 2 })
  const plan = planAtlas(p, false, 1)
  assert.equal(plan.used, 8)
  assert.deepEqual(plan.moves.map(m => m.to), [{ x: 1, y: 1 }, { x: 5, y: 1 }])
  assert.throws(() => planAtlas(p, false, 2), /Reduce padding/)
  assert.equal(planAtlas(p, true, 2).width, 8)
  p.maps[1].layers[0].data[(5 + 8) * 4] = 0
  assert.equal(planAtlas(p, true, 2).width, 16)
  assert.deepEqual(planAtlas(p, false, 0).moves[1].to, { x: 2, y: 0 })
})
test('3000 occupied pixels repack onto 64 × 64 with original texel values', () => {
  const p = scene()
  allocate(p,p.faces[0],65,1)
  p.faces[0].points=null
  for (let i = 0; i < 6; i++) allocate(p, p.faces[i], 25, 20)
  assert.equal(p.maps[0].w,128)
  const before = p.faces.map((f) => f.points[0])
  const m = p.maps[0]
  before.forEach(([x, y], i) => {
    m.layers[0].data[(x + y * m.w) * 4] = i
  })
  optimize(p, true)
  assert.equal(m.w, 64)
  assert.equal(m.h, 64)
  p.faces.forEach((f, i) => {
    const [x, y] = f.points[0]
    assert.equal(m.layers[0].data[(x + y * 64) * 4], i)
  })
})
test('a wide strip forces the next square even when total area is small', () => {
  const p = scene()
  allocate(p, p.faces[0], 65, 1)
  optimize(p, true)
  assert.equal(p.maps[0].w, 128)
  assert.equal(p.maps[0].h, 128)
})
test('focus finds the selected face, edge-connected geometry and FBX object separately',()=>{
 const p=scene(),m=p.maps[0],g=p.meshes[0].geometry
 for(const [i,f] of p.faces.entries()){
  const start=i<2?i:i*10
  const corners=[[start,0,0],[start+1,0,0],[start+1,1,0],[start,1,0]]
  f.vertices.forEach((v,k)=>g.attributes.position.setXYZ(v,...corners[k]))
  assign(f,{x:i,y:0,w:1,h:2})
 }
 syncUV(p)
 const a=faceAt(p,m,{x:0,y:1})
 assert.equal(a,p.faces[0])
 const single=focusRegion(p,m,a,'Face')
 assert.equal(single.selected.size,1)
 assert.equal(single.mask.reduce((a,b)=>a+b),2)
 const mesh=focusRegion(p,m,a,'Mesh')
 assert.equal(mesh.selected.size,2)
 assert.equal(mesh.mask.reduce((a,b)=>a+b),4)
 assert.equal(boundary(mesh),'M0 0H2M0 2H2M0 0V2M2 0V2')
 const all=focusRegion(p,m,a,'Object')
 assert.equal(all.selected.size,6)
 setFocusGroups(p,mesh.selected)
 assert.deepEqual(g.groups.map(a=>[a.count,a.materialIndex]),[[12,0],[24,2]])
 setFocusGroups(p,null)
 assert.deepEqual(g.groups.map(a=>[a.count,a.materialIndex]),[[36,0]])
})
test('focus follows channel resolution, intersects selections and clips wide brushes, fills and gradients',()=>{
 const p=scene(),f=p.faces[0]
 f.points=[[0,0],[4,0],[0,4]]
 const m={w:16,h:16,index:0}
 const {mask}=focusRegion(p,m,f,'Face')
 assert.equal(mask[0],1);assert.equal(mask[6*16+6],0)
 for(const tool of ['Brush','Fill','Gradient']){
  m.data=solid(m.w,m.h,0)
  const stroke=new Stroke(m,{tool,focusMask:mask,selection:{x:1,y:0,w:15,h:16},color:'#ffffff',end:'#ffffff',opacity:100,size:20,shape:'Square',hardness:100,tolerance:0,contiguous:true,gradient:'Linear'})
  if(tool==='Brush')stroke.dab({x:3,y:3})
  if(tool==='Fill')stroke.fill({x:1,y:0})
  if(tool==='Gradient')stroke.gradient({x:1,y:0},{x:10,y:0})
  assert.equal(m.data[0],0)
  assert.equal(m.data[4],255)
  for(let i=0;i<mask.length;i++)if(!mask[i])assert.equal(m.data[i*4],0)
 }
})
