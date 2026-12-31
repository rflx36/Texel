import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { BoxGeometry, Mesh, PerspectiveCamera, Vector3 } from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import {
  frameSelection,
  updateClipping,
  setNavigation,
  zoomTexture,
} from '../src/navigation.js'

test('Hand pans in screen space and right-drag still orbits', () => {
  const { window } = new JSDOM('<canvas></canvas>')
  const canvas = window.document.querySelector('canvas')
  Object.defineProperty(canvas, 'clientHeight', { value: 600 })
  canvas.setPointerCapture = canvas.releasePointerCapture = () => {}
  const camera = new PerspectiveCamera(29, 1, 0.01, 500)
  camera.position.set(2, 3, 5)
  const controls = new OrbitControls(camera, canvas)
  function drag(button, pointerType = 'mouse') {
    const start = camera.position.clone()
    const target = controls.target.clone()
    const direction = camera.quaternion.clone()
    for (const type of ['pointerdown', 'pointermove', 'pointerup']) {
      const e = new window.MouseEvent(type, {
        button,
        clientX: type === 'pointerdown' ? 50 : 85,
        clientY: 40,
      })
      Object.assign(e, { pointerId: 1, pointerType })
      canvas.dispatchEvent(e)
    }
    const shift = controls.target.clone().sub(target)
    const motion = camera.position.clone().sub(start)
    if (shift.length() > 1e-6) {
      assert.ok(motion.distanceTo(shift) < 1e-6)
      assert.ok(camera.quaternion.angleTo(direction) < 1e-6)
      return 'pan'
    }
    return motion.length() > 1e-6 ? 'orbit' : 'stationary'
  }
  try {
    setNavigation(controls, 'Hand', false)
    assert.equal(drag(0), 'pan')
    assert.equal(drag(0, 'touch'), 'pan')
    assert.equal(drag(2), 'orbit')
    setNavigation(controls, 'Brush', false)
    assert.equal(drag(0), 'stationary')
    assert.equal(drag(1), 'pan')
    assert.equal(drag(2), 'orbit')
    setNavigation(controls, undefined, true)
    assert.equal(drag(0), 'orbit')
  } finally {
    controls.dispose()
    window.close()
  }
})

function cube(size = 1) {
  const mesh = new Mesh(new BoxGeometry(size, size, size).toNonIndexed())
  mesh.faceLookup = []
  const faces = Array.from({ length: 6 }, (_, i) => {
    const face = { mesh, vertices: [0, 1, 2, 3, 4, 5].map((v) => i * 6 + v) }
    mesh.faceLookup.push(face, face)
    return face
  })
  return { mesh, faces }
}

test('face, connected selection and object frame world vertices at the orbit center', () => {
  const { mesh, faces } = cube(0.32)
  mesh.scale.set(1.2, 0.6, 2)
  mesh.rotation.set(0.22, -0.34, 0.41)
  mesh.position.set(1.2, -2, 0.63)
  mesh.updateMatrixWorld(true)
  for (const aspect of [0.4, 2]) {
    const camera = new PerspectiveCamera(29, aspect, 0.01, 500)
    camera.position.set(3, 4, 10)
    const controls = new OrbitControls(camera, null)
    const original = camera.quaternion.clone()
    for (const selected of [[faces[0]], faces.slice(1, 4), faces]) {
      frameSelection(controls, new Set(selected))
      const vertices = selected.flatMap((f) =>
        f.vertices.map((i) =>
          mesh
            .getVertexPosition(i, new Vector3())
            .applyMatrix4(mesh.matrixWorld),
        ),
      )
      const min = new Vector3(Infinity, Infinity, Infinity)
      const max = min.clone().negate()
      for (const p of vertices) {
        min.min(p)
        max.max(p)
        const screen = p.clone().project(camera)
        assert.ok(Math.max(Math.abs(screen.x), Math.abs(screen.y)) <= 0.801)
        assert.ok(Math.abs(screen.z) < 1)
      }
      assert.ok(controls.target.distanceTo(min.lerp(max, 0.5)) < 1e-6)
      assert.ok(camera.quaternion.angleTo(original) < 1e-6)
      assert.ok(controls.getDistance() < 10)
    }
    const center = controls.target.clone()
    const radius = controls.getDistance()
    camera.position
      .sub(center)
      .applyAxisAngle(new Vector3(0, 1, 0), Math.PI / 3)
      .add(center)
    controls.update()
    assert.ok(controls.target.distanceTo(center) < 1e-6)
    assert.ok(Math.abs(radius - controls.getDistance()) < 1e-6)
  }
})

test('3D zoom keeps a constant ratio through close-ups and past the old far limit', () => {
  const { window } = new JSDOM('<canvas></canvas>')
  const canvas = window.document.querySelector('canvas')
  const camera = new PerspectiveCamera(29, 1, 0.01, 500)
  camera.position.z = 9
  const controls = new OrbitControls(camera, canvas)
  setNavigation(controls, 'Brush', false)
  const step = (deltaY) => {
    const before = controls.getDistance()
    canvas.dispatchEvent(
      new window.WheelEvent('wheel', { deltaY, cancelable: true }),
    )
    updateClipping(controls)
    return controls.getDistance() / before
  }
  try {
    const ratio = step(-100)
    assert.ok(ratio < 1)
    for (let i = 0; i < 180; i++) assert.ok(Math.abs(step(-100) - ratio) < 1e-8)
    assert.ok(controls.getDistance() < 0.002)
    assert.ok(camera.near < controls.getDistance())
    for (let i = 0; i < 280; i++) step(100)
    assert.ok(controls.getDistance() > 500)
    assert.ok(camera.far > controls.getDistance())
    frameSelection(controls, new Set([cube(0.002).faces[4]]))
    assert.ok(controls.getDistance() < 0.01)
    assert.ok(camera.near < controls.getDistance())
    assert.ok(Math.abs(step(-100) - ratio) < 1e-8)
  } finally {
    controls.dispose()
    window.close()
  }
})

test('texture zoom has no magnification cap or taper and stays anchored', () => {
  const view = { x: 12, y: 21, z: 1 }
  let current = view
  for (let i = 0; i < 40; i++) {
    const next = zoomTexture(current, 1.25, 125, 73)
    assert.equal(next.z, current.z * 1.25)
    current = next
  }
  assert.ok(current.z > 1000)
  assert.ok(Math.abs((current.x - 125) / current.z - (view.x - 125)) < 1e-6)
  assert.ok(Math.abs((current.y - 73) / current.z - (view.y - 73)) < 1e-6)
  for (let i = 0; i < 65; i++) current = zoomTexture(current, 0.8, 125, 73)
  assert.ok(current.z < 0.01)
})
