import * as THREE from 'three'
import { FBXLoader } from 'virtual:polygon-fbx'
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js'
import { setupFaces, syncUV } from './atlas'
import { installStack, layer, neutralColor } from './layers'
import { validMaterial } from './bake'
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate'
import { suffix, names, stats } from './paint'
import fbx from './sample/Rattlejaw.fbx?url'
import color from './sample/Rattlejaw_BaseColor.png'
import normal from './sample/Rattlejaw_NormalGL.png'
import rough from './sample/Rattlejaw_Roughness.png'
import metal from './sample/Rattlejaw_Metalness.png'

export const sample = {
  model: fbx,
  images: [color, normal, rough, metal],
  name: 'Rattlejaw',
}
export function classify(f) {
  const name = f.name.toLowerCase().replaceAll(/[-_. ]/g, '')
  if (/normal|nrm|norm/.test(name)) return 1
  if (/rough|rgh/.test(name)) return 2
  if (/metal|mtl/.test(name)) return 3
  if (/basecol|colou?r|albedo|diffuse|diff/.test(name)) return 0
  return -1
}
async function blob(src) {
  if (typeof src !== 'string') return src
  const response = await fetch(src)
  return response.blob()
}
async function decode(src, i) {
  if (!src) return null
  try {
    const image = await createImageBitmap(await blob(src), {
      colorSpaceConversion: 'none',
      premultiplyAlpha: 'none',
    })
    if (image.width > 4096 || image.height > 4096) {
      image.close()
      throw Error('size')
    }
    return image
  } catch (e) {
    throw Error(
      names[i] +
        (e.message === 'size'
          ? ' exceeds 4096 pixels per side.'
          : ' could not be decoded. Use PNG, JPEG or WebP.'),
    )
  }
}
export function makeMap(image, index, w, h, creator) {
  const canvas = document.createElement('canvas')
  canvas.width = image?.width || w
  canvas.height = image?.height || h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (image) {
    ctx.drawImage(image, 0, 0)
    image.close()
  } else {
    ctx.fillStyle = neutralColor(index, creator)
    ctx.fillRect(0, 0, w, h)
  }
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = index === 0 ? THREE.SRGBColorSpace : THREE.NoColorSpace
  texture.magFilter = texture.minFilter = THREE.NearestFilter
  texture.generateMipmaps = false
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  return installStack(
    {
      canvas,
      texture,
      index,
      w: canvas.width,
      h: canvas.height,
      stats: stats(pixels.data),
    },
    pixels,
  )
}
export async function openProject({ model, images, name }) {
  const buffer = await (await blob(model)).arrayBuffer()
  const manager = new THREE.LoadingManager()
  // Ignore any external images or paths referenced by the FBX. Maps come from the import form.
  manager.setURLModifier(
    () =>
      'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
  )
  let root
  try {
    root = new FBXLoader(manager).parse(buffer, '')
  } catch {
    throw Error(
      'Could not read this FBX. Try exporting a binary FBX with mesh geometry.',
    )
  }
  const meshes = []
  let triangles = 0
  root.traverse((o) => {
    if (o.isLight || o.isCamera) o.visible = false
    if (!o.isMesh) return
    if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals()
    triangles +=
      (o.geometry.index?.count || o.geometry.attributes.position.count) / 3
    meshes.push(o)
  })
  if (!meshes.length) throw Error('The FBX does not contain any mesh geometry.')
  const decoded = await Promise.all(images.map(decode)),
    ref = decoded.find(Boolean)
  // makeMap closes each ImageBitmap, which clears its dimensions.
  const width = ref?.width ?? 8
  const height = ref?.height ?? 8
  const maps = decoded.map((im, i) =>
    makeMap(im, i, width, height, !ref),
  )
  const [c, n, r, m] = maps.map((v) => v.texture)
  const material = new THREE.MeshStandardMaterial({
    map: c,
    normalMap: n,
    roughnessMap: r,
    metalnessMap: m,
    roughness: 1,
    metalness: 1,
    side: THREE.DoubleSide,
    alphaTest: 0.02,
  })
  const clay = new THREE.MeshStandardMaterial({
    color: 0x858991,
    roughness: 0.82,
    side: THREE.DoubleSide,
  })
  for (const mesh of meshes) mesh.material = [material, clay]
  root.updateMatrixWorld(true)
  const bounds = new THREE.Box3().setFromObject(root, true)
  const radius = bounds.getBoundingSphere(new THREE.Sphere()).radius
  if (!Number.isFinite(radius) || radius <= 0)
    throw Error('No visible geometry. Check the scale of the FBX.')
  const wrap = new THREE.Group()
  wrap.add(root)
  wrap.scale.setScalar(3 / radius)
  wrap.position
    .copy(bounds.getCenter(new THREE.Vector3()))
    .multiplyScalar(-3 / radius)
  wrap.updateMatrixWorld(true)
  const project = {
    creator: !ref,
    buffer,
    clay,
    maps,
    model: wrap,
    material,
    triangles: Math.round(triangles),
    name,
    meshes,
    baseY: ((bounds.min.y - bounds.max.y) * 1.5) / radius,
    dispose() {
      for (const map of maps) map.texture.dispose()
      material.dispose()
      clay.dispose()
      meshes.forEach((o) => o.geometry.dispose())
    },
  }
  setupFaces(project)
  return project
}
export function download(file, name) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(file)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}
export async function exportMaps(project, which) {
  const maps = which === -1 ? project.maps : [project.maps[which]]
  const files = {}
  for (const map of maps) {
    const png = await new Promise((resolve, reject) =>
      map.canvas.toBlob((b) =>
        b ? resolve(b) : reject(Error('Cannot encode PNG.')),
      ),
    )
    let file = project.name + '_' + suffix[map.index] + '.png'
    if (which !== -1) return download(png, file)
    files[file] = new Uint8Array(await png.arrayBuffer())
  }
  download(
    new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' }),
    project.name + '_Maps.zip',
  )
}
export function exportMesh(p) {
  const copy = p.model.children[0].clone()
  copy.updateMatrixWorld(true)
  copy.traverse((o) => {
    if (o.isLine) o.visible = false
  })
  const obj = new OBJExporter().parse(copy)
  download(new Blob([obj], { type: 'text/plain' }), p.name + '_UV.obj')
}
export function saveProject(p) {
  const files = { 'model.fbx': new Uint8Array(p.buffer) }
  const maps = p.maps.map((m, i) => ({
    w: m.w,
    h: m.h,
    active: m.layers.indexOf(m.current),
    layers: m.layers.map((l, j) => {
      const { name, opacity, visible, locked, blend, data, original } = l
      files[i + '-' + j + '-data'] = new Uint8Array(data.buffer)
      files[i + '-' + j + '-original'] = new Uint8Array(original.buffer)
      if (l.bake) files[i + '-' + j + '-bake'] = new Uint8Array(l.bake.buffer, l.bake.byteOffset, l.bake.byteLength)
      return { name, opacity, visible, locked, blend, diffuse: l.diffuse }
    }),
  }))
  files['project.json'] = strToU8(
    JSON.stringify({
      format: 1,
      name: p.name,
      creator: p.creator,
      maps,
      points: p.faces.map((f) => f.points),
    }),
  )
  download(new Blob([zipSync(files, { level: 3 })]), p.name + '.texel')
}
export async function readProject(file) {
  let size = 0
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter(entry) {
      size += entry.originalSize
      if (size > 768 * 1024 * 1024)
        throw Error('Project exceeds 768 MB uncompressed.')
      return true
    },
  })
  const fail = () => {
    throw Error('Invalid or incompatible Texel project.')
  }
  const meta = JSON.parse(strFromU8(files['project.json']))
  if (
    meta.format !== 1 ||
    meta.maps.length !== 4 ||
    typeof meta.name !== 'string'
  )
    fail()
  const p = await openProject({
    model: new Blob([files['model.fbx']]),
    images: [null, null, null, null],
    name: meta.name,
  })
  p.creator = !!meta.creator
  if (meta.points.length !== p.faces.length) fail()
  const valid = (v) => Number.isInteger(v) && v > 0 && v <= 4096
  p.maps.forEach((m, i) => {
    const { w, h, active, layers } = meta.maps[i]
    if (!valid(w) || !valid(h) || !layers.length || !layers[active]) fail()
    m.w = w
    m.h = h
    m.layers = layers.map(({ name, opacity, visible, locked, blend, diffuse }, j) => {
      const get = (k) => {
        const a = files[i + '-' + j + '-' + k]
        if (a?.length !== w * h * 4) fail()
        return new Uint8ClampedArray(a.buffer, a.byteOffset, a.length)
      }
      if (
        typeof name !== 'string' ||
        !Number.isFinite(opacity) ||
        typeof blend !== 'string'
      )
        fail()
      if (diffuse && (i !== 0 || !validMaterial(diffuse))) fail()
      return {
        ...layer(name, get('data'), get('original')),
        ...(diffuse && { diffuse, bake: get('bake') }),
        opacity,
        visible: !!visible,
        locked: !!locked,
        blend,
      }
    })
    m.active = m.layers[active].id
    m.update()
  })
  p.faces.forEach((f, i) => {
    const pts = meta.points[i]
    if (
      pts !== null &&
      (!Array.isArray(pts) ||
        pts.length !== f.vertices.length ||
        !pts.every(
          (a) => Array.isArray(a) && a.length === 2 && a.every(Number.isFinite),
        ))
    )
      fail()
    f.points = pts
  })
  syncUV(p)
  return p
}
