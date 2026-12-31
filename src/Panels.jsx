import React, { useLayoutEffect, useRef } from 'react'
import {
  Crosshair,
  ArrowUp,
  ArrowDown,
  Plus,
  Copy,
  Trash2,
  Eye,
  EyeOff,
  Lock,
  Unlock,
  Merge,
  FlipHorizontal,
  RotateCw,
  Scan,
  Grid2X2,
  Info,
  Minimize2,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react'
import { Button } from './components/ui/button'
import { Tip } from './components/ui/dialog'
import { Icon } from './views'
import { Range } from './Inspector'
import { box, remap, bounds, faceSize } from './atlas'
import { clamp, names } from './paint'

function Thumbnail({ layer, map, version }) {
  const ref = useRef()
  useLayoutEffect(() => {
    const ctx = ref.current.getContext('2d')
    ctx.putImageData(new ImageData(layer.data, map.w, map.h), 0, 0)
  }, [layer, map, version])
  return <canvas width={map.w} height={map.h} ref={ref} />
}
export function FocusPanel({
  target,
  picking,
  scope,
  setScope,
  visibility,
  setVisibility,
  toggle,
  retarget,
  region,
}) {
  const on = !!target || picking
  return (
    <section className="focuspanel">
      <button
        className="focusToggle"
        aria-pressed={on}
        aria-label="Focus (F)"
        onClick={toggle}
      >
        <Crosshair size={16} />
        <span>Focus</span>
        <kbd>F</kbd>
      </button>
      {on && (
        <>
          <div className="choice mt-3">
            {['Face', 'Mesh', 'Object'].map((t) => (
              <button
                key={t}
                aria-pressed={scope === t}
                onClick={() => setScope(t)}
                title={
                  {
                    Face: 'Single polygon',
                    Mesh: 'Connected faces',
                    Object: 'All faces in this mesh object',
                  }[t]
                }
              >
                {t}
              </button>
            ))}
          </div>
          {picking ? (
            <p className="mt-2">
              Click a model face or a mapped texture pixel.
            </p>
          ) : (
            <div className="targetline">
              <span title={target.mesh.name}>
                {scope === 'Face'
                  ? 'Face ' + (target.id + 1)
                  : scope + ' · ' + region.selected.size + ' faces'}
              </span>
              <button onClick={retarget}>Pick again</button>
            </div>
          )}
          <Range label="Others" value={visibility} onChange={setVisibility} />
        </>
      )}
    </section>
  )
}
function LayerName({ item, activate, act }) {
  const [editing, setEditing] = React.useState(false)
  if (!editing)
    return (
      <button
        title="Click to rename"
        aria-label={'Rename ' + item.name}
        className="truncate flex-1 text-left py-2"
        onClick={() => {
          activate(item.id)
          setEditing(true)
        }}
      >
        {item.name}
      </button>
    )
  return (
    <input
      className="field inline-name"
      aria-label="Rename layer"
      maxLength={60}
      autoFocus
      defaultValue={item.name}
      onFocus={(e) => e.target.select()}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.target.value = item.name
          e.target.blur()
        } else if (e.key === 'Enter') e.target.blur()
      }}
      onBlur={(e) => {
        const name = e.target.value.trim()
        setEditing(false)
        if (name && name !== item.name) act('change', item.id, { name })
      }}
    />
  )
}
export function LayersPanel({ map, act, activate, version }) {
  const l = map.current,
    idx = map.layers.indexOf(l),
    change = (changes) => act('change', l.id, changes)
  return (
    <section className="layers">
      <div className="flex justify-between items-center mb-3">
        <h3>
          Layers <span className="layercount">{map.layers.length}</span>
        </h3>
        <Icon label="New layer" icon={Plus} onClick={() => act('add', l.id)} />
      </div>
      <div className="flex gap-2 items-center">
        <select
          className="field grow"
          aria-label="Blend mode"
          value={l.blend}
          onChange={(e) => change({ blend: e.target.value })}
        >
          {['Normal', 'Multiply', 'Screen', 'Overlay'].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <Icon
          label={l.locked ? 'Unlock layer' : 'Lock layer'}
          icon={l.locked ? Lock : Unlock}
          active={l.locked}
          onClick={() => change({ locked: !l.locked })}
        />
      </div>
      <Range
        label="Opacity"
        value={l.opacity}
        onChange={(opacity) => change({ opacity })}
      />
      <div className="layerlist mt-4 mb-3">
        {map.layers
          .slice()
          .reverse()
          .map((a) => (
            <div key={a.id} className={'layer ' + (a === l ? 'selected' : '')}>
              <Icon
                label={(a.visible ? 'Hide ' : 'Show ') + a.name}
                icon={a.visible ? Eye : EyeOff}
                onClick={() => act('change', a.id, { visible: !a.visible })}
              />
              <button
                className="shrink-0"
                aria-label={'Select ' + a.name}
                aria-pressed={a === l}
                onClick={() => activate(a.id)}
              >
                <Thumbnail layer={a} map={map} version={version} />
              </button>
              <LayerName item={a} act={act} activate={activate} />
              {a.locked && <Lock size={12} />}
            </div>
          ))}
      </div>
      <div className="flex justify-between">
        {[
          [ArrowUp, 'up', 'Move up', idx === map.layers.length - 1],
          [ArrowDown, 'down', 'Move down', !idx],
          [Copy, 'duplicate', 'Duplicate layer'],
          [
            Merge,
            'merge',
            'Merge down',
            !idx ||
              l.locked ||
              map.layers[idx - 1].locked ||
              !l.visible ||
              !map.layers[idx - 1].visible,
          ],
          [
            Trash2,
            'delete',
            'Delete layer',
            l.locked || map.layers.length === 1,
          ],
        ].map(([icon, action, label, disabled]) => (
          <Icon
            key={action}
            {...{ icon, label, disabled }}
            onClick={() => act(action, l.id)}
          />
        ))}
      </div>
    </section>
  )
}
export function PatchSize({ patch, setPatch, face, project }) {
  const auto = patch.mode === 'Auto'
  const size = face && faceSize(project, face, patch)
  const set = (name, value) => setPatch({ ...patch, [name]: value })
  return (
    <div className="sizing">
      <div className="choice">
        {['Auto', 'Manual'].map((mode) => (
          <button
            key={mode}
            aria-pressed={mode === patch.mode}
            onClick={() => set('mode', mode)}
          >
            {mode}
          </button>
        ))}
      </div>
      {auto ? (
        <>
          <div className="density">
            <label>
              Pixels / m{' '}
              <input
                className="field"
                type="number"
                min={1}
                max={4096}
                value={patch.density}
                onFocus={(e) => e.target.select()}
                onChange={(e) =>
                  set('density', clamp(Math.round(+e.target.value), 1, 4096))
                }
              />
            </label>
            {[10, 16, 32].map((n) => (
              <button
                key={n}
                aria-pressed={patch.density === n}
                onClick={() => set('density', n)}
              >
                {n}
              </button>
            ))}
          </div>
          <div className="flex gap-2 items-center justify-between">
            <select
              className="field"
              aria-label="Model units"
              value={patch.units}
              onChange={(e) => set('units', e.target.value)}
            >
              <option value="studs">Roblox studs</option>
              <option value="fbx">{project.format === 'glb' ? 'GLB meters' : 'FBX units'}</option>
            </select>
            {patch.units === 'studs' ? (
              <label>
                <input
                  className="field"
                  type="number"
                  min={1}
                  max={10000}
                  value={patch.studs}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) =>
                    set('studs', clamp(+e.target.value, 1, 10000))
                  }
                />{' '}
                / m
              </label>
            ) : (
              <span className="muted">
                {project.model.children[0].userData.unitScaleFactor || 1} cm /
                unit
              </span>
            )}
          </div>
          <div className="muted">
            {size
              ? 'New patch · ' + size.w + ' × ' + size.h + ' px'
              : 'Select a face to preview its pixel size.'}
          </div>
        </>
      ) : (
        <div className="flex items-center justify-between text-xs gap-2">
          {['w', 'h'].map((k) => (
            <label key={k} className="flex gap-2 items-center">
              {k === 'w' ? 'Width' : 'Height'}
              <input
                className="field"
                type="number"
                min={1}
                max={4096}
                value={patch[k]}
                onFocus={(e) => e.target.select()}
                onChange={(e) =>
                  setPatch({
                    ...patch,
                    [k]: clamp(Math.round(+e.target.value), 1, 4096),
                  })
                }
              />
            </label>
          ))}
        </div>
      )}
    </div>
  )
}
export function UVPanel({
  project,
  face,
  choose,
  newFace,
  reference,
  setting,
  modify,
  pack,
  askRemove,
  ...props
}) {
  const b = face?.points && box(face.points),
    { w, h } = project.maps[0]
  const mismatched = project.maps.filter((m) => m.w !== w || m.h !== h)
  const { patch, setPatch } = props
  const canPack = project.assigned > 0 && mismatched.length === 0
  function adjust(k, value) {
    const next = { ...b, [k]: Math.round(value) }
    next.w = clamp(next.w, 1, w)
    next.h = clamp(next.h, 1, h)
    next.x = clamp(next.x, 0, w - next.w)
    next.y = clamp(next.y, 0, h - next.h)
    modify(remap(face.points, next))
  }
  function transform(rotate) {
    const unit = remap(face.points, { x: 0, y: 0, w: 1, h: 1 })
    modify(
      remap(
        unit.map(([x, y]) => [1 - (rotate ? y : x), rotate ? x : y]),
        bounds(face.points),
      ),
    )
  }
  return (
    <>
      <section>
        <div className="flex items-center justify-between mb-3">
          <h3>UV editor</h3>
          <span className="text-xs muted">
            {project.assigned} / {project.faces.length} mapped
          </span>
        </div>
        <p>
          {setting
            ? 'Drag over existing pixels in the texture, or click one pixel to reuse it. Esc cancels.'
            : face?.slots
              ? 'Combined UV. Drag to move all ' + face.corners.length / 3 + ' triangles together. Dashed lines show internal edges.'
              : 'Choose a model face or UV island. Drag the island to move it, or drag a corner to reshape it.'}
        </p>
        <div className="flex justify-between items-center my-3">
          <Icon
            icon={ChevronLeft}
            label="Previous face"
            onClick={() => choose(project.faces.at((face?.id ?? 0) - 1))}
          />
          <span className="text-xs">
            {face
              ? 'Face ' + (face.id + 1) + (b ? '' : ' · Unmapped')
              : 'Select a face'}
          </span>
          <Icon
            icon={ChevronRight}
            label="Next face"
            onClick={() =>
              choose(
                project.faces[((face?.id ?? -1) + 1) % project.faces.length],
              )
            }
          />
        </div>
        <div className="flex gap-2">
          <Button
            className="flex-1"
            size="sm"
            disabled={!face || !!b}
            onClick={() => newFace(face)}
          >
            New face
          </Button>
          <Button
            className="flex-1"
            variant={setting ? 'active' : 'outline'}
            size="sm"
            disabled={!face}
            onClick={reference}
          >
            <Scan />
            {setting ? 'Cancel' : 'Set UV'}
          </Button>
        </div>
        {b && (
          <>
            <div className="uvfields">
              {Object.entries(b).map(([k, v]) => (
                <label key={k}>
                  {k.toUpperCase()}
                  <input
                    aria-label={'UV ' + k}
                    type="number"
                    className="field"
                    value={v}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => adjust(k, +e.target.value)}
                  />
                </label>
              ))}
            </div>
            <div className="flex items-center gap-1 mt-2">
              <Icon
                label="Flip horizontally"
                icon={FlipHorizontal}
                onClick={() => transform(false)}
              />
              <Icon
                label="Rotate 90° within bounds"
                icon={RotateCw}
                onClick={() => transform(true)}
              />
              <div className="grow" />
              <Button variant="ghost" size="sm" onClick={() => modify(null)}>
                Unassign
              </Button>
            </div>
          </>
        )}
      </section>
      <section>
        <h3 className="mb-3">New face size · px</h3>
        <PatchSize {...props} project={project} face={face} />
      </section>
      <section>
        <div className="flex justify-between items-center mb-3">
          <div className="flex items-center gap-1">
            <h3>Texture atlas</h3>
            <Tip label={
              <span className="grid max-w-64 gap-2 leading-relaxed">
                <span><strong>Padding</strong> adds space on each side of new and optimized UVs. The 2D texture, 3D model and PNG exports use the same extended edge colors to reduce mipmap bleed. Set transparency to 100% to see the copied pixels without tint.</span>
                <span><strong>Optimize layout</strong> rearranges UVs at the current size. Both buttons use the selected atlas mode. Multi-Atlas tries half and quarter dimensions, two halves, then one full atlas before growing. Meshes stay intact.</span>
                <span><strong>Optimize size</strong> links regions that match across all maps and layers, then packs them into a power-of-two square starting at 8 × 8.</span>
              </span>
            }>
              <button type="button" aria-label="Texture atlas help"
                className="grid size-6 place-items-center rounded text-muted hover:text-primary focus-visible:text-primary">
                <Info size={15} />
              </button>
            </Tip>
          </div>
          <span className="muted text-xs">
            {w} × {h} px
          </span>
        </div>
        <div className="atlas-padding mb-3 grid gap-2">
          <Range label="Padding" unit="px" min={0} max={16} value={patch.padding}
            onChange={(padding) => setPatch({ ...patch, padding })} />
          <label className="flex items-center justify-between text-xs">
            Padding overlay
            <input type="color" aria-label="Padding overlay color"
              className="h-6 w-14 cursor-pointer rounded bg-transparent"
              value={patch.tint}
              onChange={(e) => setPatch({ ...patch, tint: e.target.value })} />
          </label>
          <Range label="Transparency" value={patch.transparency}
            onChange={(transparency) => setPatch({ ...patch, transparency })} />
        </div>
        {mismatched.length > 0 && (
          <div className="mb-3">
            <p>To optimize, match these maps to Base Color ({w} × {h} px).
              Removing a map replaces it with its neutral default.</p>
            {mismatched.map((m) => (
              <Button key={m.index} variant="outline" size="sm"
                className="w-full mt-2 justify-between"
                onClick={() => askRemove(m)}>
                <span>Remove {names[m.index]}</span>
                <span className="muted">{m.w} × {m.h}</span>
              </Button>
            ))}
          </div>
        )}
        {project.pages && <p className="mb-2">{project.pages.map(p => p.name+' '+p.w+' x '+p.h).join(' / ')}</p>}
        {project.fullAtlas && !project.pages && <p className="mb-2 text-primary">UVs cross atlas boundaries. Repack to restore separate textures.</p>}
        <div className="choice atlas-mode mb-2" role="group" aria-label="Atlas mode">
          {['Single Atlas', 'Multi-Atlas'].map((label, i) => (
            <button key={label} type="button" aria-pressed={!!patch.multiAtlas === !!i}
              onClick={() => setPatch({ ...patch, multiAtlas: !!i })}>
              {label}
              {i === 1 && <small>Up to 2</small>}
            </button>
          ))}
        </div>
        <Button
          className="w-full"
          variant="outline"
          onClick={() => pack('pack')}
          disabled={!canPack}
        >
          <Grid2X2 />
          Optimize layout
        </Button>
        <Button
          className="w-full mt-2"
          variant="outline"
          onClick={() => pack('shrink')}
          disabled={!canPack}
        >
          <Minimize2 />
          Optimize size
        </Button>
      </section>
    </>
  )
}
