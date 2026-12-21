import React, { useLayoutEffect, useRef, useState } from 'react'
import { Check, ChevronsUpDown, PaintRoller } from 'lucide-react'
import { DialogTitle, DialogDescription } from './components/ui/dialog'
import { Stroke } from './paint'
import { findTip, tips } from './brushes'

function Preview({ tip, small = false }) {
  const canvas = useRef()
  useLayoutEffect(() => {
    const ctx = canvas.current.getContext('2d')
    const w = 240,
      h = 94,
      data = new Uint8ClampedArray(w * h * 4)
    const drip = tip.name === 'Leaks' || tip.name === 'Rain'
    const size = drip
      ? 30
      : tip.name === 'Stitch'
        ? 30
        : tip.category === 'Basic'
          ? 34
          : 40
    const brush = new Stroke(
      { w, h, data, index: 0 },
      {
        tool: 'Brush',
        tip: tip.name,
        seed: 43823,
        shape: 'Round',
        size,
        color: '#e2e5eb',
        end: '#eceff0',
        hardness: tip.hardness,
        opacity: 100,
      },
    )
    let prev
    for (let x = 28; x <= 212; x += 2) {
      const p = {
        x,
        y: Math.round(
          (drip ? 24 : h / 2) + Math.sin((x - 22) * 0.033) * (drip ? 6 : 13),
        ),
      }
      if (prev) brush.line(prev, p)
      else brush.dab(p)
      prev = p
    }
    ctx.putImageData(new ImageData(data, w, h), 0, 0)
  }, [tip])
  return (
    <canvas
      className={small ? 'tip-mini' : 'tip-sample'}
      ref={canvas}
      aria-hidden="true"
      width="240"
      height="94"
    />
  )
}

export function BrushButton({ name, open }) {
  const tip = findTip(name)
  return (
    <button
      className="tip-trigger"
      aria-label={'Brush library · ' + tip.name}
      aria-haspopup="dialog"
      onClick={open}
    >
      <Preview tip={tip} small />
      <span>{tip.name}</span>
      <ChevronsUpDown size={14} />
    </button>
  )
}

export default function BrushLibrary({ active, choose, diffuse }) {
  const [category, show] = useState('All')
  const [hover, setHover] = useState(null)
  const current = findTip(active)
  const visible = tips.filter(
    (t) => category === 'All' || t.category === category,
  )
  const hint = hover || (visible.includes(current) ? current : visible[0])
  return (
    <>
      <DialogTitle>Brush library</DialogTitle>
      <DialogDescription>
        Choose a tip, then adjust size, hardness and opacity in Brush settings.
      </DialogDescription>
      <div
        className="choice tip-filter"
        role="group"
        aria-label="Brush category"
      >
        {['All', 'Basic', 'Surface', 'Dynamic', 'Particles'].map((item) => (
          <button
            key={item}
            aria-pressed={category === item}
            onClick={() => {
              show(item)
              setHover(null)
            }}
          >
            {item}
          </button>
        ))}
      </div>
      <div className="tip-list" onMouseLeave={() => setHover(null)}>
        {visible.map((t) => (
          <button
            key={t.name}
            aria-pressed={current === t}
            className="tip-card"
            onClick={() => choose(t)}
            onMouseEnter={() => setHover(t)}
            onFocus={() => setHover(t)}
            onBlur={() => setHover(null)}
          >
            <Preview tip={t} />
            <span>
              {t.name}
              {t === current && <Check size={14} aria-hidden="true" />}
            </span>
          </button>
        ))}
      </div>
      <div className="tip-description">
        <strong>{hint.name}</strong> {hint.description}
      </div>
      <button className="diffuse-link" onClick={diffuse}>
        <PaintRoller size={16} /> SimpleDiffuse{' '}
        <span>Fill a model, mesh or face</span>
      </button>
    </>
  )
}
