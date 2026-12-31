import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate'
import { applyHierarchy } from './sceneTree.js'
import { syncUV } from './atlas.js'
import { swap } from './paint.js'
import { layer } from './layers.js'

export function capture(project, map, type) {
  const single = type === 'layer' || type === 'reset'
  const maps = type === 'atlas' ? project.maps : single ? [map] : []
  return {
    ...(type === 'atlas' && { fullAtlas: project.fullAtlas ?? null }),
    ...(type === 'hierarchy' && { hierarchy: project.hierarchy ?? {} }),
    stacks: maps.map(({ index, layers, w, h, active }) => ({
      index,
      layers,
      w,
      h,
      active,
    })),
    points: single || type === 'hierarchy' ? null : project.faces.map((f) => f.points),
  }
}
export function applySnapshot(project, before) {
  for (const { index, ...stack } of before.stacks)
    Object.assign(project.maps[index], stack)
  if (before.fullAtlas !== undefined) project.fullAtlas = before.fullAtlas
  if (before.hierarchy) applyHierarchy(project, before.hierarchy)
  if (before.points) {
    if (before.points.length !== project.faces.length)
      throw Error('Face count changed')
    project.faces.forEach((f, i) => (f.points = before.points[i]))
    syncUV(project)
  }
  for (const { index } of before.stacks) project.maps[index].update()
}
export function swapSnapshot(project, item) {
  const current = capture(project, item.map, item.type)
  applySnapshot(project, item.before)
  item.before = current
}

export function swapPaint(project, item) {
  for (const patch of [item, ...(item.channels ?? [])]) {
    if (patch.before) swapSnapshot(project, patch)
    else {
      patch.map.active = patch.layer
      swap(patch)
      patch.map.update()
    }
  }
}

// History layers can share their pixel arrays with the current stack. Store
// references once so undoing a brush stroke updates both after restoration.
export function encodeSession(project, history, ui) {
  const files = { [project.format || 'fbx']: new Uint8Array(project.buffer) },
    refs = new Map(),
    shapes = [],
    ids = new Map()
  function pixels(a) {
    if (!refs.has(a)) {
      const key = 'b' + refs.size
      refs.set(a, key)
      files[key] = new Uint8Array(a.buffer, a.byteOffset, a.byteLength)
    }
    return refs.get(a)
  }
  function snapshot({ stacks, points, hierarchy, fullAtlas }) {
    return {
      fullAtlas,
      hierarchy,
      stacks: stacks.map((s) => ({
        ...s,
        layers: s.layers.map((l) => ({
          ...l,
          data: pixels(l.data),
          original: pixels(l.original),
          ...(l.bake && { bake: pixels(l.bake) }),
        })),
      })),
      points: points?.map((p) => {
        if (!p) return null
        if (!ids.has(p)) {
          ids.set(p, shapes.length)
          shapes.push(p)
        }
        return ids.get(p)
      }),
    }
  }
  const entry = ({ map, before, data, channels, ...rest }) => ({
    ...(channels && { channels: channels.map(entry) }),
    ...rest,
    map: map.index,
    ...(before ? { before: snapshot(before) } : { data: pixels(data) }),
  })
  const current = capture(project, null, 'atlas')
  const meta = {
    format: 1,
    name: project.name,
    creator: project.creator,
    topology: project.topology,
    nav: project.nav,
    current: snapshot({ ...current, hierarchy: project.hierarchy }),
    undo: history.undo.map(entry),
    redo: history.redo.map(entry),
    ui,
    shapes,
  }
  files.state = strToU8(
    JSON.stringify(meta, (_, v) =>
      v instanceof Uint8Array ? { byteRef: pixels(v) } : v,
    ),
  )
  return zipSync(files, { level: 1 })
}
export async function decodeSession(bytes, openProject) {
  const files = unzipSync(bytes)
  const state = JSON.parse(strFromU8(files.state), (_, v) =>
    v?.byteRef ? files[v.byteRef] : v,
  )
  if (state.format !== 1) throw Error('Unknown session format')
  const project = await openProject({
    model: new Blob([files.glb ?? files.fbx]),
    images: [null, null, null, null],
    name: state.name,
    topology: state.topology ?? false,
  })
  project.creator = state.creator
  project.nav = state.nav
  const refs = new Map(),
    ids = new Map()
  function pixels(key) {
    if (!refs.has(key)) {
      const b = files[key]
      refs.set(key, new Uint8ClampedArray(b.buffer, b.byteOffset, b.byteLength))
    }
    return refs.get(key)
  }
  function id(key) {
    if (!ids.has(key)) ids.set(key, layer('', new Uint8ClampedArray(0)).id)
    return ids.get(key)
  }
  function snapshot({ stacks, points, hierarchy, fullAtlas }) {
    return {
      fullAtlas,
      hierarchy,
      stacks: stacks.map((s) => ({
        ...s,
        active: id(s.active),
        layers: s.layers.map((l) => ({
          ...l,
          id: id(l.id),
          data: pixels(l.data),
          original: pixels(l.original),
          ...(l.bake && { bake: pixels(l.bake) }),
        })),
      })),
      points: points?.map((i) => (i === null ? null : state.shapes[i])),
    }
  }
  function entry({ map, before, data, channels, ...rest }) {
    return {
      ...(channels && { channels: channels.map(entry) }),
      ...rest,
      map: project.maps[map],
      ...(before
        ? { before: snapshot(before) }
        : { layer: id(rest.layer), data: pixels(data) }),
    }
  }
  applySnapshot(project, snapshot(state.current))
  project.restored = {
    ui: state.ui,
    history: { undo: state.undo.map(entry), redo: state.redo.map(entry) },
  }
  return project
}

const key = 'texel.session.v1'
function b64(bytes) {
  let text = ''
  for (let i = 0; i < bytes.length; i += 24576)
    text += btoa(String.fromCharCode(...bytes.subarray(i, i + 24576)))
  return text
}
let dbPromise
function db() {
  return (dbPromise ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('texel-projects', 1)
    r.onupgradeneeded = () => r.result.createObjectStore('sessions')
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  }))
}
async function store(action, bytes) {
  const database = await db()
  return new Promise((resolve, reject) => {
    const tx = database.transaction(
      'sessions',
      action === 'get' ? 'readonly' : 'readwrite',
    )
    const bucket = tx.objectStore('sessions')
    const request =
      action === 'put' ? bucket.put(bytes, key) : bucket[action](key)
    tx.oncomplete = () => resolve(request.result)
    tx.onabort = () => reject(tx.error)
  })
}
let revision = 0
export function writeSession(bytes) {
  const current = ++revision
  try {
    if (bytes.length <= 3800000) {
      const prev = localStorage.getItem(key)
      localStorage.setItem(key, b64(bytes))
      if (prev === 'db') store('delete').catch(() => {})
      return true
    }
  } catch {
    /* Use browser database if local storage is full. */
  }
  return store('put', bytes).then(() => {
    if (current === revision) {
      try {
        localStorage.setItem(key, 'db')
      } catch {
        /* Read directly from database if storage is blocked. */
      }
    }
    return true
  })
}
export async function readSession(openProject) {
  let data
  try {
    data = localStorage.getItem(key)
  } catch {}
  const bytes =
    data && data !== 'db'
      ? Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
      : await store('get')
  return bytes ? decodeSession(bytes, openProject) : null
}
export function clearSession() {
  revision++
  try {
    localStorage.removeItem(key)
  } catch {}
  store('delete').catch(() => {})
}
