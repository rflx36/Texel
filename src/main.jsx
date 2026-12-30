import React, { useState, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Box,
  ArrowRight,
  FileBox,
  Keyboard,
  Plus,
  Check,
  Upload,
  LockKeyhole,
  FolderOpen,
  ChevronRight,
  Monitor,
  TriangleAlert,
  LoaderCircle,
  X,
} from 'lucide-react'
import '@fontsource-variable/inter/index.css'
import './style.css'
import { Button } from './components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  TooltipProvider,
} from './components/ui/dialog'
import { names } from './paint'
import { sample, openProject, classify, readProject } from './project'
import { View3D } from './views'
import Editor from './Editor'
import { readSession, clearSession } from './session'

function Brand() {
  return (
    <div className="brand">
      <svg viewBox="0 0 32 32" fill="currentColor">
        <path d="M16 0 31 8 16 16 1 8zM1 11l6 3.2v7.5l6 3.3v6.5L1 25zm30 0-6 3.2v7.5L19 25v6.5L31 25zM10 15.8l6 3.1 6-3.1V21l-6 3-6-3z" />
      </svg>
      Texel
    </div>
  )
}
const shortcuts = [
  ['Brush', 'B'],
  ['SimpleDiffuse', 'D'],
  ['Toggle focus', 'F'],
  ['Eraser', 'E'],
  ['Marquee', 'M'],
  ['Magic wand', 'W'],
  ['New layer', 'Ctrl Shift N'],
  ['UV editor', 'U'],
  ['Fill', 'G'],
  ['Gradient', 'Shift G'],
  ['Eyedropper', 'I'],
  ['Hand', 'H'],
  ['Brush size', '[   ]'],
  ['Rotate brush 90°', 'R'],
  ['Rotate while dial is visible', 'Scroll'],
  ['Fine rotation', 'Shift + scroll'],
  ['Swap colors', 'X'],
  ['Sample while painting', 'Alt + drag'],
  ['Maps', '1 – 4'],
  ['Deselect', 'Ctrl D'],
  ['Undo', 'Ctrl Z'],
  ['Redo', 'Ctrl Shift Z'],
  ['Select all', 'Ctrl A'],
  ['Save project', 'Ctrl S'],
  ['Export all maps', 'Ctrl Shift S'],
]
function Help({ open, setOpen }) {
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>
        <DialogTitle>Keyboard shortcuts</DialogTitle>
        <DialogDescription>
          Use Ctrl or ⌘ for commands. Press ? to reopen this panel.
        </DialogDescription>
        <div className="keys">
          {shortcuts.map(([a, b]) => (
            <div key={b}>
              {a}
              <kbd>{b}</kbd>
            </div>
          ))}
        </div>
        <p className="muted leading-6 mt-5">
          Drag with Hand or hold Space and drag to pan. Middle-drag also pans.
          Right-drag to orbit. Scroll to zoom. Marquee and gradient drags use texture coordinates
          in both views.
        </p>
      </DialogContent>
    </Dialog>
  )
}
const blank = () => ({ model: null, images: [null, null, null, null] })
function Start({ start }) {
  const [demo, setDemo] = useState(),
    [files, set] = useState(blank),
    [over, setOver] = useState(false),
    [err, error] = useState(''),
    [busy, wait] = useState(false)
  const picker = useRef(),
    slot = useRef(-1),
    passed = useRef(false)
  useEffect(() => {
    let p,
      done = false
    openProject(sample)
      .then((s) => {
        p = s
        if (done) s.dispose()
        else setDemo(s)
      })
      .catch((e) => error(e.message))
    return () => {
      done = true
      if (p && !passed.current) p.dispose()
    }
  }, [])
  function choose(i = -1) {
    slot.current = i
    const input = picker.current
    input.accept =
      i === -2
        ? '.fbx,.glb'
        : (i === -1 ? '.fbx,.glb,.texel,' : '') + '.png,.jpg,.jpeg,.webp'
    input.multiple = i === -1
    input.click()
  }
  function receive(batch, target = -1) {
    if (busy) return
    if (
      target === -1 &&
      batch.length === 1 &&
      /\.texel$/i.test(batch[0].name)
    ) {
      wait(true)
      error('')
      readProject(batch[0])
        .then(start)
        .catch((e) => {
          error(e.message)
          wait(false)
        })
      return
    }
    const next = { model: files.model, images: [...files.images] }
    let warning = ''
    const pics = []
    for (const f of batch) {
      if (/\.(fbx|glb)$/i.test(f.name) && target < 0) next.model = f
      else if (/\.(png|jpe?g|webp)$/i.test(f.name) && target !== -2)
        pics.push(f)
      else warning = 'Use an FBX or GLB with optional PNG, JPEG or WebP textures.'
    }
    const other = []
    for (const f of pics) {
      let i = target >= 0 ? target : classify(f)
      if (i < 0) other.push(f)
      else next.images[i] = f
    }
    for (const f of other) {
      const i = next.images.indexOf(null)
      if (i < 0) {
        warning = 'Only one image per map can be loaded.'
        break
      }
      next.images[i] = f
      warning = 'Check the map slots for unrecognized filenames.'
    }
    error(warning)
    set(next)
    if (!warning && /\.glb$/i.test(next.model?.name) && batch.includes(next.model))
      enter(next)
  }
  async function enter(input = files) {
    wait(true)
    error('')
    try {
      start(
        await openProject({ ...input, name: input.model.name.slice(0, -4) }),
      )
    } catch (e) {
      error(e.message)
      wait(false)
    }
  }
  return (
    <main
      className="home"
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOver(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        receive([...e.dataTransfer.files])
      }}
    >
      <input
        type="file"
        hidden
        ref={picker}
        onChange={(e) => {
          receive([...e.target.files], slot.current)
          e.target.value = ''
        }}
      />
      <div className="launch">
        <section className="import">
          <div className="eyebrow">
            <span />
            TEXTURE STUDIO
          </div>
          <h1>New project</h1>
          <p className="intro">Import a GLB or FBX, or reopen a .texel project.</p>
          <button
            className={'drop ' + (over ? 'over' : '')}
            onClick={() => choose()}
          >
            <span className="uploadicon">
              {files.model ? <FileBox /> : <Upload />}
            </span>
            <strong>
              {over
                ? 'Drop files here'
                : files.model?.name || 'Drop your files here'}
            </strong>
            <span>
              {files.model ? 'Replace or add files' : 'or '}
              <b>{files.model ? ' · Browse' : 'browse files'}</b>
            </span>
          </button>
          <div className="flex justify-between items-center mb-3">
            <h3>
              Texture maps <span className="muted text-xs"> · Optional</span>
            </h3>
            <span className="muted text-xs">PNG, JPG, WebP</span>
          </div>
          <div className="slots">
            {names.map((v, i) => (
              <div className="slot" key={i}>
                <button
                  aria-label={'Choose ' + v}
                  title={files.images[i]?.name || 'Add ' + v}
                  onClick={() => choose(i)}
                  onDrop={(e) => {
                    e.stopPropagation()
                    e.preventDefault()
                    setOver(false)
                    receive([...e.dataTransfer.files], i)
                  }}
                >
                  <i className={'orb orb' + i} />
                  <div className="truncate">
                    {v}
                    {files.images[i] && <small>{files.images[i].name}</small>}
                  </div>
                  {!files.images[i] && <Plus />}
                </button>
                {files.images[i] && (
                  <button
                    className="remove"
                    aria-label={'Remove ' + v}
                    onClick={() =>
                      set({
                        ...files,
                        images: files.images.map((f, n) =>
                          n === i ? null : f,
                        ),
                      })
                    }
                  >
                    <X />
                  </button>
                )}
              </div>
            ))}
          </div>
          {err ? (
            <p role="alert" className="warn">
              <TriangleAlert />
              {err}
            </p>
          ) : (
            <p className="note">
              {files.images.some(Boolean)
                ? 'Missing maps start with neutral values.'
                : 'GLB opens with embedded maps and UVs. FBX alone starts a blank atlas.'}
            </p>
          )}
          <Button
            className="w-full font-semibold"
            size="lg"
            onClick={files.model ? () => enter() : () => choose()}
            disabled={busy}
          >
            {busy ? (
              <LoaderCircle className="animate-spin" />
            ) : files.model ? (
              <>
                <span>
                  {files.images.some(Boolean) || /\.glb$/i.test(files.model.name)
                    ? 'Start painting'
                    : 'Create texture'}
                </span>
                <ArrowRight />
              </>
            ) : (
              <>
                <FolderOpen />
                Import files
              </>
            )}
          </Button>
        </section>
        <section className="showcase">
          {demo ? (
            <View3D project={demo} preview />
          ) : (
            <div className="view grid place-content-center">
              <LoaderCircle className="animate-spin" />
            </div>
          )}
          <div className="previewfoot">
            <div>
              <h2>Rattlejaw</h2>
              <p>
                FBX <span>·</span> 256 × 256 <span>·</span> 4 maps
              </p>
            </div>
            <div className="flex flex-wrap gap-1 justify-end">
              <Button
                variant="ghost"
                size="sm"
                disabled={busy || !demo}
                onClick={async () => {
                  wait(true)
                  try {
                    start(
                      await openProject({ ...sample, images: blank().images }),
                    )
                  } catch (e) {
                    error(e.message)
                    wait(false)
                  }
                }}
              >
                Try blank atlas
              </Button>
              <Button
                variant="outline"
                disabled={!demo || busy}
                onClick={() => {
                  passed.current = true
                  start(demo)
                }}
              >
                Open sample <ArrowRight />
              </Button>
            </div>
          </div>
        </section>
      </div>
      <footer>
        <LockKeyhole /> Files stay on this device
      </footer>
    </main>
  )
}
function App() {
  const [project, start] = useState(null),
    [help, setHelp] = useState(false)
  const [loading, loaded] = useState(true),
    [recoveryError, warn] = useState(false)
  useEffect(() => {
    readSession(openProject)
      .then(start)
      .catch(() => warn(true))
      .finally(() => loaded(false))
  }, [])

  useEffect(() => {
    function key(e) {
      if (e.key === '?' && e.target.tagName !== 'INPUT') setHelp((v) => !v)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  const logo = <Brand />,
    keys = (
      <Button
        variant="ghost"
        onClick={() => setHelp(true)}
        aria-label="Keyboard shortcuts"
      >
        <Keyboard />
        <span className="hidden sm:inline">Shortcuts</span>
      </Button>
    )
  return (
    <TooltipProvider delayDuration={280}>
      <Help open={help} setOpen={setHelp} />
      {loading ? (
        <div className="grid h-screen place-items-center">
          <LoaderCircle className="animate-spin" />
        </div>
      ) : project ? (
        <Editor
          project={project}
          logo={logo}
          keys={keys}
          help={help}
          close={() => {
            clearSession()
            project.dispose()
            start(null)
          }}
        />
      ) : (
        <>
          <header className="bar">
            {logo}
            <div className="grow" />
            {keys}
          </header>
          {recoveryError && (
            <p className="warn" role="alert">
              Local recovery unavailable. Open a project and save a copy with
              Ctrl S.
            </p>
          )}
          <Start start={start} />
        </>
      )}
    </TooltipProvider>
  )
}
createRoot(document.getElementById('root')).render(<App />)
