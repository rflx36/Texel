import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { neutralColor } from './layers.js'

export function isGLB(buffer) {
  return (
    buffer.byteLength >= 4 &&
    new DataView(buffer).getUint32(0, true) === 0x46546c67
  )
}

function makeCanvas(w, h) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  return canvas
}

// glTF stores metallic and roughness in B and G. Keep separate editable,
// grayscale channels, including the material's scalar multipliers.
export function splitChannel(data, channel, factor) {
  for (let i = 0; i < data.length; i += 4) {
    const value = Math.round(data[i + channel] * factor)
    data[i] = data[i + 1] = data[i + 2] = value
    data[i + 3] = 255
  }
}

function drawMap(set, index) {
  const { textures, material, factors, flip } = set
  const image = textures[index]?.image
  const canvas = makeCanvas(image?.width ?? set.w, image?.height ?? set.h)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const { width, height } = canvas
  if (image) {
    if (flip) {
      ctx.translate(0, height)
      ctx.scale(1, -1)
    }
    ctx.drawImage(image, 0, 0)
  } else {
    ctx.fillStyle = neutralColor(index, false)
    if (index === 0) ctx.fillStyle = '#' + material.color.getHexString()
    if (index > 1 && factors[index] != null) {
      const gray = Math.round(255 * factors[index])
      ctx.fillStyle = 'rgb(' + [gray, gray, gray].join(',') + ')'
    }
    ctx.fillRect(0, 0, width, height)
  }
  if (image && index > 1) {
    const pixels = ctx.getImageData(0, 0, width, height)
    splitChannel(pixels.data, index - 1, factors[index] ?? 1)
    ctx.putImageData(pixels, 0, 0)
  }
  if (
    index === 0 &&
    ((image && material.color.getHex() !== 0xffffff) || material.opacity !== 1)
  ) {
    const pixels = ctx.getImageData(0, 0, width, height)
    const data = pixels.data
    const color = new THREE.Color()
    for (let i = 0; i < data.length; i += 4) {
      if (image) {
        color
          .setRGB(
            data[i] / 255,
            data[i + 1] / 255,
            data[i + 2] / 255,
            THREE.SRGBColorSpace,
          )
          .multiply(material.color)
          .convertLinearToSRGB()
        data[i] = color.r * 255
        data[i + 1] = color.g * 255
        data[i + 2] = color.b * 255
      }
      data[i + 3] *= material.opacity
    }
    ctx.putImageData(pixels, 0, 0)
  }
  return canvas
}

// A single texture set keeps its original UV space. Distinct material sets
// occupy separate tiles because the editor has a single four-channel atlas.
function layout(sets) {
  let width = 0,
    row = 0,
    y = 0,
    x = 0
  for (const set of sets) {
    if (x + set.w > 4096) {
      y += row
      row = x = 0
    }
    if (set.w > 4096 || y + set.h > 4096)
      throw Error(
        'GLB textures exceed the 4096 px atlas limit. Reduce texture sizes before importing.',
      )
    set.x = x
    set.y = y
    x += set.w
    row = Math.max(row, set.h)
    width = Math.max(width, x)
  }
  return { width, height: y + row }
}

function geometryFor(mesh, set, atlas) {
  const source = mesh.geometry
  const g = source.index ? source.toNonIndexed() : source.clone()
  const count = g.attributes.position.count
  if (count % 3) throw Error('Invalid GLB triangle data.')
  g.userData.polygons = Array.from({ length: count / 3 }, (_, i) => [
    3 * i,
    [0, 1, 2],
  ])
  const uv = g.attributes[set?.uvName ?? 'uv']
  if (!uv || !set) {
    g.deleteAttribute('uv')
    return g
  }
  const coords = new THREE.BufferAttribute(new Float32Array(count * 2), 2)
  const v = new THREE.Vector2()
  for (let i = 0; i < count; i++) {
    v.fromBufferAttribute(uv, i)
    if (set.transform) v.applyMatrix3(set.transform)
    const t = set.flip ? 1 - v.y : v.y
    if (!Number.isFinite(v.x) || !Number.isFinite(t))
      throw Error('Invalid UV coordinates in GLB.')
    if (
      (set.w !== atlas.width || set.h !== atlas.height) &&
      (v.x < 0 || v.x > 1 || t < 0 || t > 1)
    )
      throw Error(
        'Tiled UVs across multiple GLB materials require a single texture atlas.',
      )
    coords.setXY(
      i,
      (set.x + v.x * set.w) / atlas.width,
      1 - (set.y + t * set.h) / atlas.height,
    )
  }
  g.setAttribute('uv', coords)
  return g
}

export async function loadGLB(buffer, overrides = []) {
  const manager = new THREE.LoadingManager()
  let failed = false
  manager.onError = () => {
    failed = true
  }
  manager.setURLModifier((url) => {
    if (/^(blob:|data:)/i.test(url)) return url
    failed = true
    throw Error('Use a self-contained GLB with embedded textures.')
  })
  let gltf
  try {
    gltf = await new GLTFLoader(manager)
      .setMeshoptDecoder(MeshoptDecoder)
      .parseAsync(buffer, '')
  } catch (error) {
    if (failed) throw Error('Use a self-contained GLB with embedded textures.')
    throw Error('Could not load GLB. ' + error.message)
  }
  if (failed)
    throw Error(
      'Could not decode a GLB texture. Embed PNG, JPEG or WebP images.',
    )
  const { scene: root, parser } = gltf
  root.userData.unitScaleFactor = 100
  const meshes = []
  root.traverse((node) => {
    if (node.isMesh) meshes.push(node)
  })
  const sets = new Map(),
    assignments = new Map()
  // Texel exports use Three's native V coordinates and vertically flipped
  // image bytes. Restore the original editable image on a round trip.
  const fromTexel =
    gltf.asset.generator?.startsWith('THREE.GLTFExporter') &&
    meshes.some((m) => m.material.name === 'Texel')
  for (const mesh of meshes) {
    if (mesh.isInstancedMesh)
      throw Error('Expand instanced meshes before importing this GLB.')
    const material = mesh.material
    const textures = [
      material.map,
      material.normalMap,
      material.roughnessMap,
      material.metalnessMap,
    ]
    const pbr =
      parser.json.materials?.[parser.associations.get(material)?.materials]
        ?.pbrMetallicRoughness
    const factors = [null, null, pbr?.roughnessFactor, pbr?.metallicFactor]
    const active = textures.filter(Boolean)
    const channel = active[0]?.channel ?? 0
    const uvName = channel ? 'uv' + channel : 'uv'
    const uv = mesh.geometry.attributes[uvName]
    if (
      (!uv && !active.length) ||
      (fromTexel && material.name !== 'Texel' && !active.length)
    )
      continue
    for (const texture of active) {
      texture.updateMatrix()
      if (
        texture.channel !== channel ||
        !texture.matrix.equals(active[0].matrix)
      )
        throw Error(
          'Use a common UV set and texture transform for all GLB paint channels.',
        )
      if (texture.image.width > 4096 || texture.image.height > 4096)
        throw Error('GLB textures exceed 4096 pixels per side.')
    }
    const key = JSON.stringify([
      textures.map((t) => t?.source.uuid),
      material.color,
      material.opacity,
      factors,
    ])
    if (!sets.has(key)) {
      const ref = active[0]?.image
      sets.set(key, {
        textures,
        material,
        factors,
        flip: fromTexel,
        w: ref?.width ?? 8,
        h: ref?.height ?? 8,
      })
    }
    assignments.set(mesh, {
      set: sets.get(key),
      uvName,
      transform: active[0]?.matrix,
    })
  }
  const tiles = [...sets.values()]
  if (tiles.length > 1) {
    for (const set of tiles) {
      for (const t of set.textures) {
        if (!t) continue
        set.w = Math.max(set.w, t.image.width)
        set.h = Math.max(set.h, t.image.height)
      }
    }
    tiles.sort((a, b) => b.h - a.h || b.w - a.w)
  }
  const atlas = layout(tiles)
  for (const mesh of meshes) {
    const item = assignments.get(mesh)
    mesh.geometry = geometryFor(mesh, item && { ...item.set, ...item }, atlas)
  }
  const images = [0, 1, 2, 3].map((i) => {
    if (!tiles.length || overrides[i]) return null
    if (tiles.length === 1) return drawMap(tiles[0], i)
    const canvas = makeCanvas(atlas.width, atlas.height)
    const ctx = canvas.getContext('2d')
    ctx.imageSmoothingEnabled = false
    for (const set of tiles)
      ctx.drawImage(drawMap(set, i), set.x, set.y, set.w, set.h)
    return canvas
  })
  const bitmaps = new Set()
  for (const material of new Set(meshes.map((m) => m.material))) {
    for (const t of Object.values(material))
      if (t?.isTexture) {
        bitmaps.add(t.image)
        t.dispose()
      }
    material.dispose()
  }
  for (const bitmap of bitmaps) bitmap?.close?.()
  return { root, images, sets: tiles.length }
}
