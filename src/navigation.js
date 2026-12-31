import { Box3, MathUtils, MOUSE, TOUCH, Vector3 } from 'three'

export function setNavigation(controls, tool, preview) {
  // The sample is orbit-only on primary drag. Painting tools own that
  // gesture in the editor unless Hand is selected or Space is held.
  const hand = tool === 'Hand'
  controls.mouseButtons.LEFT = preview ? MOUSE.ROTATE : hand ? MOUSE.PAN : null
  controls.mouseButtons.MIDDLE = MOUSE.PAN
  controls.mouseButtons.RIGHT = MOUSE.ROTATE
  controls.touches.ONE = preview ? TOUCH.ROTATE : hand ? TOUCH.PAN : null
}

// Frame the actual polygon vertices in the current viewing direction. The
// center becomes the orbit pivot, independent of the imported mesh origin.
export function frameSelection(controls, selected) {
  const camera = controls.object
  const point = new Vector3(),
    box = new Box3()
  function visit(fn) {
    for (const face of selected)
      for (const i of face.vertices)
        fn(
          face.mesh
            .getVertexPosition(i, point)
            .applyMatrix4(face.mesh.matrixWorld),
        )
  }
  visit((p) => box.expandByPoint(p))
  if (box.isEmpty()) return
  const center = box.getCenter(new Vector3())
  const inverse = camera.quaternion.clone().invert()
  const slope = Math.tan(MathUtils.degToRad(camera.getEffectiveFOV() / 2))
  const direction = new Vector3(0, 0, 1).applyQuaternion(camera.quaternion)
  let distance = 0.005
  visit((p) => {
    p.sub(center).applyQuaternion(inverse)
    const extent = Math.max(Math.abs(p.x) / camera.aspect, Math.abs(p.y))
    distance = Math.max(distance, p.z + (1.25 * extent) / slope)
  })
  // Leave clearance for end-on geometry and room to orbit long, narrow parts.
  distance = Math.max(distance, box.min.distanceTo(box.max) * 0.6)
  controls.target.copy(center)
  camera.position.copy(center).addScaledVector(direction, distance)
  controls.update()
  updateClipping(controls)
  camera.updateMatrixWorld()
}

// Move the clipping planes with the camera without constraining orbit distance.
export function updateClipping(controls) {
  const camera = controls.object
  const distance = controls.getDistance()
  const near = Math.max(Number.EPSILON, Math.min(0.01, distance * 0.005))
  const far = Math.max(500, distance * 2 + 10)
  if (near === camera.near && far === camera.far) return
  camera.near = near
  camera.far = far
  camera.updateProjectionMatrix()
}

export function zoomTexture(view, factor, x, y) {
  const z = view.z * factor
  const nextX = x + (view.x - x) * factor
  const nextY = y + (view.y - y) * factor
  if (!(z > 0) || ![z, nextX, nextY].every(Number.isFinite)) return view
  return { z, x: nextX, y: nextY }
}
