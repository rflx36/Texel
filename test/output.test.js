import { test } from 'node:test'
import assert from 'node:assert/strict'
import { unzipSync } from 'fflate'
import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from 'three'
import { solid } from '../src/layers.js'
import { usedMaps, mapDownload, glbDownload } from '../src/output.js'

// Browser I/O stubs. The archive and GLB serializers are the production ones.
const png = new Blob(
  [
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
      'base64',
    ),
  ],
  { type: 'image/png' },
)
class Canvas {
  width = 1
  height = 1
  getContext() {
    return this
  }
  translate() {}
  scale() {}
  drawImage() {}
  fillRect() {}
  getImageData() {
    return { data: new Uint8ClampedArray(4) }
  }
  putImageData() {}
  convertToBlob() {
    return Promise.resolve(png)
  }
  toBlob(cb) {
    cb(png)
  }
}
function scene(creator = true) {
  const model = new Group()
  const geo = new BoxGeometry()
  geo.clearGroups()
  geo.addGroup(0, 36, 2)
  geo.attributes.uv.setXY(0, 0.375, 0.625)
  const mesh = new Mesh(geo)
  model.scale.setScalar(7)
  model.add(mesh)
  return {
    model,
    creator,
    clay: new MeshStandardMaterial(),
    name: 'Cube',
    maps: [0, 1, 2, 3].map((index) => ({
      index,
      canvas: new Canvas(),
      merged: solid(1, 1, index, creator),
    })),
  }
}

test('only fully transparent and neutral maps are excluded, including creator defaults', async () => {
  for (const creator of [true, false]) {
    const p = scene(creator)
    assert.deepEqual(usedMaps(p), [])
    assert.equal(await mapDownload(p, -1), null)
    p.maps[0].merged.set([9, 8, 7, 0])
    p.maps[1].merged.set([128, 128, 255, 255])
    p.maps[2].merged.set([255, 255, 255, 255])
    assert.deepEqual(
      usedMaps(p).map((m) => m.index),
      [2],
    )
    p.maps[1].merged[0]++
    assert.deepEqual(
      usedMaps(p).map((m) => m.index),
      [1, 2],
    )
  }
})

test('ZIP and individual downloads omit unused normal and roughness maps', async () => {
  const p = scene()
  p.maps[0].merged.fill(255)
  p.maps[3].merged.fill(255)
  const zip = await mapDownload(p, -1)
  const files = unzipSync(new Uint8Array(await zip.blob.arrayBuffer()))
  assert.deepEqual(Object.keys(files), [
    'Cube_BaseColor.png',
    'Cube_Metalness.png',
  ])
  assert.equal(await mapDownload(p, 1), null)
  assert.equal((await mapDownload(p, 3)).name, 'Cube_Metalness.png')
})

test('GLB embeds used maps only and preserves UVs, original scale and editor state', async (t) => {
  globalThis.OffscreenCanvas = Canvas
  globalThis.FileReader = class {
    async readAsArrayBuffer(blob) {
      this.result = await blob.arrayBuffer()
      this.onloadend()
    }
  }
  t.after(() => {
    delete globalThis.FileReader
    delete globalThis.OffscreenCanvas
  })
  const p = scene()
  const mesh = p.model.children[0]
  const original = mesh.material
  async function parse() {
    const glb = await glbDownload(p)
    const bytes = await glb.arrayBuffer()
    const view = new DataView(bytes)
    assert.equal(view.getUint32(0, true), 0x46546c67)
    assert.equal(view.getUint32(4, true), 2)
    assert.equal(view.getUint32(8, true), bytes.byteLength)
    const end = 20 + view.getUint32(12, true)
    const json = JSON.parse(new TextDecoder().decode(bytes.slice(20, end)))
    const uv =
      json.accessors[json.meshes[0].primitives[0].attributes.TEXCOORD_0]
    const offset =
      end +
      8 +
      (json.bufferViews[uv.bufferView].byteOffset || 0) +
      (uv.byteOffset || 0)
    assert.equal(view.getFloat32(offset, true), 0.375)
    assert.equal(view.getFloat32(offset + 4, true), 0.625)
    assert.equal(json.nodes[0].scale, undefined)
    assert.equal(mesh.material, original)
    assert.equal(mesh.geometry.groups[0].materialIndex, 2)
    return json
  }
  const empty = await parse()
  assert.equal(empty.images, undefined)
  assert.equal(empty.materials[0].pbrMetallicRoughness.metallicFactor, 0)
  p.maps[0].merged.fill(255)
  const base = await parse()
  assert.equal(base.images.length, 1)
  assert.equal(base.images[0].uri, undefined)
  assert.equal(base.images[0].mimeType, 'image/png')
  assert.equal(base.materials[0].normalTexture, undefined)
  assert.equal(
    base.materials[0].pbrMetallicRoughness.metallicRoughnessTexture,
    undefined,
  )
  p.maps[1].merged[0]++
  p.maps[2].merged.fill(255)
  const full = await parse()
  assert.equal(full.images.length, 3)
  assert.ok(full.materials[0].normalTexture)
  assert.ok(full.materials[0].pbrMetallicRoughness.metallicRoughnessTexture)
  assert.equal(full.materials[0].pbrMetallicRoughness.metallicFactor, 0)
})
