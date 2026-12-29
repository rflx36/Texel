import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { PerspectiveCamera } from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { setNavigation } from '../src/navigation.js'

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
        button, clientX: type === 'pointerdown' ? 50 : 85, clientY: 40,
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
