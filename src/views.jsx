import React, { useEffect, useRef, useState, useLayoutEffect } from 'react'
import { frameSelection, setNavigation, updateClipping, zoomTexture } from './navigation.js'
import { faceEdges } from './topology'
import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import {
  Box,
  Scan,
  Grid2X2,
  Minus,
  Plus,
  Image as ImageIcon,
  Orbit,
  Move,
  Sun,
  Boxes,
  Rotate3D,
} from 'lucide-react'
import { Tip } from './components/ui/dialog'
import { Button } from './components/ui/button'
import { clamp, rgb } from './paint'
import { setFocusGroups } from './atlas'
import { boundary } from './focus'
import References from './References'

export function Icon({ label, icon: Icon, active, children, ...props }) {
  return (
    <Tip label={label}>
      <Button
        variant={active ? 'active' : 'ghost'}
        aria-label={label}
        size="tiny"
        {...props}
      >
        {Icon && <Icon />}
        {children}
      </Button>
    </Tip>
  )
}
const pickerCursor = `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28"><path d="M2 26l1-6L14 9l-2-2 2-2 2 2 4-4q4-3 6 1 1 2-1 4l-4 4 2 2-2 2-2-2L8 25z" fill="#16171a" stroke="white" stroke-width="1.6"/><path d="M5 22l10-10" stroke="white" stroke-width="2"/></svg>')}") 2 26, crosshair`
function pointer(tool) {
  return tool === 'Hand'
    ? 'grab'
    : tool === 'Eyedropper'
      ? pickerCursor
      : 'crosshair'
}
export function View3D({ project, preview = false, paint, tool, change }) {
  const el = useRef(),
    api = useRef(),
    latest = useRef()
  latest.current = { paint, tool }
  const nav = (project.nav ??= {})
  const [grid, setGrid] = useState(nav.grid ?? true),
    [flat, setFlat] = useState(nav.flat ?? false),
    [failed, setFailed] = useState(false)
  useLayoutEffect(() => {
    const node = el.current
    if (!node) return
    let renderer
    try {
      renderer = new T.WebGLRenderer({
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true,
      })
    } catch {
      setFailed(true)
      return
    }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = T.PCFSoftShadowMap
    const scene = new T.Scene(),
      camera = new T.PerspectiveCamera(29, 1, 0.01, 500),
      canvas = renderer.domElement
    node.prepend(canvas)
    const controls = new OrbitControls(camera, canvas)
    controls.enablePan = true
    const gridObj = new T.GridHelper(34, 54, 0x81858e, 0x868994)
    gridObj.material.transparent = true
    gridObj.material.opacity = 0.125
    gridObj.position.y = project.baseY - 0.012
    scene.add(project.model, gridObj)
    const ground = new T.Mesh(
      new T.PlaneGeometry(50, 50),
      new T.ShadowMaterial({ opacity: 0.42 }),
    )
    ground.rotation.x = -Math.PI / 2
    ground.position.y = project.baseY - 0.001
    ground.receiveShadow = true
    scene.add(ground)
    const room = new RoomEnvironment(),
      pm = new T.PMREMGenerator(renderer),
      env = pm.fromScene(room, 0.025)
    scene.environment = env.texture
    scene.environmentIntensity = 0.45
    room.dispose()
    pm.dispose()
    const key = new T.DirectionalLight(0xfff1dd, 1.62)
    key.position.set(3, 7, 5)
    key.castShadow = true
    key.shadow.mapSize.set(1024, 1024)
    Object.assign(key.shadow.camera, {
      left: -4,
      right: 4,
      top: 4,
      bottom: -4,
      near: 0.1,
      far: 24,
    })
    key.shadow.bias = -0.0007
    key.shadow.normalBias = 0.012
    key.shadow.radius = 3
    const rim = new T.DirectionalLight(0xe1e5ff, 1.6)
    rim.position.set(-3, 4, -5)
    scene.add(key, rim, new T.HemisphereLight(0xfffaff, 0x827c90, 0.84))
    const raw = project.maps.map((m) => {
      const t = new T.CanvasTexture(m.canvas)
      t.colorSpace = T.SRGBColorSpace
      t.wrapS = t.wrapT = T.RepeatWrapping
      t.magFilter = t.minFilter = T.NearestFilter
      t.generateMipmaps = false
      return t
    })
    const plain = new T.MeshBasicMaterial({
      map: project.maps[0].texture,
      alphaTest: 0.02,
      side: T.DoubleSide,
    })
    const ghosts = [project.material, project.clay, plain].map((source) => {
      const m = source.clone()
      m.transparent = true
      m.forceSinglePass = true
      m.alphaTest = 0
      return m
    })
    const ray = new T.Raycaster()
    let frame = 0,
      first = true,
      manual = false
    function render() {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0
          renderer.render(scene, camera)
        })
    }
    function reset() {
      manual = false
      if (!preview) delete nav.camera
      const dir = new T.Vector3(0.84, 0.28, 0.57).normalize()
      camera.position.copy(dir).multiplyScalar(12)
      controls.target.set(0, 0, 0)
      controls.update()
      camera.updateMatrixWorld()
      const pt = new T.Vector3()
      let dist = 0
      const factor = Math.tan((camera.fov * Math.PI) / 360)
      // Fit projected mesh vertices in both axes with room for the orbit controls.
      for (const m of project.meshes) {
        const attr = m.geometry.attributes.position
        for (
          let i = 0;
          i < attr.count;
          i += Math.max(1, Math.floor(attr.count / 25000))
        ) {
          m.getVertexPosition(i, pt)
            .applyMatrix4(m.matrixWorld)
            .applyMatrix4(camera.matrixWorldInverse)
          dist = Math.max(
            dist,
            pt.z +
              12 +
              Math.max(
                Math.abs(pt.y) * 1.21,
                (Math.abs(pt.x) / camera.aspect) * 1.14,
              ) /
                factor,
          )
        }
      }
      camera.position.copy(dir).multiplyScalar(dist || 12)
      controls.update()
      render()
    }
    function rememberCamera() {
      if (manual && !preview)
        nav.camera = {
          position: camera.position.toArray(),
          target: controls.target.toArray(),
        }
    }
    function centerFocus() {
      const region = latest.current.paint?.region
      if (first || preview || !region || nav.framed === region.key) return
      project.model.updateMatrixWorld(true)
      frameSelection(controls, region.selected)
      manual = true
      nav.framed = region.key
      rememberCamera()
      render()
    }
    function resize() {
      const w = node.clientWidth,
        h = node.clientHeight
      if (!w || !h) return
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      if (first && !preview && nav.camera) {
        camera.position.fromArray(nav.camera.position)
        controls.target.fromArray(nav.camera.target)
        controls.update()
        manual = true
        first = false
      } else if (first || !manual) {
        reset()
        first = false
      }
      centerFocus()
      render()
    }
    function pick(x, y) {
      const b = canvas.getBoundingClientRect(),
        m = latest.current.paint?.map
      if (!m) return
      ray.setFromCamera(
        new T.Vector2(
          ((x - b.left) / b.width) * 2 - 1,
          1 - ((y - b.top) / b.height) * 2,
        ),
        camera,
      )
      const targets = latest.current.paint.region?.selected
      const hit = ray
        .intersectObjects(project.meshes, false)
        .find((h) => !h.object.texelLocked && (!targets || targets.has(h.object.faceLookup[h.faceIndex])))
      if (!hit?.uv) return
      const page = project.pages?.[hit.object.atlasIndex]
      const f = (n) => (n >= 0 && n <= 1 ? n : n - Math.floor(n))
      const u = f(hit.uv.x), v = f(1 - hit.uv.y)
      const pixel = (t, size) => Math.min(size - 1, Math.floor(t * size))
      return {
        x: page ? page.x + pixel(u, page.w) : pixel(u, m.w),
        y: pixel(v, page?.h ?? m.h),
        id: hit.object.id,
        face: hit.object.faceLookup[hit.faceIndex],
      }
    }
    api.current = { render, reset, pick, controls, gridObj, plain, raw, ghosts, centerFocus }
    controls.addEventListener('start', () => {
      manual = true
    })
    const observer = new ResizeObserver(resize)
    observer.observe(node)
    function cameraChanged() {
      updateClipping(controls)
      rememberCamera()
      render()
    }
    controls.addEventListener('change', cameraChanged)
    // Tiny wheel steps can fall below OrbitControls' change-event threshold.
    controls.addEventListener('end', cameraChanged)
    resize()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
      api.current?.disposePages?.()
      controls.dispose()
      project.meshes.forEach(
        (m) => (m.material = [project.material, project.clay]),
      )
      raw.forEach((t) => t.dispose())
      ghosts.forEach((m) => m.dispose())
      plain.dispose()
      ground.geometry.dispose()
      ground.material.dispose()
      gridObj.dispose()
      env.dispose()
      key.shadow.dispose()
      renderer.dispose()
      canvas.remove()
      api.current = null
    }
  }, [project, preview])
  useLayoutEffect(() => {
    api.current?.centerFocus()
  }, [project, paint?.region?.key])
  useLayoutEffect(() => {
    const region = paint?.region
    if (!region) return
    setFocusGroups(project, region.selected)
    return () => setFocusGroups(project, null)
  }, [project, paint?.region])
  // Keep local UVs on each mesh. Shared texture sources let strokes and
  // hover previews update both material views without copying whole images.
  useLayoutEffect(() => {
    const v = api.current
    if (!v) return
    v.disposePages?.()
    v.pageSets = null
    v.disposePages = null
    if (!project.pages) return
    const resources = []
    v.pageSets = project.pages.map(page => {
      const source = flat ? v.plain : project.material
      const material = source.clone()
      material.name = page.name
      if (flat) material.map = v.raw[paint?.map.index ?? 0]
      for (const key of ['map','normalMap','roughnessMap','metalnessMap']) {
        if (!material[key]) continue
        const t = material[key] = material[key].clone()
        t.repeat.set(page.w / project.maps[0].w, page.h / project.maps[0].h)
        t.offset.set(page.x / project.maps[0].w, 1 - t.repeat.y)
        resources.push(t)
      }
      const ghost = material.clone()
      ghost.transparent = true
      ghost.forceSinglePass = true
      ghost.alphaTest = 0
      resources.push(material, ghost)
      return {material, ghost}
    })
    v.disposePages = () => resources.forEach(r => r.dispose())
  }, [project, project.pages, flat, paint?.map])
  useLayoutEffect(() => {
    const v = api.current
    if (!paint?.stamp || !v) return
    const map = paint.map
    const texture = flat ? v.raw[map.index] : map.texture
    function draw(image) {
      const source = image || map.canvas
      if (!image && texture.image === source) return
      texture.image = source
      texture.needsUpdate = true
      for (const {material} of v.pageSets ?? [])
        for (const key of ['map','normalMap','roughnessMap','metalnessMap'])
          if (material[key]?.source === texture.source) material[key].needsUpdate = true
      v.render()
    }
    const unsubscribe = paint.stamp.subscribe(draw)
    return () => {
      unsubscribe()
      if (texture.image !== map.canvas) {
        texture.image = map.canvas
        texture.needsUpdate = true
        if (api.current) v.render()
      }
    }
  }, [paint?.stamp, paint?.map, flat])
  useLayoutEffect(() => {
    const v = api.current
    if (!v) return
    setNavigation(v.controls, tool, preview)
    if (!preview) Object.assign(nav, { grid, flat })
    v.gridObj.visible = grid
    v.plain.map = v.raw[paint?.map.index || 0]
    if (flat) {
      const t = v.plain.map,
        dim = t.image.width + 'x' + t.image.height
      if (t.userData.dim !== dim) {
        t.dispose()
        t.userData.dim = dim
      }
      t.needsUpdate = true
    }
    const dim = !!paint?.region
    const [litGhost, clayGhost, flatGhost] = v.ghosts
    flatGhost.map = v.plain.map
    for (const m of v.ghosts) {
      m.opacity = (paint?.visibility ?? 50) / 100
      m.visible = m.opacity > 0
    }
    for (const {material, ghost} of v.pageSets ?? []) {
      ghost.opacity = litGhost.opacity
      ghost.visible = litGhost.visible
      for (const key of ['map','normalMap','roughnessMap','metalnessMap'])
        if (material[key]) material[key].needsUpdate = true
    }
    project.meshes.forEach((o) => {
      const set = v.pageSets?.[o.atlasIndex]
      o.material = [
        set?.material ?? (flat ? v.plain : project.material),
        project.clay,
        set?.ghost ?? (flat ? flatGhost : litGhost),
        clayGhost,
      ]
      o.castShadow = !flat && !dim
      o.receiveShadow = !flat && !dim
    })
    v.render()
  }, [
    project,
    preview,
    tool,
    grid,
    flat,
    paint?.map,
    project.pages,
    change,
    paint?.region,
    paint?.visibility,
  ])
  useLayoutEffect(() => {
    const f = paint?.face
    if (!f || !api.current || !f.mesh.layers.isEnabled(0)) return
    const outline = new T.LineSegments(
      new T.BufferGeometry().setFromPoints(
        faceEdges(f).outer.flat().map((k) => f.vertices[k]).map((i) =>
          f.mesh
            .getVertexPosition(i, new T.Vector3())
            .applyMatrix4(f.mesh.matrixWorld),
        ),
      ),
      new T.LineBasicMaterial({
        color: 0xff832e,
        transparent: true,
        depthTest: false,
      }),
    )
    const tint = new T.Mesh(
      new T.BufferGeometry().setFromPoints(
        f.corners.map((i) =>
          f.mesh
            .getVertexPosition(f.vertices[i], new T.Vector3())
            .applyMatrix4(f.mesh.matrixWorld),
        ),
      ),
      new T.MeshBasicMaterial({
        color: 0xff8b37,
        opacity: 0.28,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        side: T.DoubleSide,
      }),
    )
    tint.renderOrder = 99
    if (paint.uv || !paint.region) project.model.parent.add(tint)
    outline.renderOrder = 100
    outline.name = 'TexelFocus'
    project.model.parent.add(outline)
    api.current.render()
    return () => {
      tint.removeFromParent()
      tint.geometry.dispose()
      tint.material.dispose()
      outline.removeFromParent()
      outline.geometry.dispose()
      outline.material.dispose()
      api.current?.render()
    }
  }, [paint?.face,paint?.uv,!!paint?.region,project.hierarchy])
  const events = paint?.events((x, y) => api.current?.pick(x, y), true)
  return (
    <div className={'scene view ' + (preview ? 'demo' : '')}>
      <div
        className="surface absolute inset-0"
        style={{ cursor: preview ? 'grab' : pointer(tool) }}
        ref={el}
        {...events}
        onWheel={() => paint?.stamp.clear()}
        onContextMenu={(e) => e.preventDefault()}
      />
      {failed && (
        <div className="absolute inset-0 grid place-content-center text-muted p-8">
          Enable WebGL 2 for the 3D view. The 2D texture editor remains
          available.
        </div>
      )}
      <div className="viewhead">
        <div className="viewtag">
          <Box />
          {preview ? 'Sample preview' : '3D model'}
        </div>
        <div className="floatbar">
          {!preview && (
            <Icon
              label="Isolate active map"
              icon={Sun}
              active={flat}
              onClick={() => setFlat(!flat)}
            />
          )}
          <Icon
            label="Ground grid"
            icon={Grid2X2}
            active={grid}
            onClick={() => setGrid(!grid)}
          />
          <Icon
            label="Frame model"
            icon={Scan}
            onClick={() => api.current?.reset()}
          />
        </div>
      </div>
      <div className="scenehint">
        {preview ? (
          <>
            <Rotate3D /> Drag to orbit
          </>
        ) : tool === 'Hand' ? (
          <>
            <Move /> Drag to pan · Right drag to orbit
          </>
        ) : (
          <>
            <Orbit /> {paint?.hint || 'Right drag to orbit · Scroll to zoom'}
          </>
        )}
      </div>
    </div>
  )
}

function edgePath(face, kind, scale = 1) {
  const point = i => face.points[i].map(n => n * scale).join(',')
  return faceEdges(face)[kind].map(([a,b]) => 'M' + point(a) + 'L' + point(b)).join('')
}

function SelectedUV({ face, scale }) {
  const outline = edgePath(face, 'outer', scale)
  const triangles = []
  for (let i = 0; i < face.corners.length; i += 3)
    triangles.push('M' + face.corners.slice(i,i+3).map(k =>
      face.points[k].map(n => n * scale).join(',')).join('L') + 'Z')
  return (
    <>
      <path d={triangles.join('')} fill="#ff8a393d" />
      <path d={edgePath(face, 'inner', scale)} fill="none" stroke="#ffd597"
        strokeWidth={1.25} strokeDasharray="4 3" />
      <path d={outline} stroke="#18110c" strokeWidth={4} fill="none" />
      <path d={outline} stroke="#ff882f" strokeWidth={2} fill="none" />
    </>
  )
}

function Wire({ project, width, height, change }) {
  const { w, h } = project.maps[0]
  const d = React.useMemo(
    () =>
      project.faces
        .map((f) =>
          f.points
            ? edgePath(f, 'outer')
            : '',
        )
        .join(''),
    [project, change],
  )
  return (
    <svg
      className="absolute inset-0 overflow-visible"
      width={width}
      height={height}
      viewBox={'0 0 ' + w + ' ' + h}
      fill="none"
      strokeLinejoin="round"
    >
      <path
        d={d}
        stroke="#060d1bcc"
        strokeWidth={2.25}
        vectorEffect="non-scaling-stroke"
      />
      <path
        d={d}
        stroke="#99c5e3"
        strokeWidth={1}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}
function Mask({ selection, map }) {
  const ref = useRef()
  useLayoutEffect(() => {
    const ctx = ref.current.getContext('2d')
    const img = ctx.createImageData(map.w, map.h),
      mask = selection.mask
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue
      const edge =
        !mask[i - 1] ||
        !mask[i + 1] ||
        !mask[i - map.w] ||
        !mask[i + map.w] ||
        i % map.w === 0 ||
        (i + 1) % map.w === 0
      const j = i * 4
      img.data[j] = 182
      img.data[j + 1] = 247
      img.data[j + 2] = 103
      img.data[j + 3] = mask[i] * (edge ? 0.5 : 0.22)
    }
    ctx.putImageData(img, 0, 0)
  }, [selection, map])
  return (
    <canvas
      ref={ref}
      className="absolute inset-0"
      style={{ imageRendering: 'pixelated' }}
      width={map.w}
      height={map.h}
    />
  )
}
function PaddingOverlay({ coverage, map, patch }) {
  const ref = useRef()
  const { w, h } = map
  const { tint, transparency } = patch
  useLayoutEffect(() => {
    const ctx = ref.current.getContext('2d')
    const image = ctx.createImageData(w, h)
    const [r, g, b] = rgb(tint)
    for (let i = 0; i < coverage.length; i++) {
      if (coverage[i] <= 0) continue
      const offset = i * 4
      image.data[offset] = r
      image.data[offset + 1] = g
      image.data[offset + 2] = b
      image.data[offset + 3] = 255
    }
    ctx.putImageData(image, 0, 0)
  }, [coverage, tint, w, h])
  return (
    <canvas ref={ref} className="absolute inset-0" width={w} height={h}
      aria-label="UV padding preview"
      style={{ imageRendering: 'pixelated', opacity: 1 - transparency / 100 }} />
  )
}
export function TextureView({ project, paint, change, tool, patch }) {
  const { map, selection, cfg } = paint
  const nav = (project.nav ??= {})
  const ref = useRef(),
    canvas = useRef(),
    drag = useRef(),
    cursor = useRef()
  const [area, setArea] = useState([1, 1]),
    [view, set] = useState(nav.texture ?? { x: 0, y: 0, z: 1 }),
    [wire, show] = useState(nav.wire ?? false)
  const lines = wire || paint.uv
  const region = paint.region
  const outline = React.useMemo(() => region && boundary(region), [region])
  const alpha = React.useMemo(() => {
    if (!region) return null
    const a = document.createElement('canvas')
    a.width = map.w
    a.height = map.h
    const ctx = a.getContext('2d'),
      image = ctx.createImageData(a.width, a.height)
    const outside = Math.round(paint.visibility * 2.55)
    for (let i = 0; i < region.mask.length; i++)
      image.data[i * 4 + 3] = region.mask[i] ? 255 : outside
    ctx.putImageData(image, 0, 0)
    return a
  }, [region, paint.visibility])
  const [showRefs, toggleRefs] = useState(nav.showRefs ?? true)
  const refs = !paint.uv && showRefs
  const size = refs ? Math.max(30, Math.min(150,area[0]*.16,(area[1]-112)*.26)) : 0
  const reserve = refs ? size+12 : 0
  const fit = Math.max(
      0.001,
      Math.min((area[0] - (refs ? 2*size+36 : 56)) / map.w, (area[1] - 112 - reserve) / map.h),
    ),
    scale = fit * view.z
  const width = map.w * scale,
    height = map.h * scale,
    left = (area[0] - width) / 2 + view.x,
    top = (area[1] - reserve - height) / 2 + view.y
  useLayoutEffect(() => {
    const ob = new ResizeObserver(([e]) =>
      setArea([e.contentRect.width, e.contentRect.height]),
    )
    ob.observe(ref.current)
    return () => ob.disconnect()
  }, [])
  useLayoutEffect(() => {
    const ctx = canvas.current.getContext('2d')
    function draw(image) {
      ctx.clearRect(0, 0, map.w, map.h)
      ctx.drawImage(image || map.canvas, 0, 0)
      if (alpha) {
        ctx.save()
        ctx.globalCompositeOperation = 'destination-in'
        ctx.drawImage(alpha, 0, 0)
        ctx.restore()
      }
    }
    draw()
    return paint.stamp.subscribe(draw)
  }, [map, change, alpha, paint.stamp])
  useLayoutEffect(() => {
    nav.texture = view
    nav.wire = wire
    nav.showRefs = showRefs
  }, [view, wire, nav, showRefs])
  function zoom(f, x = 0, y = 0) {
    set((v) => zoomTexture(v, f, x, y))
  }
  function pick(x, y) {
    const b = canvas.current.getBoundingClientRect()
    if (
      paint.uv &&
      x >= b.left - 8 &&
      x <= b.right + 8 &&
      y >= b.top - 8 &&
      y <= b.bottom + 8
    ) {
      const fx = clamp(((x - b.left) * map.w) / b.width, 0, map.w),
        fy = clamp(((y - b.top) * map.h) / b.height, 0, map.h)
      return {
        x: Math.min(map.w - 1, Math.floor(fx)),
        y: Math.min(map.h - 1, Math.floor(fy)),
        fx,
        fy,
        scale,
      }
    }
    let px = Math.floor(((x - b.left) * map.w) / b.width),
      py = Math.floor(((y - b.top) * map.h) / b.height)
    const secondary = project.pages?.[1]
    if (secondary && px >= secondary.x && py >= secondary.h) return
    if (px >= 0 && py >= 0 && px < map.w && py < map.h)
      return {
        x: px,
        y: py,
        fx: ((x - b.left) * map.w) / b.width,
        fy: ((y - b.top) * map.h) / b.height,
        scale,
      }
  }
  const events = paint.events(pick, false)
  const surface = useRef()
  function startPan(e) {
    events.onPointerLeave()
    drag.current = { x: e.clientX - view.x, y: e.clientY - view.y }
    surface.current.setPointerCapture(e.pointerId)
  }
  return (
    <div
      className="view texview"
      ref={ref}
      onPointerDownCapture={(e) => {
        if (e.target.closest('.ref-image,.ref-empty') && (e.button === 1 || tool === 'Hand')) {
          e.preventDefault()
          e.stopPropagation()
          startPan(e)
        }
      }}
      onContextMenu={(e) => e.preventDefault()}
      onWheel={(e) => {
        if (e.target.closest('.ref-actions')) return
        events.onPointerLeave()
        const b = ref.current.getBoundingClientRect()
        zoom(
          Math.exp(-e.deltaY * 0.0016),
          e.clientX - b.left - area[0] / 2,
          e.clientY - b.top - (area[1] - reserve) / 2,
        )
      }}
    >
      <div
        className="surface absolute inset-0"
        ref={surface}
        style={{ cursor: pointer(tool) }}
        onPointerDown={(e) => {
          if (e.button !== 0 || tool === 'Hand') {
            startPan(e)
          } else events.onPointerDown(e)
        }}
        onPointerMove={(e) => {
          if (drag.current) {
            set({
              ...view,
              x: e.clientX - drag.current.x,
              y: e.clientY - drag.current.y,
            })
            return
          }
          events.onPointerMove(e)
          const p = pick(e.clientX, e.clientY)
          if (cursor.current) {
            cursor.current.style.display = p ? 'block' : 'none'
            if (p) {
              cursor.current.style.left =
                left + scale * (p.x - Math.floor(cfg.size / 2)) + 'px'
              cursor.current.style.top =
                top + scale * (p.y - Math.floor(cfg.size / 2)) + 'px'
            }
          }
        }}
        onPointerLeave={() => {
          events.onPointerLeave()
          if (cursor.current) cursor.current.style.display = 'none'
        }}
        onPointerUp={(e) => {
          drag.current = null
          events.onPointerUp(e)
        }}
        onPointerCancel={(e) => {
          drag.current = null
          events.onPointerCancel(e)
        }}
      >
        <div className="sheet" style={{ width, height, left, top }}>
          <canvas ref={canvas} width={map.w} height={map.h} />
          {project.pages?.map(page => (
            <div key={page.name} aria-label={page.name + ' atlas'}
              className="pointer-events-none absolute top-0 border border-primary/70"
              style={{left:page.x*scale, width:page.w*scale, height:page.h*scale}} />
          ))}
          {project.pages && !project.fullAtlas.equal && <div aria-hidden="true" className="absolute bottom-0 right-0 pointer-events-none bg-panel/90"
            style={{width:project.pages[1].w*scale,height:project.pages[1].h*scale}} />}
          {paint.uv && map.paddingSources && patch.transparency < 100 && (
            <PaddingOverlay coverage={map.paddingSources} map={map} patch={patch} />
          )}
          {lines && (
            <Wire
              project={project}
              width={width}
              height={height}
              change={change}
            />
          )}
          {scale >= 11 && (
            <div
              className="pixels absolute inset-0"
              style={{ backgroundSize: scale + 'px ' + scale + 'px' }}
            />
          )}
          {outline && (
            <svg
              className="absolute inset-0 overflow-visible"
              viewBox={'0 0 ' + map.w + ' ' + map.h}
              width={width}
              height={height}
              fill="none"
              aria-label="Focused UV pixels"
            >
              <path
                d={outline}
                stroke="#141418"
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
              />
              <path
                className="focusEdge"
                d={outline}
                stroke="#fff"
                strokeWidth="1.5"
                strokeDasharray="5 5"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          )}
          {paint.uv && paint.face?.points && (
            <svg
              className="absolute inset-0 overflow-visible"
              width={width}
              height={height}
            >
              <SelectedUV face={paint.face} scale={scale} />
              {!paint.face.slots && paint.face.points.map(([x, y], i) => (
                <circle
                  key={i}
                  cx={x * scale}
                  cy={y * scale}
                  r={4}
                  fill="white"
                  stroke="#17181a"
                />
              ))}
            </svg>
          )}
          {selection?.mask ? (
            <Mask map={map} selection={selection} />
          ) : (
            selection && (
              <div
                className="marquee"
                style={{
                  left: selection.x * scale,
                  top: selection.y * scale,
                  width: selection.w * scale,
                  height: selection.h * scale,
                }}
              />
            )
          )}
          <div ref={paint.linked} className="linked"
            style={{transform: tool === 'Brush' ? 'rotate(' + paint.brushAngle + 'deg)' : undefined}} />
        </div>
        {['Brush', 'Eraser'].includes(tool) && (
          <div
            ref={cursor}
            className="tipcursor"
            style={{
              width: cfg.size * scale,
              height: cfg.size * scale,
              transform: tool === 'Brush' ? 'rotate(' + paint.brushAngle + 'deg)' : undefined,
              borderRadius: cfg.shape === 'Round' ? '50%' : 0,
            }}
          />
        )}
      </div>
      {refs && <References area={area} size={size} fitWidth={map.w*fit} fitHeight={map.h*fit} paint={paint} view={view} />}
      <div className="viewhead">
        <div className="viewtag">
          <ImageIcon />
          {paint.uv ? 'UV editor' : '2D texture'}
        </div>
        <div className="floatbar">
          {!paint.uv && <Icon label="Show references" active={showRefs} icon={ImageIcon}
            onClick={() => toggleRefs(!showRefs)} />}
          <Icon
            label="UV wireframe"
            active={lines}
            disabled={paint.uv}
            icon={Boxes}
            onClick={() => show(!lines)}
          />
          <Icon
            label="Fit texture"
            icon={Scan}
            onClick={() => set({ x: 0, y: 0, z: 1 })}
          />
        </div>
      </div>
      <div className="floatbar zoom">
        <Icon label="Zoom out" icon={Minus} onClick={() => zoom(0.8)} />
        <button
          className="w-14 text-xs"
          title="Actual size"
          onClick={() => set({ x: 0, y: 0, z: 1 / fit })}
        >
          {Math.round(scale * 100)}%
        </button>
        <Icon label="Zoom in" icon={Plus} onClick={() => zoom(1.25)} />
      </div>
    </div>
  )
}
