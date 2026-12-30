import React, {
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from 'react'

// The dial follows the pointer without causing React to redraw the editor.
// It never receives clicks, so the next pointer-down can paint immediately.
export default forwardRef(function BrushDial({ active, angle, onChange }, ref) {
  const dial = useRef(null)
  const timer = useRef(null)
  const current = useRef(angle)
  current.current = angle

  function hide() {
    clearTimeout(timer.current)
    timer.current = null
    dial.current?.classList.remove('shown')
    dial.current?.setAttribute('aria-hidden', 'true')
  }
  function turn(delta) {
    const next = (current.current + delta + 360) % 360
    current.current = next
    onChange(next)
    clearTimeout(timer.current)
    dial.current.classList.add('shown')
    dial.current.setAttribute('aria-hidden', 'false')
    timer.current = setTimeout(hide, 1000)
  }
  useImperativeHandle(ref, () => ({ turn }))
  useLayoutEffect(() => {
    if (!active) hide()
  }, [active])
  useLayoutEffect(() => {
    function follow(e) {
      const style = dial.current.style
      style.left = e.clientX + 'px'
      style.top = e.clientY + 'px'
    }
    function wheel(e) {
      if (
        !timer.current ||
        !e.deltaY ||
        e.ctrlKey ||
        e.metaKey ||
        !e.target.closest?.('.surface')
      )
        return
      e.preventDefault()
      e.stopPropagation()
      turn(Math.sign(e.deltaY) * (e.shiftKey ? 1 : 5))
    }
    window.addEventListener('pointermove', follow, true)
    window.addEventListener('pointerdown', hide, true)
    window.addEventListener('wheel', wheel, { capture: true, passive: false })
    window.addEventListener('blur', hide)
    return () => {
      window.removeEventListener('pointermove', follow, true)
      window.removeEventListener('pointerdown', hide, true)
      window.removeEventListener('wheel', wheel, true)
      window.removeEventListener('blur', hide)
    }
  })
  useLayoutEffect(() => () => clearTimeout(timer.current), [])
  const radians = (angle * Math.PI) / 180
  return (
    <div className="brush-dial" ref={dial} aria-hidden="true">
      <svg viewBox="0 0 92 92" aria-hidden="true" fill="none">
        <circle cx="46" cy="46" r="38" stroke="#131318df" strokeWidth="11" />
        <circle cx="46" cy="46" r="38" stroke="#bab7c6" strokeWidth="2" />
        <circle
          cx="46"
          cy="46"
          r="38"
          stroke="var(--color-primary)"
          strokeWidth="4"
          pathLength="360"
          strokeDasharray={angle + ' 360'}
          transform="rotate(-90 46 46)"
        />
        {[0, 90, 180, 270].map((v) => (
          <path
            key={v}
            d="M46 4v7"
            stroke="white"
            transform={'rotate(' + v + ' 46 46)'}
          />
        ))}
        <circle
          cx={46 + 38 * Math.sin(radians)}
          cy={46 - 38 * Math.cos(radians)}
          r="5"
          fill="var(--color-primary)"
          stroke="#15151c"
          strokeWidth="1.5"
        />
      </svg>
      <output aria-label="Brush angle">{angle}°</output>
    </div>
  )
})
