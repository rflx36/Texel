import { glbDownload } from '../src/output.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { BoxGeometry, Group, Mesh, Vector3 } from 'three'
import {
  sceneTree,
  applyHierarchy,
  mergePlan,
  mergeState,
} from '../src/sceneTree.js'
import { setupFaces, syncUV } from '../src/atlas.js'
import { targetFaces } from '../src/focus.js'
import {
  capture,
  swapSnapshot,
  encodeSession,
  decodeSession,
} from '../src/session.js'

function fixture() {
  const model = new Group(),
    root = new Group()
  model.add(root)
  model.scale.setScalar(0.8)
  const meshes = ['Body', 'Arm', 'Tip'].map((name, i) => {
    const g = new BoxGeometry().toNonIndexed()
    g.userData.polygons = Array.from({ length: 12 }, (_, k) => [
      3 * k,
      [0, 1, 2],
    ])
    const mesh = new Mesh(g)
    mesh.name = name
    mesh.position.set(i * 4, 1, 1)
    mesh.rotation.z = 0.2 * i
    mesh.scale.set(i === 1 ? -1 : 1, 2, 1)
    return mesh
  })
  root.add(meshes[0], meshes[1])
  meshes[1].add(meshes[2])
  const maps = [{ index: 0, w: 64, h: 64, layers: [], update() {} }]
  const p = { name: 'Test', model, meshes, maps, buffer: new ArrayBuffer(2) }
  model.updateMatrixWorld(true)
  setupFaces(p, 'mapped')
  return p
}
const points = (p) =>
  p.faces.map((f) =>
    f.vertices.map((i) =>
      f.mesh
        .getVertexPosition(i, new Vector3())
        .applyMatrix4(f.mesh.matrixWorld),
    ),
  )
function verify(p, before) {
  points(p).forEach((vs, j) =>
    vs.forEach((v, i) => assert.ok(v.distanceTo(before[j][i]) < 1e-5)),
  )
  for (const f of p.faces) {
    const uv = f.mesh.geometry.attributes.uv
    f.corners.forEach((k, j) => {
      const i = f.slots?.[j] ?? f.start + j
      assert.equal(f.mesh.faceLookup[Math.floor(i / 3)], f)
      assert.equal(uv.getX(i), f.points[k][0] / 64)
      assert.equal(uv.getY(i), 1 - f.points[k][1] / 64)
    })
  }
}
function merge(p, id) {
  const tree = sceneTree(p)
  applyHierarchy(p, mergeState(p, mergePlan(tree, tree.nodes[id])))
}
test('parent merge keeps painted UVs, transformed geometry, descendants and connected selections', () => {
  const p = fixture(),
    before = points(p)
  const [body, arm, tip] = p.meshes
  const f = arm.faceLookup[0]
  f.points = f.points.map(([x, y]) => [x / 2 + 2, y / 2 + 5])
  targetFaces(p.faces[0], 'Mesh')
  applyHierarchy(p, { 2: { parent: 1 } })
  assert.equal(arm.parent, body)
  syncUV(p)
  verify(p, before)
  const entry = {
    map: p.maps[0],
    type: 'hierarchy',
    before: capture(p, null, 'hierarchy'),
  }
  merge(p, 2)
  assert.equal(f.mesh, body)
  assert.equal(tip.parent, body)
  assert.equal(p.meshes.length, 2)
  assert.ok(targetFaces(f, 'Mesh').has(f))
  verify(p, before)
  swapSnapshot(p, entry)
  assert.equal(f.mesh, arm)
  assert.equal(tip.parent, arm)
  verify(p, before)
  swapSnapshot(p, entry)
  merge(p, 3)
  assert.equal(p.meshes.length, 1)
  verify(p, before)
  applyHierarchy(p, {})
  syncUV(p)
  verify(p, before)
})
test('group merge and undo survive autosave even with nested meshes', async () => {
  const p = fixture(),
    before = points(p)
  const entry = {
    map: p.maps[0],
    type: 'hierarchy',
    before: capture(p, null, 'hierarchy'),
  }
  merge(p, 0)
  const packed = encodeSession(
    p,
    { undo: [entry], redo: [] },
    { panel: 'Hierarchy' },
  )
  const restored = await decodeSession(packed, fixture)
  assert.equal(restored.meshes.length, 1)
  verify(restored, before)
  swapSnapshot(restored, restored.restored.history.undo[0])
  assert.equal(restored.meshes.length, 3)
  verify(restored, before)
})
test('hidden and locked groups affect descendants and invalid cycles cannot detach nodes', () => {
  const p = fixture()
  assert.throws(() => applyHierarchy(p, { 2: { parent: 3 } }), /Invalid/)
  assert.equal(p.meshes[2].parent, p.meshes[1])
  applyHierarchy(p, { 2: { hide: true, lock: true, name: 'Blade' } })
  assert.equal(p.meshes[1].name, 'Blade')
  assert.ok(p.meshes[2].texelLocked)
  assert.equal(p.meshes[2].layers.isEnabled(0), false)
  assert.throws(() => merge(p, 0), /Unlock/)
  applyHierarchy(p, {})
  assert.ok(p.meshes.every((m) => m.layers.isEnabled(0) && !m.texelLocked))
})

test('GLB export contains a single merged mesh with its full vertex and UV buffers', async (t) => {
  globalThis.FileReader = class {
    async readAsArrayBuffer(blob) {
      this.result = await blob.arrayBuffer()
      this.onloadend()
    }
  }
  t.after(() => delete globalThis.FileReader)
  const p = fixture()
  p.maps[0].merged = new Uint8Array(4)
  merge(p, 0)
  const data = await (await glbDownload(p)).arrayBuffer()
  const end = 20 + new DataView(data).getUint32(12, true)
  const gltf = JSON.parse(new TextDecoder().decode(data.slice(20, end)))
  assert.equal(gltf.meshes.length, 1)
  assert.equal(gltf.nodes.find((n) => n.mesh === 0).name, 'Body')
  const { POSITION, TEXCOORD_0 } = gltf.meshes[0].primitives[0].attributes
  assert.equal(gltf.accessors[POSITION].count, 108)
  assert.equal(gltf.accessors[TEXCOORD_0].count, 108)
})
