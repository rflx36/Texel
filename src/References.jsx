import React, { useEffect, useRef, useState } from 'react'
import {
  Move,
  Pipette,
  Plus,
  Trash2,
  RotateCcw,
  Minus,
  ImagePlus,
} from 'lucide-react'
import { clamp, hex } from './paint'

const positions = ['Left', 'Right', 'Bottom']
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = reject
    reader.onload = () => {
      const img = new Image()
      img.onerror = reject
      img.onload = () =>
        resolve({
          src: reader.result,
          ratio: img.naturalWidth / img.naturalHeight,
        })
      img.src = reader.result
    }
    reader.readAsDataURL(file)
  })
}

export default function References({
  area,
  size,
  fitWidth,
  fitHeight,
  paint,
  view,
}) {
  const { references, setReferences, sampleReference, flash, blocked } = paint
  const [selected, select] = useState(-1),
    [mode, setMode] = useState(''),
    [sample, setSample] = useState(null)
  const board = useRef(),
    fileInput = useRef(),
    destination = useRef(),
    drag = useRef(),
    pixel = useRef()
  const [width, height] = area
  const centerY = (height - size - 12) / 2
  const cx = width / 2 + view.x,
    cy = centerY + view.y
  function choose(i) {
    select(i)
    setMode('')
    setSample(null)
    drag.current = null
  }
  function patch(i, values) {
    setReferences((prev) =>
      prev.map((item, j) =>
        j !== i ? item : values ? { ...item, ...values } : null,
      ),
    )
  }
  function browse(i) {
    destination.current = i
    fileInput.current.click()
  }
  async function add(files, i) {
    const images = Array.from(files).filter((f) => f.type.startsWith('image/'))
    if (!images.length) return
    const slots = positions
      .map((_, j) => j)
      .filter((j) => !references[j] && j !== i)
    if (i >= 0) slots.unshift(i)
    if (!slots.length) return flash('Select a reference to replace it')
    try {
      const loaded = await Promise.all(
        images.slice(0, slots.length).map(loadImage),
      )
      setReferences((prev) =>
        prev.map((item, j) => loaded[slots.indexOf(j)] || item),
      )
      choose(-1)
      if (images.length > slots.length)
        flash('Only three reference slots are available')
    } catch {
      flash('Unable to open this reference image')
    }
  }
  useEffect(() => {
    function paste(e) {
      if (blocked || e.target.closest?.('input,textarea,[contenteditable]'))
        return
      const files = Array.from(e.clipboardData?.files || []).filter((f) =>
        f.type.startsWith('image/'),
      )
      if (!files.length) return
      e.preventDefault()
      add(files, selected)
    }
    function outside(e) {
      if (e.button === 0 && !board.current?.contains(e.target)) choose(-1)
    }
    function escape(e) {
      if (e.key === 'Escape' && selected >= 0) {
        e.stopPropagation()
        choose(-1)
      }
    }
    window.addEventListener('paste', paste)
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', escape, true)
    return () => {
      window.removeEventListener('paste', paste)
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('keydown', escape, true)
    }
  })
  function pick(img, e, commit) {
    if (!img.naturalWidth) return
    const rect = img.getBoundingClientRect()
    const x = clamp(
      Math.floor(((e.clientX - rect.left) * img.naturalWidth) / rect.width),
      0,
      img.naturalWidth - 1,
    )
    const y = clamp(
      Math.floor(((e.clientY - rect.top) * img.naturalHeight) / rect.height),
      0,
      img.naturalHeight - 1,
    )
    if (!pixel.current) {
      const c = document.createElement('canvas')
      c.width = c.height = 1
      pixel.current = c.getContext('2d', { willReadFrequently: true })
    }
    const ctx = pixel.current
    ctx.clearRect(0, 0, 1, 1)
    ctx.drawImage(img, x, y, 1, 1, 0, 0, 1, 1)
    const rgba = ctx.getImageData(0, 0, 1, 1).data
    if (!rgba[3]) return setSample(null)
    const value = hex(rgba)
    setSample(value)
    if (commit) sampleReference(value)
  }
  return (
    <div
      className="ref-board"
      ref={board}
      role="group"
      aria-label="Reference images"
    >
      <input
        hidden
        type="file"
        accept="image/*"
        ref={fileInput}
        onChange={(e) => {
          add(e.target.files, destination.current)
          e.target.value = ''
        }}
      />
      {positions.map((name, i) => {
        const item = references[i],
          active = selected === i,
          moving = active && mode === 'move',
          picking = active && mode === 'pick'
        const ratio = item?.ratio ?? 1
        const limit = Math.max(
          1,
          Math.min(
            (width - 12) / (size * Math.min(1, ratio)),
            (height - 108) / (size / Math.max(1, ratio)),
          ),
        )
        const scale = Math.min(item?.scale ?? 1, limit)
        const baseW = size * scale * Math.min(1, ratio),
          baseH = (size * scale) / Math.max(1, ratio)
        const w = baseW * view.z,
          h = baseH * view.z
        const dx = (fitWidth + size) / 2 + 10
        const ax = width / 2 + [-dx, dx, 0][i],
          ay = centerY + (i === 2 ? (fitHeight + size) / 2 + 10 : 0)
        // Clamp the initial placement only. Panning can take a reference
        // offscreen just like the texture. Older sessions stored viewport x/y.
        const homeX = clamp(
          item?.x != null ? item.x * width : ax,
          Math.min(baseW / 2 + 6, width / 2),
          Math.max(width / 2, width - baseW / 2 - 6),
        )
        const homeY = clamp(
          item?.y != null ? item.y * height : ay,
          Math.min(baseH / 2 + 54, height / 2),
          Math.max(height / 2, height - baseH / 2 - 52),
        )
        const x =
          cx +
          view.z * (item?.u != null ? item.u * fitWidth : homeX - width / 2)
        const y =
          cy + view.z * (item?.v != null ? item.v * fitHeight : homeY - centerY)
        const transform = {
          left: x - w / 2,
          top: y - h / 2,
          width: w,
          height: h,
        }
        const resize = (value) =>
          patch(i, {
            scale: clamp(value, 0.45, limit),
          })
        const drop = {
          onDragOver: (e) => e.preventDefault(),
          onDrop: (e) => {
            e.preventDefault()
            add(e.dataTransfer.files, i)
          },
        }
        if (!item)
          return (
            <button
              key={i}
              type="button"
              style={transform}
              {...drop}
              aria-label={'Add ' + name.toLowerCase() + ' reference'}
              title={
                name +
                ' reference · Select to paste with Ctrl+V or click + to browse'
              }
              className={'ref-empty' + (active ? ' chosen' : '')}
              onClick={(e) => {
                choose(i)
                if (!e.detail || e.target.closest('svg')) browse(i)
                else flash(name + ' reference selected · Paste with Ctrl+V')
              }}
              onFocus={() => choose(i)}
            >
              <Plus />
            </button>
          )
        return (
          <React.Fragment key={i}>
            <img
              draggable={false}
              src={item.src}
              alt={name + ' reference'}
              {...drop}
              className={
                'ref-image' +
                (active ? ' chosen' : '') +
                (moving ? ' moving' : picking ? ' picking' : '')
              }
              style={transform}
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter') choose(i)
              }}
              onWheel={(e) => {
                if (!moving) return
                e.stopPropagation()
                resize(scale * Math.exp(-e.deltaY * 0.0018))
              }}
              onPointerDown={(e) => {
                if (e.button !== 0) return
                e.preventDefault()
                if (!active) return choose(i)
                if (!moving && !picking) return
                e.currentTarget.setPointerCapture(e.pointerId)
                drag.current = {
                  id: e.pointerId,
                  x: e.clientX - x,
                  y: e.clientY - y,
                }
                if (picking) pick(e.currentTarget, e, true)
              }}
              onPointerMove={(e) => {
                const g = drag.current
                if (picking) pick(e.currentTarget, e, g?.id === e.pointerId)
                if (moving && g?.id === e.pointerId)
                  patch(i, {
                    u: (e.clientX - g.x - cx) / (view.z * fitWidth),
                    v: (e.clientY - g.y - cy) / (view.z * fitHeight),
                  })
              }}
              onPointerLeave={() => setSample(null)}
              onLostPointerCapture={() => {
                drag.current = null
              }}
              onPointerUp={() => {
                drag.current = null
              }}
            />
            {active &&
              x + w / 2 > 0 &&
              x - w / 2 < width &&
              y + h / 2 > 0 &&
              y - h / 2 < height && (
                <div
                  className="ref-actions"
                  role="toolbar"
                  aria-label={name + ' reference tools'}
                  style={{
                    left: clamp(
                      x,
                      Math.min(108, width / 2),
                      Math.max(width - 108, width / 2),
                    ),
                    top:
                      y - h / 2 > 93
                        ? y - h / 2 - 40
                        : Math.min(height - 93, y + h / 2 + 6),
                  }}
                >
                  {picking && sample && (
                    <output>
                      <i style={{ background: sample }} />
                      {sample.toUpperCase()}
                    </output>
                  )}
                  <button
                    title="Move · Drag image or scroll to scale"
                    aria-label="Move reference"
                    aria-pressed={moving}
                    onClick={() => setMode(moving ? '' : 'move')}
                  >
                    <Move />
                  </button>
                  <button
                    title="Pick color · Click or drag"
                    aria-label="Pick reference color"
                    aria-pressed={picking}
                    onClick={() => setMode(picking ? '' : 'pick')}
                  >
                    <Pipette />
                  </button>
                  {moving && (
                    <>
                      <button
                        title="Scale down"
                        aria-label="Scale down"
                        onClick={() => resize(scale / 1.2)}
                      >
                        <Minus />
                      </button>
                      <button
                        title="Scale up"
                        aria-label="Scale up"
                        onClick={() => resize(scale * 1.2)}
                      >
                        <Plus />
                      </button>
                      <button
                        title="Reset position and scale"
                        aria-label="Reset reference"
                        onClick={() =>
                          patch(i, {
                            scale: 1,
                            x: null,
                            y: null,
                            u: null,
                            v: null,
                          })
                        }
                      >
                        <RotateCcw />
                      </button>
                    </>
                  )}
                  <button
                    title="Replace reference"
                    aria-label="Replace reference"
                    onClick={() => browse(i)}
                  >
                    <ImagePlus />
                  </button>
                  <button
                    title="Remove reference"
                    aria-label="Remove reference"
                    onClick={() => {
                      patch(i, null)
                      choose(-1)
                    }}
                  >
                    <Trash2 />
                  </button>
                </div>
              )}
          </React.Fragment>
        )
      })}
    </div>
  )
}
