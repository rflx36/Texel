import React, { useEffect, useState, useRef } from 'react'
import {
  Brush,
  Eraser,
  SquareDashed,
  PaintBucket,
  Blend,
  Pipette,
  Hand,
  Redo2,
  Undo2,
  Download,
  Box,
  Image,
  Columns2,
  ArrowLeft,
  FilePlus2,
  Layers,
  ChevronRight,
  MousePointer2,
  FolderOpen,
  Check,
  LoaderCircle,
  ChevronDown,
} from 'lucide-react'
import { View3D, TextureView, Icon } from './views'
import { Button } from './components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  Tip,
} from './components/ui/dialog'
import Inspector from './Inspector'
import { Stroke, swap, stats, names, rectangle, hex, gray, rgb } from './paint'
import { exportMaps } from './project'
const tools = [
  ['Brush', Brush, 'B'],
  ['Eraser', Eraser, 'E'],
  ['Marquee', SquareDashed, 'M'],
  ['Fill', PaintBucket, 'G'],
  ['Gradient', Blend, 'Shift G'],
  ['Eyedropper', Pipette, 'I'],
  ['Hand', Hand, 'H'],
]
const initial = [
  ['#b6f767', '#434a36'],
  ['#8080ff', '#d280e1'],
  ['#333333', '#dddddd'],
  ['#ffffff', '#000000'],
]
const preset = {
  opacity: 100,
  hardness: 100,
  size: 4,
  shape: 'Square',
  gradient: 'Linear',
  erase: 'Restore',
  contiguous: true,
  tolerance: 0,
}
export default function Editor({ logo, keys, project, close, help }) {
  const [index, setIndex] = useState(0),
    [tool, pickTool] = useState('Brush'),
    [view, setView] = useState('Split')
  const [configs, configure] = useState({ Eraser: { size: 8 } }),
    [colors, choose] = useState(initial),
    [recent, remember] = useState([[], [], [], []])
  const [selection, select] = useState(null),
    [endpoints, showLine] = useState(null),
    [version, redraw] = useState(0)
  const [dialog, show] = useState(''),
    [space, hold] = useState(false),
    [message, notify] = useState(''),
    [busy, wait] = useState(false)
  const hist = useRef({ undo: [], redo: [] }),
    gesture = useRef(null),
    pos = useRef(),
    dirty = useRef(false),
    timer = useRef(),
    previous = useRef('Brush')
  const linked = useRef(),
    marker = useRef()
  const map = project.maps[index],
    cfg = {
      ...preset,
      ...configs[tool],
      gradientBrush: tool === 'Brush' && !!configs.gradientMaps?.[index],
      color: colors[index][0],
      end: colors[index][1],
      tool,
      selection,
    }
  const active = space ? 'Hand' : tool
  function update(data) {
    if ('gradientBrush' in data)
      configure((s) => ({
        ...s,
        gradientMaps: { ...s.gradientMaps, [index]: data.gradientBrush },
      }))
    else configure((s) => ({ ...s, [tool]: { ...s[tool], ...data } }))
  }
  function setColor(c, end = false) {
    choose((s) =>
      s.map((a, i) => (i === index ? (end ? [a[0], c] : [c, a[1]]) : a)),
    )
  }
  function swapColors() {
    choose((s) => s.map((a, i) => (i === index ? [a[1], a[0]] : a)))
  }
  function record(c) {
    remember((s) =>
      s.map((a, i) =>
        i === index ? [c, ...a.filter((v) => v !== c)].slice(0, 8) : a,
      ),
    )
  }
  function changeTool(t) {
    if (gesture.current) return
    if (t === 'Eyedropper' && tool !== 'Eyedropper') previous.current = tool
    pickTool(t)
  }
  function channel(i) {
    if (gesture.current) return
    setIndex(i)
    select(null)
  }
  function flash(s) {
    clearTimeout(timer.current)
    notify(s)
    timer.current = setTimeout(() => notify(''), 2700)
  }
  function repaint(m, part) {
    m.update(part)
    redraw((n) => n + 1)
  }
  function commit(action) {
    const p = action.patch()
    if (!p) return
    const { undo, redo } = hist.current
    redo.length = 0
    undo.push(p)
    let bytes = undo.reduce((n, item) => n + item.data.byteLength, 0)
    while (undo.length > 1 && (undo.length > 60 || bytes > 100663296))
      bytes -= undo.shift().data.byteLength
    dirty.current = true
    map.stats = stats(map.data)
    repaint(map, action)
    if (action.cfg.tool !== 'Eraser') {
      record(cfg.color)
      if (action.cfg.tool === 'Gradient' || cfg.gradientBrush) record(cfg.end)
    }
  }
  function history(redo = false) {
    if (gesture.current) return
    const p = hist.current[redo ? 'redo' : 'undo'].pop()
    if (!p) return
    swap(p)
    hist.current[redo ? 'undo' : 'redo'].push(p)
    if (index !== p.map.index) channel(p.map.index)
    p.map.stats = stats(p.map.data)
    dirty.current = true
    repaint(p.map)
  }
  function finish(abort = false) {
    const g = gesture.current
    if (!g) return
    gesture.current = null
    showLine(null)
    if (abort) {
      if (g.stroke) {
        map.data.set(g.stroke.before)
        repaint(map)
      } else select(cfg.selection)
      return
    }
    if (g.tool === 'Gradient') g.stroke.gradient(g.start, g.last)
    if (g.stroke) commit(g.stroke)
  }
  function events(pick, is3D) {
    function hide() {
      if (pos.current) pos.current.textContent = ''
      if (linked.current) linked.current.style.display = 'none'
      if (marker.current) marker.current.style.display = 'none'
    }
    function down(e) {
      if (e.button !== 0 || active === 'Hand' || gesture.current) return
      const p = pick(e.clientX, e.clientY)
      if (!p) return
      e.preventDefault()
      if (e.altKey || tool === 'Eyedropper') {
        const offset = (p.x + p.y * map.w) * 4,
          c =
            index > 1
              ? gray(map.data[offset])
              : hex(map.data.subarray(offset, offset + 3))
        setColor(c)
        record(c)
        if (tool === 'Eyedropper') changeTool(previous.current)
        return
      }
      e.target.setPointerCapture(e.pointerId)
      const stroke = tool === 'Marquee' ? null : new Stroke(map, cfg)
      gesture.current = {
        tool,
        stroke,
        start: p,
        last: p,
        px: e.clientX,
        py: e.clientY,
        id: e.pointerId,
      }
      if (tool === 'Gradient')
        showLine([e.clientX, e.clientY, e.clientX, e.clientY])
      else if (tool === 'Marquee') select(rectangle(p, p))
      else if (tool === 'Fill') {
        stroke.fill(p)
        finish()
      } else {
        stroke.dab(p)
        repaint(map, stroke)
      }
    }
    function move(e) {
      let p = pick(e.clientX, e.clientY),
        g = gesture.current
      if (pos.current)
        pos.current.textContent = p ? 'X ' + p.x + '   Y ' + p.y : ''
      if (is3D && p && active !== 'Hand') {
        if (linked.current) {
          const size = ['Brush', 'Eraser'].includes(active) ? cfg.size : 1
          Object.assign(linked.current.style, {
            display: 'block',
            left: (100 * (p.x - Math.floor(size / 2))) / map.w + '%',
            top: (100 * (p.y - Math.floor(size / 2))) / map.h + '%',
            width: (100 * size) / map.w + '%',
            height: (100 * size) / map.h + '%',
            borderRadius: cfg.shape === 'Round' ? '50%' : '0',
          })
        }
        if (marker.current)
          Object.assign(marker.current.style, {
            display: 'block',
            left: e.clientX + 'px',
            top: e.clientY + 'px',
          })
      } else if (is3D) hide()
      if (!g || g.id !== e.pointerId) return
      if (g.tool === 'Marquee') {
        if (p) select(rectangle(g.start, p))
        return
      }
      if (g.tool === 'Gradient') {
        if (p) {
          g.last = p
          showLine([g.px, g.py, e.clientX, e.clientY])
        }
        return
      }
      const n = is3D
        ? Math.min(
            80,
            Math.ceil(Math.hypot(g.px - e.clientX, g.py - e.clientY) / 2) || 1,
          )
        : 1
      for (let i = 1; i <= n; i++) {
        const q =
          i === n
            ? p
            : pick(
                g.px + ((e.clientX - g.px) * i) / n,
                g.py + ((e.clientY - g.py) * i) / n,
              )
        const last = g.last
        if (q) {
          if (
            last &&
            (!is3D ||
              (q.id === last.id &&
                Math.hypot(q.x - last.x, q.y - last.y) <
                  Math.max(4, map.w / 160)))
          )
            g.stroke.line(last, q)
          else g.stroke.dab(q)
        }
        g.last = q
      }
      g.px = e.clientX
      g.py = e.clientY
      if (g.stroke.dirty) repaint(map, g.stroke)
    }
    return {
      onPointerDown: down,
      onPointerMove: move,
      onPointerLeave: hide,
      onPointerUp: (e) => {
        if (gesture.current?.id === e.pointerId) {
          move(e)
          finish()
        }
      },
      onPointerCancel: () => finish(true),
    }
  }
  async function save(which) {
    wait(true)
    try {
      await exportMaps(project, which)
      if (which === -1) dirty.current = false
      show('')
      flash(which === -1 ? 'All four maps exported' : 'PNG exported')
    } catch {
      flash('Export failed. Check download permissions.')
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    function leave(e) {
      if (dirty.current) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    addEventListener('beforeunload', leave)
    return () => {
      removeEventListener('beforeunload', leave)
      clearTimeout(timer.current)
    }
  }, [])
  useEffect(() => {
    function press(e) {
      if (
        dialog ||
        help ||
        e.target.matches(
          'input:not([type]),input[type="text"],textarea,[contenteditable]',
        )
      )
        return
      const key = e.key.toLowerCase(),
        ctrl = e.metaKey || e.ctrlKey
      if (key === 'escape') {
        if (gesture.current) finish(true)
        else select(null)
        return
      }
      if (gesture.current || busy) return
      if (ctrl) {
        if (key === 'z' || key === 'y') history(e.shiftKey || key === 'y')
        else if (key === 'd') select(null)
        else if (key === 'a') select({ x: 0, y: 0, w: map.w, h: map.h })
        else if (key === 's') save(-1)
        else return
      } else if (key === ' ') {
        hold(true)
      } else if (key === 'x') swapColors()
      else if ('1234'.includes(key) && key.length === 1) channel(+key - 1)
      else if (key === '[' || key === ']')
        update({
          size: Math.min(256, Math.max(1, cfg.size + (key === '[' ? -1 : 1))),
        })
      else {
        const t = tools.find((v) => v[2].toLowerCase() === key)
        if (!t) return
        changeTool(key === 'g' && e.shiftKey ? 'Gradient' : t[0])
      }
      e.preventDefault()
    }
    function release(e) {
      if (e.key === ' ') hold(false)
    }
    function blur() {
      hold(false)
      finish()
    }
    window.addEventListener('keydown', press)
    window.addEventListener('keyup', release)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', press)
      window.removeEventListener('keyup', release)
      window.removeEventListener('blur', blur)
    }
  })
  const paint = { map, cfg, selection, events, linked }
  return (
    <div className="editor">
      <header className="bar editbar">
        {logo}
        <div className="sep" />
        <Button
          variant="ghost"
          size="sm"
          onClick={() => show('new')}
          aria-label="New project"
        >
          <FolderOpen />
          <span className="filename">{project.name}.fbx</span>
        </Button>
        <div className="sep" />
        <div className="flex">
          <Icon
            label="Undo (Ctrl Z)"
            disabled={!hist.current.undo.length}
            icon={Undo2}
            onClick={() => history()}
          />
          <Icon
            label="Redo (Ctrl Shift Z)"
            disabled={!hist.current.redo.length}
            icon={Redo2}
            onClick={() => history(true)}
          />
        </div>
        <div className="grow" />
        <div className="mode">
          {[
            ['3D', Box],
            ['Split', Columns2],
            ['2D', Image],
          ].map(([t, I]) => (
            <button
              aria-pressed={view === t}
              key={t}
              onClick={() => setView(t)}
            >
              <I />
              {t}
            </button>
          ))}
        </div>
        <div className="grow" />
        {keys}
        <Button onClick={() => show('export')} disabled={busy}>
          <Download />
          Export<span className="hidden lg:inline">maps</span>
        </Button>
      </header>
      <div className="workspace">
        <nav className="rail">
          {tools.map(([name, I, key]) => (
            <Tip key={name} label={name + ' · ' + key}>
              <Button
                variant={active === name ? 'active' : 'ghost'}
                aria-label={name}
                aria-pressed={active === name}
                size="icon"
                onClick={() => changeTool(name)}
              >
                <I />
              </Button>
            </Tip>
          ))}
          <button
            className="chips"
            title="Swap colors (X)"
            aria-label="Swap colors"
            onClick={swapColors}
          >
            <i style={{ background: cfg.end }} />
            <i style={{ background: cfg.color }} />
          </button>
        </nav>
        <main className="work">
          <div className="maps">
            {names.map((n, i) => (
              <button
                key={n}
                aria-pressed={i === index}
                onClick={() => channel(i)}
              >
                <i className={'orb orb' + i} />
                {n}
              </button>
            ))}
          </div>
          <div className={'views mode' + view}>
            {view !== '2D' && (
              <View3D
                project={project}
                paint={paint}
                tool={active}
                change={version}
              />
            )}
            {view !== '3D' && (
              <TextureView
                project={project}
                paint={paint}
                tool={active}
                change={version}
              />
            )}
          </div>
        </main>
        <Inspector
          tool={tool}
          map={map}
          cfg={cfg}
          update={update}
          colors={colors[index]}
          recent={recent[index]}
          setColor={setColor}
          swapColors={swapColors}
          selection={selection}
          clear={() => select(null)}
        />
      </div>
      <i ref={marker} className="modelmarker" />
      <footer className="status">
        <span className="flex items-center gap-2">
          <b />
          {names[index]}
        </span>
        <span>
          {map.w} × {map.h} px
        </span>
        <span>{map.stats.unique.toLocaleString()} colors</span>
        <span ref={pos} className="whitespace-pre font-mono" />
        <span className="grow" />
        <span className="hidden md:inline">
          {project.triangles.toLocaleString()} triangles
        </span>
        <span>{dirty.current ? 'Unexported edits' : 'Local session'}</span>
      </footer>
      {endpoints && (
        <svg className="guideline">
          <line
            x1={endpoints[0]}
            y1={endpoints[1]}
            x2={endpoints[2]}
            y2={endpoints[3]}
            stroke="white"
            strokeDasharray="5 3"
            strokeWidth={2}
          />
          {[0, 2].map((k) => (
            <circle
              key={k}
              cx={endpoints[k]}
              cy={endpoints[k + 1]}
              r="6"
              fill={k ? cfg.end : cfg.color}
              stroke="white"
            />
          ))}
        </svg>
      )}
      {message && (
        <div role="status" className="toast">
          {message}
        </div>
      )}
      <Dialog open={!!dialog} onOpenChange={(v) => !v && show('')}>
        <DialogContent>
          {dialog === 'new' ? (
            <>
              <DialogTitle>Open another model?</DialogTitle>
              <DialogDescription>
                {dirty.current
                  ? 'You have unexported edits. Export your maps first to keep them.'
                  : 'This will close the current editing session.'}
              </DialogDescription>
              <div className="flex gap-2 justify-end mt-6">
                <Button variant="ghost" onClick={() => show('')}>
                  Cancel
                </Button>
                {dirty.current && (
                  <Button variant="outline" onClick={() => save(-1)}>
                    Export first
                  </Button>
                )}
                <Button onClick={close}>
                  {dirty.current ? 'Discard and open' : 'New project'}
                </Button>
              </div>
            </>
          ) : (
            <>
              <DialogTitle>Export texture maps</DialogTitle>
              <DialogDescription>
                Save PNGs at their original resolutions.
              </DialogDescription>
              {project.maps.map((m, i) => (
                <button
                  className="exportrow"
                  disabled={busy}
                  key={i}
                  onClick={() => save(i)}
                >
                  <i className={'orb orb' + i} />
                  {names[i]}
                  <span className="grow" />
                  <span className="muted">
                    {m.w} × {m.h}
                  </span>
                  <Download />
                </button>
              ))}
              <Button
                className="mt-5 w-full"
                disabled={busy}
                onClick={() => save(-1)}
              >
                {busy ? (
                  <LoaderCircle className="animate-spin" />
                ) : (
                  <Download />
                )}
                Export all maps (.zip)
              </Button>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
