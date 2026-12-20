import React, { useEffect, useRef, useState, useLayoutEffect } from 'react'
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
import { clamp } from './paint'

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
export function View3D({ project, preview = false, paint, tool, change }) {
  const el = useRef(),
    api = useRef(),
    latest = useRef()
  latest.current = { paint, tool }
  const [grid, setGrid] = useState(true),
    [flat, setFlat] = useState(false),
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
    controls.mouseButtons = {
      LEFT: preview ? T.MOUSE.ROTATE : null,
      MIDDLE: T.MOUSE.PAN,
      RIGHT: T.MOUSE.ROTATE,
    }
    controls.enablePan = true
    controls.minDistance = 0.12
    controls.maxDistance = 95
    controls.touches.ONE = preview ? T.TOUCH.ROTATE : null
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
    function resize() {
      const w = node.clientWidth,
        h = node.clientHeight
      if (!w || !h) return
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      if (first || !manual) {
        reset()
        first = false
      }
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
      const hit = ray.intersectObjects(project.meshes, false)[0]
      if (!hit?.uv) return
      const f = (n) => (n >= 0 && n <= 1 ? n : n - Math.floor(n))
      return {
        x: Math.min(m.w - 1, Math.floor(f(hit.uv.x) * m.w)),
        y: Math.min(m.h - 1, Math.floor((1 - f(hit.uv.y)) * m.h)),
        id: hit.object.id,
      }
    }
    api.current = { render, reset, pick, controls, gridObj, plain, raw }
    controls.addEventListener('start', () => {
      manual = true
    })
    const observer = new ResizeObserver(resize)
    observer.observe(node)
    controls.addEventListener('change', render)
    resize()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
      controls.dispose()
      project.meshes.forEach((m) => (m.material = project.material))
      raw.forEach((t) => t.dispose())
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
    const v = api.current
    if (!v) return
    v.controls.mouseButtons.LEFT =
      preview || tool === 'Hand' ? T.MOUSE.ROTATE : null
    v.controls.touches.ONE = preview || tool === 'Hand' ? T.TOUCH.ROTATE : null
    v.gridObj.visible = grid
    v.plain.map = v.raw[paint?.map.index || 0]
    if (flat) v.plain.map.needsUpdate = true
    project.meshes.forEach((o) => {
      o.material = flat ? v.plain : project.material
      o.castShadow = !flat
      o.receiveShadow = !flat
    })
    v.render()
  }, [project, preview, tool, grid, flat, paint?.map, change])
  const events = paint?.events((x, y) => api.current?.pick(x, y), true)
  return (
    <div className={'scene view ' + (preview ? 'demo' : '')}>
      <div
        className="surface absolute inset-0"
        style={{ cursor: preview || tool === 'Hand' ? 'grab' : 'crosshair' }}
        ref={el}
        {...events}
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
        ) : (
          <>
            <Orbit /> Right drag to orbit <span>·</span> Scroll to zoom
          </>
        )}
      </div>
    </div>
  )
}

function drawUV(project, ctx, w, h) {
  ctx.beginPath()
  for (const m of project.meshes) {
    const g = m.geometry,
      uv = g.attributes.uv,
      idx = g.index
    for (let i = 0; i < (idx?.count || uv.count); i += 3) {
      for (let j = 0; j < 3; j++) {
        const k = idx ? idx.getX(i + j) : i + j,
          x = uv.getX(k) * w,
          y = (1 - uv.getY(k)) * h
        if (j) ctx.lineTo(x, y)
        else ctx.moveTo(x, y)
      }
      ctx.closePath()
    }
  }
  ctx.strokeStyle = '#b4fd65aa'
  ctx.lineWidth = 1
  ctx.stroke()
}
export function TextureView({ project, paint, change, tool }) {
  const { map, selection, cfg } = paint
  const ref = useRef(),
    canvas = useRef(),
    uv = useRef(),
    drag = useRef(),
    cursor = useRef()
  const [area, setArea] = useState([1, 1]),
    [view, set] = useState({ x: 0, y: 0, z: 1 }),
    [lines, show] = useState(false)
  const fit = Math.max(
      0.001,
      Math.min((area[0] - 56) / map.w, (area[1] - 112) / map.h),
    ),
    scale = fit * view.z
  const width = map.w * scale,
    height = map.h * scale,
    left = (area[0] - width) / 2 + view.x,
    top = (area[1] - height) / 2 + view.y
  useLayoutEffect(() => {
    const ob = new ResizeObserver(([e]) =>
      setArea([e.contentRect.width, e.contentRect.height]),
    )
    ob.observe(ref.current)
    return () => ob.disconnect()
  }, [])
  useLayoutEffect(() => {
    const ctx = canvas.current.getContext('2d')
    ctx.clearRect(0, 0, map.w, map.h)
    ctx.drawImage(map.canvas, 0, 0)
  }, [map, change])
  useEffect(() => {
    if (!lines) return
    const ctx = uv.current.getContext('2d')
    ctx.clearRect(0, 0, 2048, 2048)
    drawUV(project, ctx, 2048, 2048)
  }, [project, lines])
  function zoom(f, x = 0, y = 0) {
    set((v) => {
      let z = clamp(v.z * f, 0.25, 80)
      return { z, x: x + ((v.x - x) * z) / v.z, y: y + ((v.y - y) * z) / v.z }
    })
  }
  function pick(x, y) {
    const b = canvas.current.getBoundingClientRect()
    let px = Math.floor(((x - b.left) * map.w) / b.width),
      py = Math.floor(((y - b.top) * map.h) / b.height)
    if (px >= 0 && py >= 0 && px < map.w && py < map.h) return { x: px, y: py }
  }
  const events = paint.events(pick, false)
  return (
    <div
      className="view texview"
      ref={ref}
      onContextMenu={(e) => e.preventDefault()}
      onWheel={(e) => {
        const b = ref.current.getBoundingClientRect()
        zoom(
          Math.exp(-e.deltaY * 0.0016),
          e.clientX - b.left - area[0] / 2,
          e.clientY - b.top - area[1] / 2,
        )
      }}
    >
      <div
        className="surface absolute inset-0"
        style={{ cursor: tool === 'Hand' ? 'grab' : 'crosshair' }}
        onPointerDown={(e) => {
          if (e.button !== 0 || tool === 'Hand') {
            drag.current = { x: e.clientX - view.x, y: e.clientY - view.y }
            e.currentTarget.setPointerCapture(e.pointerId)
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
          {lines && (
            <canvas
              ref={uv}
              className="absolute inset-0"
              width={2048}
              height={2048}
            />
          )}
          {scale >= 11 && (
            <div
              className="pixels absolute inset-0"
              style={{ backgroundSize: scale + 'px ' + scale + 'px' }}
            />
          )}
          {selection && (
            <div
              className="marquee"
              style={{
                left: selection.x * scale,
                top: selection.y * scale,
                width: selection.w * scale,
                height: selection.h * scale,
              }}
            />
          )}
          <div ref={paint.linked} className="linked" />
        </div>
        {['Brush', 'Eraser'].includes(tool) && (
          <div
            ref={cursor}
            className="tipcursor"
            style={{
              width: cfg.size * scale,
              height: cfg.size * scale,
              borderRadius: cfg.shape === 'Round' ? '50%' : 0,
            }}
          />
        )}
      </div>
      <div className="viewhead">
        <div className="viewtag">
          <ImageIcon />
          2D texture
        </div>
        <div className="floatbar">
          <Icon
            label="UV wireframe"
            active={lines}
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
