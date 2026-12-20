import * as THREE from 'three'
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js'
import { zipSync } from 'fflate'
import { defaults, suffix, names, stats } from './paint'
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
export function makeMap(image, index, w, h) {
  const canvas = document.createElement('canvas')
  canvas.width = image?.width || w
  canvas.height = image?.height || h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (image) {
    ctx.drawImage(image, 0, 0)
    image.close()
  } else {
    ctx.fillStyle = defaults[index]
    ctx.fillRect(0, 0, w, h)
  }
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = index === 0 ? THREE.SRGBColorSpace : THREE.NoColorSpace
  texture.magFilter = texture.minFilter = THREE.NearestFilter
  texture.generateMipmaps = false
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  return {
    canvas,
    texture,
    index,
    w: canvas.width,
    h: canvas.height,
    data: pixels.data,
    original: pixels.data.slice(),
    stats: stats(pixels.data),
    update(region) {
      if (region?.dirty)
        ctx.putImageData(
          pixels,
          0,
          0,
          region.left,
          region.top,
          region.right - region.left + 1,
          region.bottom - region.top + 1,
        )
      else ctx.putImageData(pixels, 0, 0)
      texture.needsUpdate = true
    },
  }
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
      'Could not read this FBX. Try exporting a binary FBX with mesh UVs.',
    )
  }
  const meshes = []
  let triangles = 0
  root.traverse((o) => {
    if (o.isLight || o.isCamera) o.visible = false
    if (!o.isMesh) return
    if (!o.geometry.attributes.uv)
      throw Error(
        'Missing UVs on ' +
          (o.name || 'a mesh') +
          '. Unwrap it before exporting the FBX.',
      )
    if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals()
    triangles +=
      (o.geometry.index?.count || o.geometry.attributes.position.count) / 3
    meshes.push(o)
  })
  if (!meshes.length) throw Error('The FBX does not contain any mesh geometry.')
  const decoded = await Promise.all(images.map(decode)),
    ref = decoded.find(Boolean)
  const maps = decoded.map((im, i) =>
    makeMap(im, i, ref?.width || 1024, ref?.height || 1024),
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
  for (const mesh of meshes) mesh.material = material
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
  return {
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
      meshes.forEach((o) => o.geometry.dispose())
    },
  }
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
