import React, { useState, useRef, useEffect } from 'react'
import {
  ArrowLeftRight,
  ChevronDown,
  Plus,
  Minus,
  Check,
  ChevronRight,
  Dices,
  Layers,
} from 'lucide-react'
import { hsv, fromHSV, shade, rgb, normal, gray, clamp, names, defaults } from './paint'
import { Button } from './components/ui/button'
import { Icon } from './views'
import { BrushButton } from './BrushLibrary'

export function Range({
  label,
  value,
  onChange,
  max = 100,
  min = 0,
  unit = '%',
  step = 1,
}) {
  const [draft, set] = useState(null)
  return (
    <div className="rangefield">
      <label>{label}</label>
      <input
        aria-label={label + ' slider'}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(+e.target.value)}
        style={{ '--progress': (100 * (value - min)) / (max - min) + '%' }}
      />
      <div className="number">
        <input
          aria-label={label}
          inputMode="numeric"
          value={draft ?? value}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            const v = e.target.value
            if (/^-?\d*$/.test(v)) {
              set(v)
              if (v && v !== '-') onChange(clamp(+v, min, max))
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.target.blur()
          }}
          onBlur={() => set(null)}
        />
        {unit}
      </div>
    </div>
  )
}
function Choice({ choices, selected, set }) {
  return (
    <div className="choice">
      {choices.map((item) => (
        <button
          aria-pressed={selected === item}
          onClick={() => set(item)}
          key={item}
        >
          {item}
        </button>
      ))}
    </div>
  )
}
function Swatches({ colors, onPick }) {
  return (
    <div className="swatches">
      {colors.map((c) => (
        <button
          key={c}
          style={{ background: c }}
          aria-label={'Pick ' + c}
          title={c.toUpperCase()}
          onClick={() => onPick(c)}
        />
      ))}
    </div>
  )
}
function Shades({ value, set }) {
  // Keep the ramp stable while stepping through it. A new color from the
  // picker, eyedropper or history generates a fresh set of shades.
  const anchor = useRef({ colors: [] })
  if (!anchor.current.colors.includes(value)) {
    const colors = [value]
    for (let i = 1; i <= 8; i++) {
      const dark = shade(value, -i)
      const light = shade(value, i)
      if (!colors.includes(dark) && colors.length < 9) colors.unshift(dark)
      if (!colors.includes(light) && colors.length < 9) colors.push(light)
      if (colors.length === 9) break
    }
    anchor.current = { colors }
  }
  return (
    <>
      <h4>Shades</h4>
      <div className="shades">
        {anchor.current.colors.map((c) => (
          <button
            key={c}
            aria-pressed={c === value}
            aria-label={'Shade ' + c}
            title={c.toUpperCase()}
            style={{ background: c }}
            onClick={() => set(c)}
          />
        ))}
      </div>
    </>
  )
}
function Spectrum({ value, set }) {
  const [h, s, v] = hsv(value),
    saved = useRef(h)
  if (s && v) saved.current = h
  const hue = saved.current
  function pick(e) {
    const r = e.currentTarget.getBoundingClientRect()
    set(
      fromHSV(
        hue,
        clamp((e.clientX - r.left) / r.width),
        1 - clamp((e.clientY - r.top) / r.height),
      ),
    )
  }
  return (
    <div className="spectrum">
      <div
        className="sv"
        style={{ backgroundColor: 'hsl(' + hue + ' 100% 50%)' }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          pick(e)
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) pick(e)
        }}
      >
        <i
          style={{
            left: 100 * s + '%',
            top: (1 - v) * 100 + '%',
            backgroundColor: value,
          }}
        />
      </div>
      <input
        className="hue"
        type="range"
        aria-label="Hue"
        min={0}
        max={359}
        value={Math.round(hue)}
        onChange={(e) => {
          saved.current = +e.target.value
          set(fromHSV(saved.current, s || 1, v || 1))
        }}
      />
    </div>
  )
}
function ColorInput({ value, set, label = 'Hex color' }) {
  const [draft, edit] = useState(null)
  return (
    <div className="hexinput">
      <input
        aria-label={label}
        value={draft ?? value.toUpperCase()}
        maxLength="7"
        spellCheck="false"
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          const a = e.target.value.trim()
          edit(a)
          if (/^#?[0-9a-f]{6}$/i.test(a)) set('#' + a.slice(-6).toLowerCase())
        }}
        onBlur={() => edit(null)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.target.blur()
        }}
      />
    </div>
  )
}
function Values({ index, value, set, valueLabel = 'Value' }) {
  const [x, y] = rgb(value)
  if (index === 0)
    return (
      <>
        <Spectrum value={value} set={set} />
        <Shades value={value} set={set} />
      </>
    )
  if (index === 1)
    return (
      <>
        <div
          className="normalpick"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            point(e)
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) point(e)
          }}
        >
          <i style={{ left: x / 2.55 + '%', top: 100 - y / 2.55 + '%' }} />
        </div>
        <Range
          label="Tilt X"
          min={-100}
          value={Math.round((x - 127.5) / 1.275)}
          onChange={(v) => set(normal(v / 100, (y - 127.5) / 127.5))}
        />
        <Range
          label="Tilt Y"
          min={-100}
          value={Math.round((y - 127.5) / 1.275)}
          onChange={(v) => set(normal((x - 127.5) / 127.5, v / 100))}
        />
        <button
          className="muted text-xs underline"
          onClick={() => set(defaults[1])}
        >
          Flat normal
        </button>
      </>
    )
  function point(e) {
    const b = e.currentTarget.getBoundingClientRect()
    set(
      normal(
        (2 * (e.clientX - b.x)) / b.width - 1,
        1 - (2 * (e.clientY - b.y)) / b.height,
      ),
    )
  }
  return (
    <>
      <div
        className="graybar"
        style={{ background: 'linear-gradient(to right,#000,#fff)' }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          tone(e)
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) tone(e)
        }}
      >
        <i style={{ left: x / 2.55 + '%' }} />
      </div>
      <div className="flex justify-between muted text-xs">
        <span>{index === 2 ? 'Polished' : 'Non-metal'}</span>
        <span>{index === 2 ? 'Matte' : 'Metal'}</span>
      </div>
      <Range
        label={valueLabel}
        max={255}
        value={x}
        unit=""
        onChange={(v) => set(gray(v))}
      />
      <Swatches
        colors={[0, 36, 73, 109, 146, 182, 219, 255].map(gray)}
        onPick={set}
      />
    </>
  )
  function tone(e) {
    const b = e.currentTarget.getBoundingClientRect()
    set(gray(clamp((e.clientX - b.x) / b.width) * 255))
  }
}
function DiffuseControls({ material, change, editing, startFill, apply, cfg, face }) {
  const scope = cfg.scope || 'Model'
  const color = (label, key) => (
    <div className="material-color">
      <span>{label}</span>
      <ColorInput label={label + ' hex'} value={material[key]}
        set={(value) => change({ [key]: value })} />
      <input type="color" aria-label={label + ' tint'} value={material[key]}
        onChange={(e) => change({ [key]: e.target.value })} />
    </div>
  )
  const slider = (label, key) => (
    <Range label={label} value={material[key]} onChange={(v) => change({ [key]: v })} />
  )
  return (
    <div className="material-controls">
      <Choice choices={['Model', 'Mesh', 'Face']} selected={scope}
        set={(value) => { if (value !== scope) startFill(value) }} />
      {editing ? (
        <div className="material-active">
          <span>Editing layer</span>
          <Button size="sm" variant="outline" onClick={() => startFill(scope)}>
            <Plus size={14} /> New fill
          </Button>
        </div>
      ) : (
        <>
          <Button className="w-full mt-3" size="sm" disabled={scope !== 'Model' && !face}
            onClick={() => apply(face)}>
            <i className="diffuse-swatch" style={{background:material.baseColor}} />
            {scope === 'Mesh' ? 'Apply to selected mesh' :
              scope === 'Face' ? (face ? 'Apply to face '+(face.id+1) : 'Pick a face') :
                'Apply to model'}
          </Button>
          {scope !== 'Model' && <p className="mt-2">Click a {scope === 'Mesh' ? 'connected mesh' : 'face'} to apply.</p>}
        </>
      )}
      <div className="material-seed">
        <label htmlFor="material-seed">Seed</label>
        <input id="material-seed" className="field" type="number" min="0" max="999999"
          value={material.seed} onFocus={(e) => e.target.select()}
          onChange={(e) => change({seed: clamp(Math.round(Number(e.target.value)), 0, 999999)})} />
        <Button size="tiny" variant="outline" aria-label="Randomize seed" title="Randomize seed"
          onClick={() => change({seed: Math.floor(Math.random() * 1000000)})}><Dices /></Button>
      </div>
      {slider('Variation','variation')}
      <details open>
        <summary>Diffuse</summary>
        {color('Base Color','baseColor')}
        {color('Shadow','shadow')}
        {slider('Shadow Power','shadowPower')}
        {slider('Shadow Spread','shadowSpread')}
        {color('AO Color','aoColor')}
        {slider('AO','ao')}
        {slider('AO Spread','aoSpread')}
      </details>
      <p className="mt-3">AO darkens creases and contact areas. Seed varies the surface color.</p>
    </div>
  )
}
function MaterialBrush({ options = {}, update, colors, setColor, index, toBaseColor }) {
  return (
    <div className="material-brush">
      <button type="button" className="random-brush" aria-pressed={!!options.enabled}
        onClick={() => update({ enabled: !options.enabled })}>
        <Layers /> Material Brush <span aria-hidden="true" />
      </button>
      {options.enabled && (
        <>
          {index === 0 ? (
            <p>Paint these maps together with Base Color.</p>
          ) : (
            <Button size="sm" variant="outline" className="mt-2 w-full" onClick={toBaseColor}>
              Paint on Base Color
            </Button>
          )}
          {[1, 2, 3].map(i => {
            const label = i === 1 ? 'Normals' : names[i]
            const color = colors[i][0]
            const set = value => setColor(i, i === 1 ? value : gray(rgb(value)[0]))
            return (
              <div key={i} className="material-channel">
                <button type="button" className="random-brush" aria-pressed={!!options[i]}
                  onClick={() => update({ [i]: !options[i] })}>
                  <i aria-hidden="true" style={{ background: color }} />
                  {label}
                  <span aria-hidden="true" />
                </button>
                {options[i] && (
                  <div role="group" aria-label={label + ' settings'}>
                    <div className="material-color">
                      {i === 1 ? 'Direction' : 'Grayscale'}
                      <ColorInput label={label + ' hex'} value={color} set={set} />
                    </div>
                    <Values index={i} value={color} set={set} valueLabel={label} />
                  </div>
                )}
              </div>
            )
          })}
        </>
      )}
    </div>
  )
}

export default function Inspector({
  materialBrush,
  updateMaterialBrush,
  channelColors,
  setMaterialColor,
  toBaseColor,
  material,
  changeMaterial,
  editingFill,
  enableShading,
  startFill,
  openBrushes,
  diffuse,
  face,
  tool,
  cfg,
  update,
  map,
  colors,
  setColor,
  swapColors,
  recent,
  selection,
  clear,
  fold,
  setFold,
}) {
  const [end, select] = useState(false)
  useEffect(() => select(false), [tool, map])
  const index = map.index,
    { unique, palette, bits } = map.stats
  const gradient =
    tool === 'Gradient' || (tool === 'Brush' && cfg.gradientBrush)
  function choose(c) {
    setColor(index > 1 ? gray(rgb(c)[0]) : c, end && gradient)
  }
  return (
    <>
      <section>
        <button
          className="disclosure"
          aria-expanded={fold.tools}
          onClick={() => setFold({ ...fold, tools: !fold.tools })}
        >
          <ChevronRight size={15} />
          <h3>
            {tool} {tool === 'Hand' ? 'navigation' : 'settings'}
          </h3>
          {!fold.tools && ['Brush', 'Eraser'].includes(tool) && (
            <span className="muted ml-auto text-xs">{cfg.size} px</span>
          )}
        </button>
        {fold.tools && (
          <div className="mt-3">
            {tool === 'Brush' && <BrushButton name={cfg.tip} open={openBrushes} cfg={cfg} index={index} />}
            {tool === 'SimpleDiffuse' && (
              <>
                {!map.current.diffuse && /^SimpleDiffuse · (Model|Face|Mesh)$/.test(map.current.name) && (
                  <Button variant="outline" size="sm" className="mb-3 w-full"
                    onClick={enableShading}>Enable shading on this layer</Button>
                )}
                {(cfg.focusMask || selection) && !editingFill && (
                  <p className="mb-2">Fill limited to {cfg.focusMask && selection
                    ? 'the selection inside focus' : selection ? 'the selection' : 'focused faces'}.</p>
                )}
                <DiffuseControls material={material} change={changeMaterial} editing={editingFill}
                  startFill={startFill} apply={diffuse} cfg={cfg} face={face} />
              </>
            )}
            {['Brush', 'Eraser'].includes(tool) && (
              <>
                <Choice
                  choices={['Round', 'Square']}
                  selected={cfg.shape}
                  set={(shape) => update({ shape })}
                />
                {tool === 'Brush' && (
                  <label className="flex items-center gap-2 text-xs mt-3">
                    <input
                      type="checkbox"
                      checked={!!cfg.gradientBrush}
                      onChange={(e) =>
                        update({ gradientBrush: e.target.checked })
                      }
                    />
                    Gradient brush
                  </label>
                )}
                <Range
                  label="Size"
                  min={1}
                  max={256}
                  unit="px"
                  value={cfg.size}
                  onChange={(size) => update({ size })}
                />
                <Range
                  label="Hardness"
                  value={cfg.hardness}
                  onChange={(hardness) => update({ hardness })}
                />
              </>
            )}
            {tool === 'Eraser' && (
              <Choice
                choices={['Restore', 'Transparent']}
                selected={cfg.erase}
                set={(erase) => update({ erase })}
              />
            )}
            {(tool === 'Fill' || tool === 'Magic wand') && (
              <>
                <Range
                  label="Tolerance"
                  max={255}
                  unit=""
                  value={cfg.tolerance}
                  onChange={(tolerance) => update({ tolerance })}
                />
                {tool === 'Magic wand' && (
                  <>
                    <Range
                      label="Feather"
                      max={64}
                      unit="px"
                      value={cfg.feather}
                      onChange={(feather) => update({ feather })}
                    />
                    <p className="mt-3">
                      Select similar colors on the visible map. Shift adds
                      areas. Alt subtracts.
                    </p>
                  </>
                )}
                <label className="flex items-center gap-2 my-3">
                  <input
                    type="checkbox"
                    checked={cfg.contiguous}
                    onChange={(e) => update({ contiguous: e.target.checked })}
                  />
                  Contiguous pixels
                </label>
              </>
            )}
            {tool === 'Gradient' && (
              <Choice
                choices={['Linear', 'Radial']}
                selected={cfg.gradient}
                set={(gradient) => update({ gradient })}
              />
            )}
            {!editingFill && ['Brush', 'Eraser', 'Gradient', 'Fill', 'SimpleDiffuse'].includes(tool) && (
              <Range
                label="Opacity"
                value={cfg.opacity}
                onChange={(opacity) => update({ opacity })}
              />
            )}
            {tool === 'Brush' && (
              <>
                <Range label="Rotation" max={359} unit="°" value={cfg.rotation}
                  onChange={rotation => update({rotation})} />
                <details className="brush-advanced">
                  <summary><ChevronRight size={14} /> Advanced settings</summary>
                  <button type="button" className="random-brush" aria-pressed={cfg.randomize}
                    onClick={() => update({randomize: !cfg.randomize})}>
                    <Dices size={15} /> Randomize
                    <span aria-hidden="true" />
                  </button>
                  <fieldset disabled={!cfg.randomize}>
                    <Range label="Random rotation" max={180} unit="°" value={cfg.rotationOffset}
                      onChange={rotationOffset => update({rotationOffset})} />
                    <Range label="Shade offset" max={8} unit="" value={cfg.shadeOffset}
                      onChange={shadeOffset => update({shadeOffset})} />
                    <Range label="Shade intensity" value={cfg.shadeIntensity}
                      onChange={shadeIntensity => update({shadeIntensity})} />
                    <p className="mt-2">Each stroke varies by up to ±{cfg.rotationOffset}° and ±{cfg.shadeOffset} shade steps.</p>
                  </fieldset>
                  <MaterialBrush options={materialBrush} update={updateMaterialBrush}
                    colors={channelColors} setColor={setMaterialColor} index={index} toBaseColor={toBaseColor} />
                </details>
              </>
            )}
            {tool === 'Hand' && (
              <p>Drag to pan either view. Right-drag to orbit the model. Scroll to zoom.</p>
            )}
            {tool === 'Eyedropper' && (
              <p>
                Drag in either view to compare the current sample with the
                previous color.
              </p>
            )}
            {tool === 'Marquee' && (
              <p>
                Drag to select a rectangle in texture space. Painting stays
                inside your selection.
              </p>
            )}
            {tool === 'Eraser' && (
              <p>
                {cfg.erase === 'Restore'
                  ? 'Restores this layer’s starting pixels.'
                  : 'Removes opacity. Only base color controls model cutouts.'}
              </p>
            )}
            {selection && (
              <Button
                size="sm"
                className="mt-3 w-full"
                variant="secondary"
                onClick={clear}
              >
                Deselect {selection.w} × {selection.h} px
              </Button>
            )}
          </div>
        )}
      </section>
      <section>
        <div className="flex items-center justify-between mb-3 colorhead">
          <h3>
            {['Color', 'Normal direction', 'Roughness', 'Metallic'][index]}
          </h3>
          {index === 0 && (
            <>
              <ColorInput
                value={colors[gradient && end ? 1 : 0]}
                set={choose}
              />
            </>
          )}
          <div className="flex items-center gap-1">
            <button
              aria-label="Foreground"
              className="smallchip"
              style={{ background: colors[0] }}
              onClick={() => select(false)}
            />
            <Icon
              icon={ArrowLeftRight}
              label="Swap colors (X)"
              onClick={swapColors}
            />
            <button
              aria-label="Background"
              className="smallchip"
              style={{ background: colors[1] }}
              onClick={() => (gradient ? select(true) : swapColors())}
            />
          </div>
        </div>
        {gradient && (
          <>
            <div
              className="gradient"
              style={{
                background: 'linear-gradient(90deg,' + colors.join(',') + ')',
              }}
            />
            <Choice
              choices={['Start', 'End']}
              selected={end ? 'End' : 'Start'}
              set={(v) => select(v === 'End')}
            />
            <p className="mt-2">
              {tool === 'Brush'
                ? [
                    'Blend from center to edge.',
                    'Blend two normal directions.',
                    'Blend polished and matte values.',
                    'Blend metallic values.',
                  ][index]
                : 'Drag across the ' +
                  (selection ? 'selection' : 'map') +
                  ' to set the gradient.'}
            </p>
          </>
        )}
        <Values
          index={index}
          value={colors[gradient && end ? 1 : 0]}
          set={choose}
        />
        {recent.length > 0 && (
          <>
            <h4>Recent</h4>
            <Swatches colors={recent} onPick={choose} />
          </>
        )}
      </section>
      <section>
        <button
          className="disclosure"
          aria-expanded={fold.palette}
          onClick={() => setFold({ ...fold, palette: !fold.palette })}
        >
          <ChevronRight size={15} />
          <h3>Map palette</h3>
          <span className="muted text-xs ml-auto">{bits}-bit index</span>
        </button>
        {fold.palette && (
          <>
            <Swatches colors={palette} onPick={choose} />
            <div className="flex justify-between mt-3 muted text-xs">
              Unique colors{' '}
              <strong className="text-white font-medium">
                {unique.toLocaleString()}
              </strong>
            </div>
          </>
        )}
      </section>
    </>
  )
}
