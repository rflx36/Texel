import React, { useEffect, useState, useRef } from 'react'
import {
  Brush,
  WandSparkles,
  Grid2X2,
  Save,
  Eraser,
  SquareDashed,
  PaintBucket,
  PaintRoller,
  Blend,
  Pipette,
  Hand,
  Redo2,
  Undo2,
  Download,
  Box,
  Image,
  Columns2,
  FilePlus2,
  Layers,
  ChevronRight,
  FolderOpen,
  LoaderCircle,
  Trash2,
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
import { capture, swapSnapshot, swapPaint } from './session'
import { useAutosave } from './useAutosave'
import Hierarchy from './Hierarchy'
import Inspector from './Inspector'
import BrushLibrary from './BrushLibrary'
import BrushDial from './BrushDial'
import { brushVariation, findTip } from './brushes'
import { createBrushPreview } from './brushPreview'
import { prepareDiffuse, prepareUpgrade } from './diffuse'
import { materialDefaults, shadeLayer } from './bake'
import { startStroke, strokeEntry, updateStroke } from './materialBrush'
import { names, rectangle, hex, gray } from './paint'
import { editLayer, neutralColor, resetMap, refreshPadding } from './layers'
import { faceAt, focusRegion } from './focus'
import { LayersPanel, UVPanel, PatchSize, FocusPanel } from './Panels'
import {
  allocate,
  faceSize,
  syncUV,
  assign,
  contains,
  box,
  bounds,
  applyLayout,
} from './atlas'
import { planAtlas, atlasPages } from './packing'
import { wand, soften } from './selection'
import { clamp, rgb, normalize } from './paint'
import { exportList } from './output.js'
import { exportMaps, exportMesh, saveProject } from './project'
const tools = [
  ['Brush', Brush, 'B'],
  ['Eraser', Eraser, 'E'],
  ['Marquee', SquareDashed, 'M'],
  ['Magic wand', WandSparkles, 'W'],
  ['Fill', PaintBucket, 'G'],
  ['SimpleDiffuse', PaintRoller, 'D'],
  ['Gradient', Blend, 'Shift G'],
  ['Eyedropper', Pipette, 'I'],
  ['Hand', Hand, 'H'],
]
const initial = [
  ['#ffb3c5', '#50303b'],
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
  rotation: 0,
  randomize: false,
  rotationOffset: 0,
  shadeOffset: 0,
  shadeIntensity: 100,
  erase: 'Restore',
  contiguous: true,
  tolerance: 0,
}
function BakeProgress({ task }) {
  const [progress, setProgress] = useState(0)
  useEffect(() => {
    let frame
    function advance() {
      const start = performance.now()
      try {
        let step
        do {
          step = task.job.next()
          if (step.done) return task.complete(step.value)
        } while (performance.now() - start < 16)
        setProgress(Math.floor(100 * step.value))
        frame = requestAnimationFrame(advance)
      } catch (error) {
        task.fail(error)
      }
    }
    frame = requestAnimationFrame(advance)
    return () => cancelAnimationFrame(frame)
  }, [task])
  return (
    <>
      <DialogTitle>Baking SimpleDiffuse</DialogTitle>
      <DialogDescription>Calculating form shadows and ambient occlusion.</DialogDescription>
      <div className="my-4 flex items-center gap-3">
        <progress className="grow accent-primary" value={progress} max={100} aria-label="Bake progress" />
        <span className="tabular-nums">{progress}%</span>
      </div>
      <div className="flex justify-end">
        <Button variant="outline" onClick={task.cancel}>Cancel</Button>
      </div>
    </>
  )
}
export default function Editor({ logo, keys, project, close, help }) {
  const ui = project.restored?.ui ?? {}
  const [references, setReferences] = useState(ui.references ?? [null, null, null])
  const [index, setIndex] = useState(ui.index ?? 0),
    [tool, pickTool] = useState(ui.tool ?? 'Brush'),
    [view, setView] = useState(ui.view ?? 'Split')
  const [configs, configure] = useState(
      ui.configs ?? {
        'Magic wand': { tolerance: 20, feather: 0 },
        Brush: { size: project.creator ? 1 : 4 },
        Eraser: { size: project.creator ? 1 : 8 },
      },
    ),
    [colors, choose] = useState(
      ui.colors ??
        (project.creator
          ? [['#ffffff', '#000000'], ...initial.slice(1)]
          : initial),
    ),
    [recent, remember] = useState(ui.recent ?? [[], [], [], []])
  const [selection, select] = useState(ui.selection ?? null),
    [endpoints, showLine] = useState(null),
    [version, redraw] = useState(0)
  const [dialog, show] = useState(''),
    [space, hold] = useState(false),
    [message, notify] = useState(''),
    [busy, wait] = useState(false)
  const hist = useRef(project.restored?.history ?? { undo: [], redo: [] }),
    gesture = useRef(null),
    pos = useRef(),
    dirty = useRef(ui.dirty ?? false),
    timer = useRef(),
    previous = useRef(ui.previous ?? 'Brush')
  const linked = useRef(),
    marker = useRef()
  const [draftFill, setDraftFill] = useState(false)
  const map = project.maps[index],
    editingFill = tool === 'SimpleDiffuse' && !draftFill && map.current.diffuse,
    removing = dialog.remove,
    layout = dialog.layout,
    cfg = {
      ...preset,
      ...configs[tool],
      ...(editingFill && { scope: editingFill.scope, opacity: map.current.opacity }),
      gradientBrush: tool === 'Brush' && !!configs.gradientMaps?.[index],
      color: editingFill?.baseColor || colors[index][0],
      end: colors[index][1],
      tool,
      selection,
    }
  const material = editingFill || {
    ...materialDefaults, ...configs.SimpleDiffuse?.material, baseColor: cfg.color,
  }
  const [alt, setAlt] = useState(false),
    [sample, setSample] = useState(null)
  const temporary = alt && tool !== 'Magic wand' && tool !== 'Hand'
  const active = space
    ? 'Hand'
    : view === 'UV'
      ? 'UV'
      : temporary
        ? 'Eyedropper'
        : tool
  const sidebar = useRef(),
    layerBar = useRef(),
    hover = useRef()
  const [panel, setPanel] = useState(ui.panel ?? 'Layers')
  function scrollLayers() {
    setPanel('Layers')
    requestAnimationFrame(() =>
      layerBar.current
        ?.querySelector('.layers')
        ?.scrollIntoView({ block: 'start' }),
    )
  }
  function scrollTools() {
    if (sidebar.current) sidebar.current.scrollTop = 0
  }

  function update(data) {
    if (data.feather != null && selection?.hard)
      select(soften(selection.hard, map.w, map.h, data.feather))
    if ('gradientBrush' in data)
      configure((s) => ({
        ...s,
        gradientMaps: { ...s.gradientMaps, [index]: data.gradientBrush },
      }))
    else configure((s) => ({ ...s, [tool]: { ...s[tool], ...data } }))
  }
  function updateMaterialBrush(changes) {
    if (changes.enabled && index !== 0) channel(0)
    configure(s => ({ ...s, materialBrush: { ...s.materialBrush, ...changes } }))
  }
  function setMaterialColor(i, color) {
    choose(s => s.map((pair, j) => j === i ? [color, pair[1]] : pair))
  }
  function setColor(c, end = false) {
    if (editingFill && !end) return changeMaterial({ baseColor: c })
    choose((s) =>
      s.map((a, i) => (i === index ? (end ? [a[0], c] : [c, a[1]]) : a)),
    )
  }
  function swapColors() {
    if (editingFill) {
      changeMaterial({ baseColor: cfg.end })
      setColor(cfg.color, true)
      return
    }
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
    if (t === 'SimpleDiffuse') {
      if (index !== 0) channel(0)
      setDraftFill(!!(region || selection))
      setPicking(false)
      setFold((s) => ({ ...s, tools: true }))
    }
    if (t === 'Eyedropper' && tool !== 'Eyedropper') previous.current = tool
    if (uv) switchView('Split')
    scrollTools()
    pickTool(t)
  }
  function channel(i) {
    if (gesture.current) return
    if (i !== 0 && tool === 'SimpleDiffuse') pickTool('Brush')
    hover.current = null
    setIndex(i)
    select(null)
  }
  function flash(s) {
    clearTimeout(timer.current)
    notify(s)
    timer.current = setTimeout(() => notify(''), 2700)
  }
  const [face, focus] = useState(project.faces[ui.face] ?? null),
    [setting, setSetting] = useState(ui.setting ?? false),
    [auto, autoSet] = useState(ui.auto ?? false),
    [fold, setFold] = useState(ui.fold ?? { tools: true, palette: false }),
    [patch, setPatch] = useState({
      mode: 'Auto',
      density: 10,
      studs: 4,
      units: project.format === 'glb' ? 'fbx' : 'studs',
      w: 4,
      h: 4,
      tint: '#fb91ae',
      transparency: 55,
      multiAtlas: !!project.fullAtlas,
      ...ui.patch,
      padding: clamp(ui.patch?.padding ?? project.padding ?? 1, 0, 16),
    })
  const resolutions = project.maps.map(m => m.w + 'x' + m.h).join('/')
  React.useLayoutEffect(() => {
    if (refreshPadding(project, patch.padding)) redraw(n => n + 1)
  }, [project, project.uvRevision, resolutions, patch.padding])
  const uv = view === 'UV'
  const [target, lockTarget] = useState(project.faces[ui.focusId] ?? null),
    [picking, setPicking] = useState(false),
    [scope, setScope] = useState(ui.scope ?? 'Face'),
    [visibility, setVisibility] = useState(ui.visibility ?? 50)
  const region = React.useMemo(
    () => focusRegion(project, map, target, scope),
    [project, map, map.w, map.h, target, scope, project.uvRevision],
  )
  // Focus may be released or changed with the 3D view unmounted.
  React.useLayoutEffect(() => {
    if (project.nav && project.nav.framed !== region?.key) delete project.nav.framed
  }, [project, region?.key])
  cfg.focusMask = region?.mask
  const stamp = React.useMemo(createBrushPreview, [])
  const [stampSeed, setStampSeed] = useState(() => Math.floor(Math.random() * 2147483647))
  const stampPoint = useRef(null)
  const dial = useRef(null)
  const brushActive = active === 'Brush' && !picking && !dialog && !help && !busy
  const textured = brushActive && (!!findTip(cfg.tip).spacing || cfg.randomize)
  function clearStamp() {
    stampPoint.current = null
    stamp.clear()
  }
  function previewStamp(p, is3D) {
    if (!textured || !p || (is3D && !p.face?.points) ||
        (region && (!region.mask[p.y * map.w + p.x] || (is3D && !region.selected.has(p.face)))))
      return clearStamp()
    stampPoint.current = { p, is3D }
    const clip = is3D && project.creator && !region ? box(p.face.points) : null
    stamp.show(map, { ...cfg, clip, seed: stampSeed }, p)
  }
  React.useLayoutEffect(() => {
    if (stampPoint.current) previewStamp(stampPoint.current.p, stampPoint.current.is3D)
    return stamp.clear
  }, [stamp, stampSeed, textured, cfg.size, cfg.tip, cfg.opacity, cfg.shape, cfg.hardness,
      cfg.color, cfg.end, cfg.gradientBrush, region, selection, cfg.rotation,
      cfg.randomize, cfg.rotationOffset, cfg.shadeOffset, cfg.shadeIntensity])
  React.useLayoutEffect(() => clearStamp, [stamp, map, version, view])
  function toggleFocus() {
    if (gesture.current) return
    if (tool === 'SimpleDiffuse') setDraftFill(true)
    if (target || picking) {
      lockTarget(null)
      setPicking(false)
      return
    }
    const f = hover.current ? faceAt(project, map, hover.current, face) : face
    if (f) {
      focus(f)
      lockTarget(f)
    } else setPicking(true)
    setSetting(false)
    if (layerBar.current) layerBar.current.scrollTop = 0
  }
  function retarget() {
    lockTarget(null)
    setPicking(true)
  }
  const patchProps = { patch, setPatch, face, project }
  const status = useAutosave(
    project,
    hist,
    gesture,
    {
      references,
      index,
      tool,
      view,
      configs,
      colors,
      recent,
      selection,
      auto,
      patch,
      fold,
      setting,
      face: face?.id,
      panel,
      focusId: target?.id,
      scope,
      visibility,
      previous: previous.current,
      dirty: dirty.current,
    },
    version,
    finish,
  )
  useEffect(() => {
    if (!project.restored && project.textureSets > 1)
      flash(project.textureSets + ' GLB texture sets combined into one atlas')
    project.restored = null
    return () => clearTimeout(timer.current)
  }, [project])
  function chooseFace(f) {
    if (target && f) lockTarget(f)
    focus(f)
    setSetting(false)
    select(null)
  }
  function switchView(t) {
    if (gesture.current) return
    if (linked.current) linked.current.style.display = 'none'
    if (marker.current) marker.current.style.display = 'none'
    if (setting) select(null)
    setSetting(false)
    hover.current = null
    setView(t)
    if (t === 'UV') {
      channel(0)
      if (tool === 'Hand') pickTool('Brush')
    }
  }
  function push(p) {
    const { undo, redo } = hist.current
    redo.length = 0
    undo.push(p)
    const weight = (i) => i.bytes ?? i.data.byteLength
    let bytes = undo.reduce((n, i) => n + weight(i), 0)
    while (undo.length > 1 && (undo.length > 60 || bytes > 100663296))
      bytes -= weight(undo.shift())
    dirty.current = true
  }
  // Layout and layer commands replace immutable stack entries. Paint commands
  // store pixel deltas against a layer id and replay in the same history.
  function edit(fn, type = 'layer', subject = map, mergeKey) {
    if (gesture.current) return
    const before = capture(project, subject, type)
    const maps = before.stacks.map((s) => project.maps[s.index])
    function apply() {
      if (before.points) {
        syncUV(project)
        select(null)
        setSetting(false)
      }
      if (type === 'reset' && subject === map) select(null)
      for (const m of maps) m.update()
      redraw((n) => n + 1)
    }
    try {
      if (fn() === false) return false
      const bytes =
        before.stacks.reduce(
          (n, s, i) =>
            n +
            s.layers.reduce(
              (a, l) =>
                a +
                (maps[i].layers.some((x) => x.data === l.data)
                  ? 0
                  : l.data.byteLength * 2 + (l.bake?.byteLength || 0)),
              0,
            ),
          0,
        ) +
        (before.points?.length || 0) * 8
      const last = hist.current.undo.at(-1)
      const stamp = Date.now()
      if (mergeKey && last?.mergeKey === mergeKey && !hist.current.redo.length &&
          stamp - last.stamp < 700) {
        last.stamp = stamp
        dirty.current = true
      } else push({ map: subject, bytes, type, before, mergeKey, stamp })
      apply()
      return true
    } catch (e) {
      flash(e.message)
      return undefined
    }
  }
  function layerAction(action, id, changes) {
    edit(() => editLayer(map, action, id, changes))
  }
  function changeMaterial(changes) {
    if (!editingFill) {
      if ('baseColor' in changes) return setColor(changes.baseColor)
      return update({ material: { ...material, ...changes } })
    }
    const current = map.current
    if (current.locked) return flash('Unlock the layer to edit SimpleDiffuse')
    if (Object.keys(changes).every((k) => material[k] === changes[k])) return
    edit(() => {
      const next = shadeLayer(current, { ...material, ...changes })
      map.layers = map.layers.map((l) => l === current ? next : l)
    }, 'layer', map, current.id + '/' + Object.keys(changes).join(','))
  }
  function runBake(job, apply) {
    if (gesture.current) return
    const cancel = () => show('')
    show({
      job, cancel,
      complete(value) {
        cancel()
        apply(value)
      },
      fail(error) {
        cancel()
        flash(error.message)
      },
    })
  }
  function enableShading() {
    const current = map.current
    if (current.locked) return flash('Unlock the layer to enable shading')
    runBake(prepareUpgrade(project, current), (next) => {
      if (edit(() => {
        map.layers = map.layers.map((l) => l === current ? next : l)
      })) setDraftFill(false)
    })
  }
  function startFill(scope) {
    choose((s) => s.map((pair, i) => i ? pair : [cfg.color, pair[1]]))
    update({ material, scope, opacity: cfg.opacity })
    setDraftFill(true)
  }
  function chooseTip(tip) {
    show('')
    configure((s) => {
      const saved = { ...s.tips, [s.Brush?.tip || 'Basic Hard']: s.Brush }
      const defaults = {
        size: Math.min(tip.size, Math.max(3, Math.round(Math.min(map.w, map.h) / 3))),
        hardness: tip.hardness,
        opacity: 100,
        shape: 'Round',
      }
      return { ...s, tips: saved, Brush: { ...(saved[tip.name] || defaults), tip: tip.name } }
    })
    scrollTools()
  }
  function diffuse(f) {
    const scope = cfg.scope || 'Model'
    const job = prepareDiffuse(project, scope, f, patch, cfg.color, cfg.opacity, material, { region, selection })
    runBake(job, (commitFill) => {
      let count
      if (!edit(() => { count = commitFill() }, 'atlas')) return
      setDraftFill(false)
      if (f) focus(f)
      record(cfg.color)
      flash('SimpleDiffuse · ' + count + (count === 1 ? ' face' : ' faces'))
    })
  }
  function askRemove(subject) {
    if (!gesture.current) show({ remove: subject })
  }
  function previewLayout(command) {
    if (gesture.current) return
    try {
      const shrink = command === 'shrink'
      show({ layout: planAtlas(project, shrink, patch.padding, patch.multiAtlas), shrink })
    } catch (error) {
      flash(error.message)
    }
  }
  function confirmRemove() {
    show('')
    if (edit(() => resetMap(project, removing), 'reset', removing))
      flash(names[removing.index] + ' reset · ' + removing.w + ' × ' + removing.h)
  }
  function newFace(f) {
    show('')
    if (project.maps[0].layers[0].locked) {
      flash('Unlock the bottom color layer to initialize a new face')
      return
    }
    const { w: old, h: oldHeight } = project.maps[0]
    const size = faceSize(project, f, patch)
    if (
      edit(() => allocate(project, f, size.w, size.h, size.projection, patch.padding), 'atlas')
    ) {
      focus(f)
      if (old !== project.maps[0].w || oldHeight !== project.maps[0].h)
        flash(
          'Atlas expanded to ' + project.maps[0].w + ' × ' + project.maps[0].h,
        )
    }
  }
  function modify(points) {
    if (face)
      edit(() => {
        face.points = points
      }, 'uv')
  }
  function reference() {
    show('')
    if (!uv) switchView('UV')
    setSetting(!setting)
    select(null)
  }
  function commit(action) {
    const p = strokeEntry(action)
    if (!p) return
    push(p)
    updateStroke(action, true)
    redraw(n => n + 1)
    if (action.channels) {
      remember(s => s.map((list, i) => {
        const channel = action.channels.find(c => c.map.index === i)
        return channel ? [channel.color, ...list.filter(c => c !== channel.color)].slice(0, 8) : list
      }))
    }
    if (action.cfg.tool !== 'Eraser') {
      record(cfg.color)
      if (action.cfg.tool === 'Gradient' || cfg.gradientBrush) record(cfg.end)
    }
  }
  function uvDown(p, e, is3D) {
    if (is3D) {
      chooseFace(p.face)
      return
    }
    let f = face,
      corner = -1
    if (!setting) {
      if (f?.points && !f.slots)
        corner = f.points.findIndex(
          ([x, y]) => Math.hypot(x - p.fx, y - p.fy) * p.scale <= 8,
        )
      if (corner < 0 && !(f?.points && contains(f.points, p.fx, p.fy, f)))
        f = project.faces.find(
          (a) => a.points && contains(a.points, p.fx, p.fy, a),
        )
      chooseFace(f || null)
      if (!f) return
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    gesture.current = {
      tool: 'UV',
      start: p,
      last: p,
      id: e.pointerId,
      face: f,
      corner,
      setting,
      original: f.points,
    }
    if (setting) select(rectangle(p, p))
  }
  function uvMove(g, p) {
    if (!p) return
    g.last = p
    if (g.setting) {
      select(rectangle(g.start, p))
      return
    }
    const b = bounds(g.original),
      dx = clamp(p.x - g.start.x, -b.x, map.w - b.x - b.w),
      dy = clamp(p.y - g.start.y, -b.y, map.h - b.y - b.h)
    if (!dx && !dy && g.corner === -1) g.face.points = g.original
    else if (g.corner === -1)
      g.face.points = g.original.map(([x, y]) => [x + dx, y + dy])
    else if (Math.hypot(p.fx - g.start.fx, p.fy - g.start.fy) * p.scale > 2) {
      const pts = g.original.map((a, i) =>
        i === g.corner ? [Math.round(p.fx), Math.round(p.fy)] : a,
      )
      const { w, h } = bounds(pts)
      if (w && h) g.face.points = pts
    }
    syncUV(project)
    redraw((n) => n + 1)
  }
  function history(redo = false) {
    if (gesture.current) return
    const p = hist.current[redo ? 'redo' : 'undo'].pop()
    if (!p) return
    setDraftFill(false)
    if (p.before) {
      swapSnapshot(project, p)
      if (p.type === 'reset' && p.map === map) select(null)
      if (p.before.points) {
        select(null)
        setSetting(false)
      }
    } else {
      swapPaint(project, p)
    }
    hist.current[redo ? 'undo' : 'redo'].push(p)
    if (p.type !== 'hierarchy' && !(uv && p.type === 'reset')) {
      if (index !== p.map.index) channel(p.map.index)
      if (uv && p.map.index !== 0) setView('Split')
    }
    dirty.current = true
    redraw((n) => n + 1)
  }
  function finish(abort = false) {
    const g = gesture.current
    if (!g) return
    gesture.current = null
    showLine(null)
    if (g.tool === 'Eyedropper') {
      setSample(null)
      if (abort) setColor(g.before)
      else if (g.color) record(g.color)
      if (g.explicit) pickTool(previous.current)
      return
    }
    if (g.tool === 'UV') {
      const points = g.face.points
      g.face.points = g.original
      if (abort) {
        syncUV(project)
        redraw((n) => n + 1)
        select(null)
      } else if (g.setting) {
        edit(() => assign(g.face, rectangle(g.start, g.last)), 'uv')
        flash('UV linked to existing pixels')
      } else if (points !== g.original)
        edit(() => {
          g.face.points = points
        }, 'uv')
      return
    }
    if (abort) {
      if (g.stroke) {
        const entry = strokeEntry(g.stroke)
        if (entry) swapPaint(project, entry)
        redraw(n => n + 1)
      } else select(cfg.selection)
      return
    }
    if (g.tool === 'Gradient') g.stroke.gradient(g.start, g.last)
    if (g.stroke) commit(g.stroke)
  }
  function events(pick, is3D) {
    function hide() {
      clearStamp()
      hover.current = null
      if (pos.current) pos.current.textContent = ''
      if (linked.current) linked.current.style.display = 'none'
      if (marker.current) marker.current.style.display = 'none'
    }
    function sampleAt(g, p, e) {
      if (!p || (is3D && !p.face?.points)) {
        setSample(null)
        return
      }
      const offset = (p.x + p.y * map.w) * 4
      const c =
        index > 1
          ? gray(map.merged[offset])
          : hex(map.merged.subarray(offset, offset + 3))
      if (g.color !== c) {
        setColor(c)
        g.color = c
      }
      setSample({ x: e.clientX, y: e.clientY, now: c, before: g.before })
    }
    function down(e) {
      clearStamp()
      if (e.button !== 0 || (active === 'Hand' && !picking) || gesture.current)
        return
      const p = pick(e.clientX, e.clientY)
      if (!p) return
      e.preventDefault()
      if (picking) {
        const f = faceAt(project, map, p, face)
        if (!f) {
          flash('Choose a face or a mapped pixel')
          return
        }
        lockTarget(f)
        focus(f)
        setPicking(false)
        return
      }
      if (uv) return uvDown(p, e, is3D)
      if (active === 'SimpleDiffuse' && !e.altKey) {
        if (region && (is3D ? !region.selected.has(p.face) : !region.mask[p.y * map.w + p.x])) {
          flash('Outside focus')
          return
        }
        const f = faceAt(project, map, p, face)
        if (!f && cfg.scope && cfg.scope !== 'Model') {
          flash('Pick a face or a mapped pixel')
          return
        }
        diffuse(f)
        return
      }
      if (
        region &&
        (!region.mask[p.y * map.w + p.x] ||
          (is3D && !region.selected.has(p.face))) &&
        !(is3D && !p.face?.points)
      ) {
        flash('Outside focus · Press F to release')
        return
      }
      if (!region) {
        const f = faceAt(project, map, p, face)
        if (f) focus(f)
      }
      if (active === 'Eyedropper' || (e.altKey && tool !== 'Magic wand')) {
        hide()
        e.target.setPointerCapture(e.pointerId)
        const g = (gesture.current = {
          tool: 'Eyedropper',
          id: e.pointerId,
          before: cfg.color,
          explicit: tool === 'Eyedropper',
        })
        sampleAt(g, p, e)
        return
      }
      if (is3D && !p.face?.points) {
        hide()
        focus(p.face)
        if (auto && tool === 'Brush' && !e.altKey) newFace(p.face)
        else show('face')
        return
      }
      if (tool === 'Magic wand') {
        select(
          wand(
            map.merged,
            map.w,
            map.h,
            p,
            cfg,
            selection,
            e.altKey ? 'subtract' : e.shiftKey ? 'add' : 'replace',
          ),
        )
        return
      }
      if (tool !== 'Marquee' && (!map.current.visible || map.current.locked)) {
        flash('Show and unlock the active layer to paint')
        scrollLayers()
        return
      }
      if (is3D && project.creator && !region) cfg.clip = box(p.face.points)
      if (textured) {
        cfg.seed = stampSeed
        setStampSeed(Math.floor(Math.random() * 2147483647))
      }
      let stroke
      try {
        if (tool !== 'Marquee')
          stroke = startStroke(project, map, cfg, configs.materialBrush, colors)
      } catch (error) {
        flash(error.message)
        return
      }
      e.target.setPointerCapture(e.pointerId)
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
        updateStroke(stroke)
        redraw(n => n + 1)
      }
    }
    function move(e) {
      let p = pick(e.clientX, e.clientY),
        g = gesture.current
      if (g?.tool === 'Eyedropper' && g.id === e.pointerId) {
        sampleAt(g, p, e)
        return
      }
      if (active === 'Eyedropper' && !g) {
        hide()
        return
      }
      if (pos.current)
        pos.current.textContent = p ? 'X ' + p.x + '   Y ' + p.y : ''
      if (!g && !region) hover.current = p
      if (!g && !e.buttons) previewStamp(p, is3D)
      else clearStamp()
      if (is3D && !p?.face?.points) {
        if (linked.current) linked.current.style.display = 'none'
        if (marker.current) marker.current.style.display = 'none'
        if (!g) return
        p = null
      }
      if (is3D && p && active !== 'Hand' && !uv) {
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
      if (g.tool === 'UV') return uvMove(g, p)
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
        if (
          q &&
          (!is3D ||
            (q.face?.points && (!region || region.selected.has(q.face))))
        ) {
          if (project.creator && is3D && !region) g.stroke.cfg.clip = box(q.face.points)
          if (
            last &&
            (!is3D ||
              (q.id === last.id &&
                last.face?.points &&
                (!project.creator || q.face === last.face) &&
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
      if (g.stroke.dirty) {
        updateStroke(g.stroke)
        redraw(n => n + 1)
      }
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
      onPointerCancel: () => { clearStamp(); finish(true) },
    }
  }
  async function save(which) {
    if (project.fullAtlas && !project.pages && which !== 'project')
      return flash('UVs cross atlas boundaries. Optimize the layout before export.')
    wait(true)
    try {
      let message
      if (which === 'project') {
        saveProject(project, patch)
        dirty.current = false
        message = 'Editable project saved'
      } else if (which === 'mesh' || which === 'glb') {
        await exportMesh(project, which === 'glb' ? 'glb' : 'obj')
        message = which === 'glb' ? 'GLB exported' : 'UV mesh exported'
      } else {
        const count = await exportMaps(project, which)
        if (!count) return flash('No painted maps to export')
        message = which === -1 ? count + (count === 1 ? ' map exported' : ' maps exported') : 'PNG exported'
      }
      show('')
      flash(message)
    } catch {
      flash('Export failed. Check download permissions.')
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    function press(e) {
      if (
        dialog ||
        help ||
        e.target.matches?.(
          'input:not([type]),input[type="text"],input[type="number"],select,textarea,[contenteditable]',
        )
      )
        return
      const key = e.key.toLowerCase(),
        ctrl = e.metaKey || e.ctrlKey
      if (
        key === 'alt' &&
        !ctrl &&
        !uv &&
        tool !== 'Magic wand' &&
        tool !== 'Hand'
      ) {
        e.preventDefault()
        if (!gesture.current) {
          setAlt(true)
          if (marker.current) marker.current.style.display = 'none'
          if (linked.current) linked.current.style.display = 'none'
        }
        return
      }
      if (key === 'escape') {
        if (gesture.current) finish(true)
        else if (picking) setPicking(false)
        else {
          select(null)
          setSetting(false)
        }
        return
      }
      if (gesture.current || busy) return
      if (ctrl) {
        if (key === 'z' || key === 'y') history(e.shiftKey || key === 'y')
        else if (key === 'd') select(null)
        else if (key === 'a') select({ x: 0, y: 0, w: map.w, h: map.h })
        else if (key === 'n' && e.shiftKey) {
          if (uv) switchView('Split')
          scrollLayers()
          layerAction('add', map.active)
        } else if (key === 's') save(e.shiftKey ? -1 : 'project')
        else return
      } else if (key === ' ') {
        hold(true)
      } else if (key === 'r' && brushActive && !e.altKey) {
        if (!e.repeat) dial.current?.turn(90)
      } else if (key === 'f') {
        if (!e.repeat) toggleFocus()
      } else if (key === 'x') swapColors()
      else if (key === 'u') switchView(uv ? 'Split' : 'UV')
      else if (!uv && '1234'.includes(key) && key.length === 1)
        channel(+key - 1)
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
      if (e.key === 'Alt') {
        if (alt) e.preventDefault()
        setAlt(false)
        if (gesture.current?.tool === 'Eyedropper' && !gesture.current.explicit)
          finish()
      }
      if (e.key === ' ') hold(false)
    }
    function blur() {
      clearStamp()
      setAlt(false)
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
  const paint = {
    references, setReferences, flash, blocked: !!dialog || !!help || busy,
    sampleReference(value) {
      const c = index > 1 ? gray(rgb(value)[0]) : index === 1 ? hex(normalize(new Uint8ClampedArray(rgb(value)))) : value
      // Sampling changes the foreground without recoloring an editable material.
      if (editingFill) setDraftFill(true)
      choose((s) => s.map((pair,i) => i === index ? [c,pair[1]] : pair))
      record(c)
    },
    stamp,
    brushAngle: gesture.current?.stroke?.angle ?? brushVariation({ ...cfg, seed: stampSeed }).angle,
    map,
    cfg,
    selection,
    events,
    linked,
    uv,
    region,
    visibility,
    picking,
    face: uv || dialog === 'face' ? face : scope==='Face'?target:null,
    hint: picking
      ? 'Click a face to focus'
      : active === 'SimpleDiffuse'
        ? 'Click to fill ' + (cfg.scope === 'Face' ? 'a face' : cfg.scope === 'Mesh' ? 'a mesh' : 'the entire model')
      : region
        ? 'Focused · F to release'
        : uv
          ? 'Click to select a face'
          : project.creator && !project.assigned
            ? 'Click a face to start mapping'
            : null,
  }
  const downloads = React.useMemo(
    () => dialog === 'export' ? exportList(project) : [],
    [dialog, project, version],
  )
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
          <span className="filename">{project.name}.{project.format || 'fbx'}</span>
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
            ['UV', Grid2X2],
          ].map(([t, I]) => (
            <button
              aria-pressed={view === t}
              key={t}
              onClick={() => switchView(t)}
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
          Export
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
            {uv ? (
              <>
                <Grid2X2 size={16} className="text-primary" />
                <span className="text-xs">
                  {setting
                    ? 'Drag across the texture to set UV'
                    : 'Select and move UVs'}
                </span>
                <div className="grow" />
                <button onClick={() => switchView('Split')}>
                  Back to paint <ChevronRight size={14} />
                </button>
              </>
            ) : (
              names.map((n, i) => (
                <button
                  key={n}
                  aria-pressed={i === index}
                  onClick={() => channel(i)}
                >
                  <i className={'orb orb' + i} />
                  {n}
                </button>
              ))
            )}
            {project.creator && !uv && (
              <label
                className="autoface"
                title="Assign a white patch immediately on the first brush click"
              >
                <input
                  type="checkbox"
                  checked={auto}
                  onChange={(e) => autoSet(e.target.checked)}
                />
                Auto new face
              </label>
            )}
          </div>
          <div className={'views mode' + view}>
            {view !== '2D' && (
              <View3D
                project={project}
                paint={paint}
                tool={picking ? 'Focus' : active}
                change={version}
              />
            )}
            {view !== '3D' && (
              <TextureView
                patch={patch}
                project={project}
                paint={paint}
                tool={picking ? 'Focus' : active}
                change={version}
              />
            )}
          </div>
        </main>
        <div className="rightbars">
          <aside
            aria-label="Tool properties"
            ref={sidebar}
            className="inspector"
            key={uv ? 'uv' : 'paint'}
          >
            {uv ? (
              <UVPanel
                {...{
                  project,
                  face,
                  choose: chooseFace,
                  newFace,
                  reference,
                  setting,
                  modify,
                  pack: previewLayout,
                  askRemove,
                  ...patchProps,
                }}
              />
            ) : (
              <>
                <Inspector
                  materialBrush={configs.materialBrush}
                  updateMaterialBrush={updateMaterialBrush}
                  channelColors={colors}
                  setMaterialColor={setMaterialColor}
                  toBaseColor={() => channel(0)}
                  material={material}
                  changeMaterial={changeMaterial}
                  editingFill={!!editingFill}
                  enableShading={enableShading}
                  startFill={startFill}
                  openBrushes={() => show('brushes')}
                  diffuse={diffuse}
                  face={face}
                  fold={fold}
                  setFold={setFold}
                  tool={tool}
                  map={map}
                  cfg={cfg}
                  update={update}
                  colors={editingFill ? [cfg.color, cfg.end] : colors[index]}
                  recent={recent[index]}
                  setColor={setColor}
                  swapColors={swapColors}
                  selection={selection}
                  clear={() => select(null)}
                />
              </>
            )}
          </aside>
          <aside
            className="inspector layerbar"
            aria-label="Focus, layers and hierarchy"
            ref={layerBar}
          >
            <FocusPanel
              {...{
                target,
                picking,
                scope,
                setScope,
                visibility,
                setVisibility,
                toggle: toggleFocus,
                retarget,
                region,
              }}
            />
            <div className="choice tree-switch" role="group" aria-label="Sidebar view">
              {['Layers', 'Hierarchy'].map((name) => (
                <button key={name} aria-pressed={panel === name} onClick={() => setPanel(name)}>
                  {name === 'Layers' ? <Layers /> : <Box />} {name}
                </button>
              ))}
            </div>
            {panel === 'Hierarchy' && project.model ? (
              <Hierarchy project={project} edit={edit} face={face} selectFace={chooseFace}
                focused={scope === 'Object' ? target : null}
                focusObject={(f) => {
                  setScope('Object')
                  setPicking(false)
                  setSetting(false)
                  lockTarget(f)
                  if (tool === 'SimpleDiffuse') setDraftFill(true)
                }}
              />
            ) : <>
            <LayersPanel
              map={map}
              act={layerAction}
              activate={(id) => {
                map.active = id
                setDraftFill(!!(region || selection))
                redraw((n) => n + 1)
              }}
              version={version}
            />
            {!uv && (
              <section>
                <div className="flex items-center justify-between mb-3">
                  <h3>{names[index]}</h3>
                  <span className="muted text-xs">{map.w} × {map.h} px</span>
                </div>
                <Button className="w-full" variant="outline" size="sm"
                  onClick={() => askRemove(map)}>
                  <Trash2 size={14} /> Remove map
                </Button>
              </section>
            )}
            </>}
          </aside>
        </div>
      </div>
      <BrushDial ref={dial} active={brushActive} angle={cfg.rotation}
        onChange={rotation => update({rotation})} />
      <i ref={marker} className="modelmarker" />
      {sample && (
        <div
          aria-label="Sample preview"
          className="sample-ring"
          style={{
            left: sample.x,
            top: sample.y,
            '--new': sample.now,
            '--old': sample.before,
          }}
        >
          <output style={{ top: sample.y > innerHeight - 100 ? -34 : 112 }}>
            {sample.now.toUpperCase()}
          </output>
        </div>
      )}
      <footer className="status">
        <span className="flex items-center gap-2">
          <b />
          {names[index]}
        </span>
        <span>
          {map.w} × {map.h} px
        </span>
        <span>{map.stats.unique.toLocaleString()} colors</span>
        <button
          onClick={() => {
            if (uv) switchView('Split')
            scrollLayers()
          }}
          className="hidden md:flex items-center gap-1 truncate max-w-36"
        >
          <Layers size={12} />
          {map.current.name}
        </button>
        <span ref={pos} className="whitespace-pre font-mono" />
        <span className="grow" />
        <span className="hidden md:inline">
          {project.triangles.toLocaleString()} triangles
        </span>
        <span>{status}</span>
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
          {dialog.job ? (
            <BakeProgress task={dialog} />
          ) : dialog === 'brushes' ? (
            <BrushLibrary active={cfg.tip} choose={chooseTip} diffuse={() => {
              show('')
              changeTool('SimpleDiffuse')
            }} />
          ) : removing ? (
            <>
              <DialogTitle>Remove {names[removing.index]} map?</DialogTitle>
              <DialogDescription>
                Replace {removing.layers.length === 1 ? 'the current layer' : 'all ' + removing.layers.length + ' layers'} with
                one neutral background ({neutralColor(removing.index, project.creator).toUpperCase()})
                at the Base Color size of {project.maps[0].w} × {project.maps[0].h} px.
                UVs and other maps stay unchanged. You can undo this.
              </DialogDescription>
              <div className="flex justify-end gap-2 mt-5">
                <Button variant="ghost" onClick={() => show('')}>Cancel</Button>
                <Button onClick={confirmRemove}>Remove map</Button>
              </div>
            </>
          ) : layout ? (
            <>
              <DialogTitle>
                {dialog.shrink
                  ? 'Optimize texture size?'
                  : 'Optimize atlas layout?'}
              </DialogTitle>
              <dl className="my-4 grid grid-cols-[1fr_auto] gap-x-3 gap-y-2 rounded-lg border border-line p-3 text-sm tabular-nums">
                <dt className="text-muted">Used texels</dt>
                <dd className="text-right">{layout.used.toLocaleString()}</dd>
                <dt className="text-muted">Padding per side</dt>
                <dd className="text-right">{patch.padding} px</dd>
                <dt className="text-muted">{project.pages ? 'Editing canvas' : 'Current size'}</dt>
                <dd className="text-right">{map.w} × {map.h}</dd>
                {dialog.shrink && (
                  <>
                    <dt className="text-muted">Minimum by area</dt>
                    <dd className="text-right">{layout.target} × {layout.target}</dd>
                  </>
                )}
                {layout.full ? <>
                  <dt>Primary atlas</dt>
                  <dd className="text-right text-primary">{layout.full.w/2} &times; {layout.full.h/2}</dd>
                  <dt>Secondary atlas</dt>
                  <dd className="text-right text-primary">{atlasPages(layout.full)[1].w} &times; {atlasPages(layout.full)[1].h}</dd>
                </> : <>
                <dt>Packed size</dt>
                <dd className="text-right text-primary">{layout.width} × {layout.height}</dd>
                </>}
              </dl>
              <DialogDescription>
                {dialog.shrink && (layout.full?.w ?? layout.width) > layout.target &&
                  'The smaller square has enough pixels, but the UV shapes and padding did not fit at their original scale. '}
                {layout.duplicates > 0 && (
                  <strong className="block mb-2">
                    Duplicate regions to merge: {layout.duplicates}. Painting one linked UV will update all its copies.
                  </strong>
                )}
                {layout.fallback && 'The split options could not fit separate whole meshes. One full atlas will be used. '}
                {layout.full && 'Each mesh stays on one atlas. Both atlases appear side by side for painting and export separately. '}
                Shared texels count once. Every layer moves with its UVs.
                Unused pixels may be discarded. You can undo this change.
              </DialogDescription>
              <div className="flex justify-end gap-2 mt-5">
                <Button variant="ghost" onClick={() => show('')}>
                  Cancel
                </Button>
                <Button
                  onClick={() => {
                    show('')
                    const ok = edit(() => applyLayout(project, layout), 'atlas')
                    if (ok && layout.full) flash('Packed primary and secondary atlases')
                    else if (ok) flash('Packed atlas · ' + map.w + ' × ' + map.h)
                    else if (ok === false) flash('Already packed · ' + map.w + ' × ' + map.h)
                  }}
                >
                  Optimize
                </Button>
              </div>
            </>
          ) : dialog === 'face' ? (
            <>
              <DialogTitle>Map face {face?.id + 1}</DialogTitle>
              <DialogDescription>
                Create a white patch in the first free space, or reuse pixels
                already on the texture.
              </DialogDescription>
              <div className="my-5">
                <PatchSize {...patchProps} />
              </div>
              <label className="flex gap-2 items-center text-xs mb-5">
                <input
                  type="checkbox"
                  checked={auto}
                  onChange={(e) => autoSet(e.target.checked)}
                />
                Automatically create new faces with the brush
              </label>
              <div className="flex gap-2">
                <Button className="flex-1" onClick={() => newFace(face)}>
                  <FilePlus2 />
                  New face
                </Button>
                <Button
                  variant="outline"
                  className="flex-1"
                  onClick={reference}
                >
                  <Grid2X2 />
                  Set UV
                </Button>
              </div>
            </>
          ) : dialog === 'new' ? (
            <>
              <DialogTitle>Open another model?</DialogTitle>
              <DialogDescription>
                {dirty.current
                  ? 'Save your project to keep its layers, texture maps and UV edits.'
                  : 'This will close the current editing session.'}
              </DialogDescription>
              <div className="flex gap-2 justify-end mt-6">
                <Button variant="ghost" onClick={() => show('')}>
                  Cancel
                </Button>
                {dirty.current && (
                  <Button variant="outline" onClick={() => save('project')}>
                    Save first
                  </Button>
                )}
                <Button onClick={close}>
                  {dirty.current ? 'Discard and open' : 'New project'}
                </Button>
              </div>
            </>
          ) : (
            <>
              <DialogTitle>Save and export</DialogTitle>
              {project.fullAtlas && !project.pages && <p className="text-primary">Repack UVs before exporting the two atlases.</p>}
              <DialogDescription>
                Editable projects keep every layer. PNG, ZIP and GLB exports
                skip transparent maps and maps filled with their default color.
              </DialogDescription>
              <Button
                className="mt-4 w-full"
                variant="outline"
                disabled={busy}
                onClick={() => save('project')}
              >
                <Save /> Save editable project (.texel)
              </Button>
              <button
                className="exportrow"
                disabled={busy}
                onClick={() => save('mesh')}
              >
                <Box />
                Mesh with edited UVs (.obj)
                <span className="grow" />
                <Download />
              </button>
              {downloads.map(({ index: i, w, h, code, page }) => (
                <button
                  className="exportrow"
                  disabled={busy}
                  key={code ?? i}
                  onClick={() => save(code ?? i)}
                >
                  <i className={'orb orb' + i} />
                  {page && page.name + ' '}{names[i]}
                  <span className="grow" />
                  <span className="muted">
                    {w} × {h}
                  </span>
                  <Download />
                </button>
              ))}
              <Button
                className="mt-5 w-full"
                disabled={busy || !downloads.length}
                onClick={() => save(-1)}
              >
                {busy ? (
                  <LoaderCircle className="animate-spin" />
                ) : (
                  <Download />
                )}
                {downloads.length ? 'Export used maps (.zip)' : 'No used maps to export (.zip)'}
              </Button>
              <Button
                className="mt-2 w-full"
                variant="outline"
                disabled={busy}
                onClick={() => save('glb')}
              >
                <Box />
                {downloads.length ? 'Export model with textures (.glb)' : 'Export model (.glb)'}
              </Button>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
