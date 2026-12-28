import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { build } from 'esbuild'
import { unzlibSync, unzipSync } from 'fflate'
import { encodeSession, decodeSession } from '../src/session.js'
import { isGLB, splitChannel } from '../src/glb.js'

const file = readFileSync(new URL('./Embedded-Quad.glb', import.meta.url))

// The 4 x 4 fixture contains RGB PNGs with one unfiltered IDAT chunk each.
// Only emulate the browser bitmap and canvas APIs. The GLB, UV, layer and
// project serialization paths are the same code used in the editor.
async function bitmap(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  assert.equal(String.fromCharCode(...bytes.slice(37, 41)), 'IDAT')
  const rows = unzlibSync(
    bytes.slice(41, 41 + new DataView(bytes.buffer).getUint32(33)),
  )
  const data = new Uint8ClampedArray(64)
  for (let y = 0; y < 4; y++)
    for (let x = 0; x < 4; x++) {
      const start = y * 13 + 1 + x * 3
      data.set([...rows.slice(start, start + 3), 255], (y * 4 + x) * 4)
    }
  return { width: 4, height: 4, data }
}

function variant(modify) {
  const length = file.readUInt32LE(12)
  const json = JSON.parse(file.subarray(20, 20 + length))
  modify(json)
  const data = Buffer.from(JSON.stringify(json))
  const chunk = Buffer.alloc(Math.ceil(data.length / 4) * 4, 32)
  data.copy(chunk)
  const output = Buffer.concat([
    file.subarray(0, 20),
    chunk,
    file.subarray(20 + length),
  ])
  output.writeUInt32LE(output.length, 8)
  output.writeUInt32LE(chunk.length, 12)
  return new Blob([output])
}

class Canvas {
  getContext() {
    return this
  }
  drawImage(source, x = 0, y = 0) {
    this.data ??= new Uint8ClampedArray(this.width * this.height * 4)
    for (let j = 0; j < source.height; j++)
      this.data.set(
        source.data.subarray(j * source.width * 4, (j + 1) * source.width * 4),
        4 * ((j + y) * this.width + x),
      )
  }
  getImageData() {
    return { width: this.width, height: this.height, data: this.data.slice() }
  }
  putImageData(image) {
    this.data = image.data.slice()
  }
}

test('packed channels ignore occlusion and apply the corresponding factor', () => {
  for (const [channel, expected] of [
    [1, 30],
    [2, 45],
  ]) {
    const data = new Uint8ClampedArray([255, 60, 90, 100])
    splitChannel(data, channel, 0.5)
    assert.deepEqual([...data], [expected, expected, expected, 255])
  }
})

test('embedded indexed GLB retains UVs, imports all four maps and survives both save formats', async (t) => {
  globalThis.self = globalThis
  globalThis.createImageBitmap = bitmap
  globalThis.document = {
    createElement: (tag) => (tag === 'a' ? { click() {} } : new Canvas()),
  }
  t.after(() => {
    delete globalThis.document
    delete globalThis.createImageBitmap
    delete globalThis.self
  })
  const result = await build({
    entryPoints: ['src/project.js'],
    bundle: true,
    write: false,
    format: 'esm',
    loader: { '.png': 'dataurl' },
    plugins: [
      {
        name: 'omit-fbx-demo',
        setup(b) {
          b.onResolve(
            { filter: /^(virtual:polygon-fbx|.*\.fbx\?url)$/ },
            () => ({ path: 'demo', namespace: 'test' }),
          )
          b.onLoad({ filter: /.*/, namespace: 'test' }, () => ({
            contents: 'export class FBXLoader {} export default ""',
          }))
        },
      },
    ],
  })
  const { openProject, saveProject, readProject } = await import(
    'data:text/javascript;base64,' +
      Buffer.from(
        result.outputFiles[0].text + '\n//# sourceURL=glb-test.mjs',
      ).toString('base64')
  )
  const p = await openProject({ model: new Blob([file]), name: 'Quad' })
  assert.ok(isGLB(p.buffer))
  assert.equal(p.format, 'glb')
  assert.equal(p.assigned, 1)
  assert.equal(p.triangles, 2)
  assert.equal(p.creator, false)
  assert.deepEqual(p.faces[0].points, [
    [0, 4],
    [4, 4],
    [4, 0],
    [0, 0],
  ])
  assert.equal(p.meshes[0].geometry.index, null)
  assert.deepEqual(
    p.maps.map((m) => [...m.merged.slice(0, 4)]),
    [
      [255, 48, 64, 255],
      [129, 128, 255, 255],
      [40, 40, 40, 255],
      [70, 70, 70, 255],
    ],
  )
  assert.deepEqual([...p.maps[0].merged.slice(-4)], [32, 96, 255, 255])
  p.maps[0].data.set([11, 22, 33, 255])
  p.maps[0].update()
  const multi = await openProject({
    name: 'Two sets',
    model: variant((json) => {
      const m = structuredClone(json.materials[0])
      m.pbrMetallicRoughness.roughnessFactor = 0.5
      json.materials.push(m)
      const primitives = json.meshes[0].primitives
      primitives.push({ ...primitives[0], material: 1 })
    }),
  })
  assert.equal(multi.textureSets, 2)
  assert.equal(multi.maps[0].w, 8)
  assert.equal(multi.maps[2].merged[0], 40)
  assert.equal(multi.maps[2].merged[4 * 4], 20)
  assert.deepEqual(
    multi.faces.map((f) => f.points[0]),
    [
      [0, 4],
      [4, 4],
    ],
  )
  const unassigned = await openProject({
    name: 'No UV',
    model: variant((json) => {
      delete json.meshes[0].primitives[0].attributes.TEXCOORD_0
    }),
  })
  assert.equal(unassigned.assigned, 0)
  assert.deepEqual(
    [...unassigned.maps[0].merged.slice(0, 4)],
    [255, 48, 64, 255],
  )
  const session = await decodeSession(
    encodeSession(p, { undo: [], redo: [] }, {}),
    openProject,
  )
  let saved
  t.mock.method(
    URL,
    'createObjectURL',
    (blob) => {
      saved = blob
      return 'blob:test'
    },
    { times: 1 },
  )
  t.mock.method(globalThis, 'setTimeout', () => ({}), { times: 1 })
  saveProject(p)
  assert.ok(unzipSync(new Uint8Array(await saved.arrayBuffer()))['model.glb'])
  const reopened = await readProject(saved)
  for (const copy of [session, reopened]) {
    assert.equal(copy.format, 'glb')
    assert.deepEqual(copy.faces[0].points, p.faces[0].points)
    assert.deepEqual(
      copy.maps.map((m) => m.merged),
      p.maps.map((m) => m.merged),
    )
  }
})
