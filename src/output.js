import * as THREE from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import { zipSync } from 'fflate'
import { neutralColor } from './layers.js'
import { rgb, suffix } from './paint.js'

// Test the flattened canvas, including visibility, opacity and live padding.
// A flat custom value (including solid white roughness) is still meaningful.
export function usedMaps(project, page) {
  return project.maps.filter(({ index, merged, w }) => {
    const [r, g, b] = rgb(neutralColor(index, project.creator))
    let visible = false
    let different = false
    const count = page ? page.w * page.h : merged.length / 4
    for (let k = 0; k < count; k++) {
      const i = page
        ? (Math.floor(k / page.w) * w + page.x + (k % page.w)) * 4
        : k * 4
      const alpha = merged[i + 3]
      if (alpha) visible = true
      if (
        alpha !== 255 ||
        merged[i] !== r ||
        merged[i + 1] !== g ||
        merged[i + 2] !== b
      )
        different = true
      if (visible && different) return true
    }
    return false
  })
}

export function exportList(project) {
  if (!project.pages) return usedMaps(project)
  return project.pages.flatMap((page, i) =>
    usedMaps(project, page).map((m) => ({
      index: m.index,
      w: page.w,
      h: page.h,
      page,
      source: m,
      code: i * 4 + m.index,
    })),
  )
}
function pageCanvas(map) {
  if (!map.page) return map.canvas
  const { w, h, page, source } = map
  const canvas =
    typeof document === 'undefined'
      ? new OffscreenCanvas(w, h)
      : document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  canvas.getContext('2d').drawImage(source.canvas, page.x, 0, w, h, 0, 0, w, h)
  return canvas
}

export async function mapDownload(project, which) {
  const maps = exportList(project).filter(
    (m) => which === -1 || (m.code ?? m.index) === which,
  )
  if (!maps.length) return null
  const files = {}
  for (const map of maps) {
    const png = await new Promise((resolve, reject) =>
      pageCanvas(map).toBlob(
        (b) => (b ? resolve(b) : reject(Error('Cannot encode PNG.'))),
        'image/png',
      ),
    )
    const name =
      project.name +
      '_' +
      (map.page ? map.page.name + '_' : '') +
      suffix[map.index] +
      '.png'
    if (which !== -1) return { blob: png, name, count: 1 }
    files[name] = new Uint8Array(await png.arrayBuffer())
  }
  return {
    blob: new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' }),
    name: project.name + '_Maps.zip',
    count: maps.length,
  }
}

function pageMaterial(project, maps, page) {
  const textures = []
  for (const map of maps) {
    const texture = new THREE.CanvasTexture(pageCanvas(map))
    texture.name = (page ? page.name + '_' : '') + suffix[map.index]
    texture.colorSpace =
      map.index === 0 ? THREE.SRGBColorSpace : THREE.NoColorSpace
    texture.magFilter = THREE.NearestFilter
    texture.minFilter = THREE.NearestMipmapLinearFilter
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping
    textures[map.index] = texture
  }
  const [color, normal, roughness, metallic] = textures
  const material = new THREE.MeshStandardMaterial({
    name: page?.name ?? 'Texel',
    color: color ? '#ffffff' : neutralColor(0, project.creator),
    map: color ?? null,
    normalMap: normal ?? null,
    roughnessMap: roughness ?? null,
    roughness: roughness ? 1 : rgb(neutralColor(2))[0] / 255,
    metalnessMap: metallic ?? null,
    metalness: metallic ? 1 : 0,
    side: THREE.DoubleSide,
    alphaTest: color ? 0.02 : 0,
  })
  return { material, textures }
}

export async function glbDownload(project) {
  const maps = exportList(project)
  const sets = (project.pages ?? [null]).map((page) =>
    pageMaterial(
      project,
      maps.filter((m) => !page || m.page === page),
      page,
    ),
  )
  const indices = []
  project.model.children[0].traverse((node) => {
    if (node.isMesh) indices.push(node.atlasIndex ?? 0)
  })
  let cursor = 0
  // Use the imported hierarchy, excluding the editor's framing transform.
  // Rebuild materials so focus ghosts and flat channel previews never export.
  const root = clone(project.model.children[0])
  const geometries = []
  try {
    root.traverse((node) => {
      node.userData = {}
      if (node.isLine || node.isCamera || node.isLight) node.visible = false
      if (!node.isMesh) return
      const { material } = sets[indices[cursor++]]
      const geometry = node.geometry.clone()
      geometries.push(geometry)
      node.geometry = geometry
      geometry.userData = {}
      geometry.deleteAttribute('color')
      const groups = geometry.groups
      geometry.clearGroups()
      for (const group of groups) {
        const index = group.materialIndex % 2
        const prior = geometry.groups.at(-1)
        if (
          prior?.materialIndex === index &&
          prior.start + prior.count === group.start
        )
          prior.count += group.count
        else geometry.addGroup(group.start, group.count, index)
      }
      node.material = geometry.groups.some((g) => g.materialIndex === 1)
        ? [material, project.clay]
        : material
    })
    root.updateMatrixWorld(true)
    const bytes = await new GLTFExporter().parseAsync(root, { binary: true })
    return new Blob([bytes], { type: 'model/gltf-binary' })
  } finally {
    for (const geometry of geometries) geometry.dispose()
    for (const { textures, material } of sets) {
      textures.forEach((texture) => texture.dispose())
      material.dispose()
    }
  }
}
