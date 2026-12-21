import { JSDOM } from 'jsdom'
import { build } from 'esbuild'
import { test } from 'node:test'
import assert from 'node:assert/strict'

// Render the real editor and texture event handlers. Only rasterization and
// project file I/O are stubbed. The WebGL view can run without a GPU here.
test('Alt temporarily picks with a live comparison ring and returns to Brush without a stroke', async () => {
  const dom = new JSDOM('<body><main></main></body>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  })
  const { window } = dom
  const { document } = window
  for (const name of [
    'window',
    'document',
    'HTMLElement',
    'Node',
    'Element',
    'CustomEvent',
    'Event',
    'MouseEvent',
    'KeyboardEvent',
    'innerHeight',
    'getComputedStyle',
    'MutationObserver',
  ])
    globalThis[name] = window[name]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  }
  const canvas = window.HTMLCanvasElement.prototype
  canvas.getContext = function (type) {
    return type === '2d'
      ? {
          putImageData() {},
          clearRect() {},
          drawImage() {},
          fillRect() {},
          createLinearGradient() {
            return { addColorStop() {} }
          },
        }
      : null
  }
  canvas.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    width: 100,
    height: 100,
  })
  window.HTMLElement.prototype.setPointerCapture = () => {}
  globalThis.ImageData = class {}
  const result = await build({
    stdin: {
      contents: `
   import React,{act} from 'react'
   import {createRoot} from 'react-dom/client'
   import Editor from './src/Editor.jsx'
   import {TooltipProvider} from './src/components/ui/dialog.jsx'
   export {act}
   export function mount(project){
    const root=createRoot(document.querySelector('main'))
    root.render(<TooltipProvider><Editor project={project}/></TooltipProvider>)
    return root
   }
  `,
      loader: 'jsx',
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    format: 'esm',
    define: {
      'process.env.NODE_ENV': '"development"',
    },
    plugins: [
      {
        name: 'file-stub',
        setup(b) {
          b.onResolve({ filter: /^\.\/project$/ }, () => ({
            path: 'io',
            namespace: 'stub',
          }))
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents:
              'export function saveProject(){} export function exportMesh(){} export function exportMaps(){}',
          }))
        },
      },
    ],
  })
  // React schedules work on ports that otherwise outlive the test window.
  const channels = []
  const BaseChannel = globalThis.MessageChannel
  globalThis.MessageChannel = class extends BaseChannel {
    constructor() {
      super()
      channels.push(this)
    }
  }
  const { mount, act } = await import(
    'data:text/javascript;base64,' +
      Buffer.from(result.outputFiles[0].text + '\n//# sourceURL=editor-test.mjs').toString('base64')
  )
  const data = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255])
  const layer = {
    name: 'Test',
    id: 1,
    visible: true,
    data,
    opacity: 100,
    blend: 'Normal',
  }
  const map = {
    w: 2,
    h: 1,
    canvas: document.createElement('canvas'),
    index: 0,
    merged: data,
    data,
    layers: [layer],
    current: layer,
    active: 1,
    stats: { unique: 2, bits: 1, palette: [] },
  }
  const project = {
    faces: [],
    name: 'Test',
    triangles: 1,
    maps: [map],
    restored: { ui: { view: '2D' } },
  }
  let root
  try {
    await act(() => {
      root = mount(project)
    })
    const el = (s) => document.querySelector(s)
    const surface = el('.texview .surface')
    const key = (type) =>
      act(() => {
        document.body.dispatchEvent(
          new window.KeyboardEvent(type, {
            key: 'Alt',
            bubbles: true,
            cancelable: true,
          }),
        )
      })
    const mouse = (type, x) =>
      act(() => {
        surface.dispatchEvent(
          new window.MouseEvent(type, {
            clientX: x,
            clientY: 50,
            button: 0,
            bubbles: true,
            cancelable: true,
            altKey: true,
          }),
        )
      })
    const color = () => el('[aria-label="Hex color"]').value
    const foreground = color().toLowerCase()
    assert.equal(foreground, '#fb91a9')
    await key('keydown')
    assert.match(surface.style.cursor, /url\(/)
    assert.equal(
      el('[aria-label="Eyedropper"]').getAttribute('aria-pressed'),
      'true',
    )
    await mouse('pointerdown', 20)
    assert.equal(color(), '#FF0000')
    assert.equal(el('.sample-ring').style.getPropertyValue('--old'), foreground)
    await mouse('pointermove', 85)
    assert.equal(color(), '#0000FF')
    assert.equal(el('.sample-ring output').textContent, '#0000FF')
    await key('keyup')
    assert.equal(el('.sample-ring'), null)
    assert.equal(surface.style.cursor, 'crosshair')
    assert.equal(
      el('[aria-label="Brush"]').getAttribute('aria-pressed'),
      'true',
    )
    await mouse('pointerup', 20)
    assert.equal(color(), '#0000FF')
    assert.ok(el('[aria-label="Undo (Ctrl Z)"]').disabled)
  } finally {
    if (root) await act(() => root.unmount())
    window.close()
    for (const channel of channels) {
      channel.port1.close()
      channel.port2.close()
    }
    globalThis.MessageChannel = BaseChannel
  }
})
