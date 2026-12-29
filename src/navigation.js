import { MOUSE, TOUCH } from 'three'

export function setNavigation(controls, tool, preview) {
  // The sample is orbit-only on primary drag. Painting tools own that
  // gesture in the editor unless Hand is selected or Space is held.
  const hand = tool === 'Hand'
  controls.mouseButtons.LEFT = preview ? MOUSE.ROTATE : hand ? MOUSE.PAN : null
  controls.mouseButtons.MIDDLE = MOUSE.PAN
  controls.mouseButtons.RIGHT = MOUSE.ROTATE
  controls.touches.ONE = preview ? TOUCH.ROTATE : hand ? TOUCH.PAN : null
}
