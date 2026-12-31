import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from 'three'
import { installStack, solid } from '../src/layers.js'
import { setupFaces } from '../src/atlas.js'
import { JSDOM } from 'jsdom'
import { build } from 'esbuild'
import { test } from 'node:test'
import assert from 'node:assert/strict'

// Render the real editor and texture event handlers. Only rasterization and
// project file I/O are stubbed. The WebGL view can run without a GPU here.
test('brush dial, advanced settings, Alt sampling and references work without unintended paint', async () => {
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
  globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window)
  globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window)
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  globalThis.ResizeObserver = class {
    constructor(callback) {
      this.callback = callback
    }
    observe() {
      this.callback([{ contentRect: { width: 720, height: 640 } }])
    }
    disconnect() {}
  }
  const canvas = window.HTMLCanvasElement.prototype
  canvas.getContext = function (type) {
    return type === '2d'
      ? {
          putImageData() {},
          clearRect() {},
          drawImage() {},
          getImageData() {
            return { data: [17, 34, 51, 255] }
          },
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
        name: 'renderer-stub',
        setup(b) {
          b.onResolve({ filter: /^three$/ }, ({ importer }) =>
            importer.endsWith('views.jsx') ? { path: 'three', namespace: 'graphics' } : undefined)
          b.onLoad({ filter: /.*/, namespace: 'graphics' }, () => ({
            resolveDir: process.cwd(),
            contents: `
              export * from 'three'
              export class WebGLRenderer {
                domElement = document.createElement('canvas')
                shadowMap = {}
                setPixelRatio() {}
                setSize() {}
                render() {}
                dispose() {}
              }
              export class PMREMGenerator {
                fromScene() { return {texture:{}, dispose(){}} }
                dispose() {}
              }
            `,
          }))
        },
      },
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
      Buffer.from(
        result.outputFiles[0].text + '\n//# sourceURL=editor-test.mjs',
      ).toString('base64')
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
    update() {},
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
    maps: [map, ...[1, 2, 3].map(index => installStack({
      index, w: 2, h: 1, texture: {}, canvas: document.createElement('canvas'),
      stats: { unique: 1, bits: 1, palette: [] },
    }, {width: 2, height: 1, data: solid(2, 1, index)}))],
    restored: { ui: { view: '2D' } },
  }
  const body = new Mesh(new BoxGeometry().toNonIndexed())
  body.name = 'Body'
  body.geometry.userData.polygons = Array.from({ length: 12 }, (_, i) => [i * 3, [0, 1, 2]])
  const arm = body.clone()
  arm.name = 'Arm'
  project.model = new Group().add(new Group().add(body, arm))
  project.meshes = [body, arm]
  setupFaces(project)
  let root
  try {
    await act(() => {
      root = mount(project)
    })
    const el = (s) => document.querySelector(s)
    const clickTree = selector => act(() => el(selector).click())
    assert.ok(!el('.layerbar').textContent.includes('SimpleDiffuse'))
    await clickTree('.tree-switch button:last-child')
    assert.equal(document.querySelectorAll('.group-icon rect').length, 3)
    assert.equal(document.querySelectorAll('.tree-name .mesh-icon').length, 2)
    await clickTree('[aria-label="Collapse Scene root"]')
    assert.equal(document.querySelectorAll('.tree-row').length, 1)
    await clickTree('[aria-label="Expand Scene root"]')
    await clickTree('.tree-name[title="Arm"]')
    await act(() => {
      const parent = el('.tree-parent select')
      parent.value = '1'
      parent.dispatchEvent(new window.Event('change', { bubbles: true }))
    })
    assert.equal(arm.parent, body)
    assert.ok(el('.tree-name[title="Body"] .group-icon'))
    assert.ok(el('.tree-name[title="Arm"] .mesh-icon'))
    assert.ok(el('[aria-label="Collapse Scene root"]'))
    assert.ok(el('[aria-label="Focus Body"]'))
    await clickTree('.scene-tree > div:last-child button')
    assert.equal(project.meshes.length, 1)
    await clickTree('[aria-label="Undo (Ctrl Z)"]')
    assert.equal(project.meshes.length, 2)
    await clickTree('[aria-label="Undo (Ctrl Z)"]')
    assert.ok(el('.tree-name[title="Body"] .mesh-icon'))
    await clickTree('.tree-switch button:first-child')
    assert.ok(el('.layerbar .layers'))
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
    assert.equal(foreground, '#ffb3c5')
    const rotate = (options = {}) =>
      act(() =>
        document.body.dispatchEvent(
          new window.KeyboardEvent('keydown', {
            key: 'r',
            bubbles: true,
            cancelable: true,
            ...options,
          }),
        ),
      )
    const dial = el('.brush-dial')
    const degrees = () => dial.querySelector('output').textContent
    assert.equal(el('.brush-advanced').open, false)
    assert.ok(el('[aria-label="Random rotation"]').matches(':disabled'))
    await act(() => el('.brush-advanced summary').click())
    const master = '.material-brush > button'
    assert.equal(el(master).getAttribute('aria-pressed'), 'false')
    await clickTree(master)
    const switches = [...document.querySelectorAll('.material-channel > button')]
    assert.deepEqual(switches.map(b => b.textContent.trim()), ['Normals','Roughness','Metallic'])
    assert.ok(switches.every(b => b.getAttribute('aria-pressed') === 'false'))
    for (const button of switches) await act(() => button.click())
    assert.ok(el('.material-channel .normalpick'))
    assert.equal(document.querySelectorAll('.material-channel .graybar').length, 2)
    await act(() => switches[0].click())
    const paintEvent = type => act(() => {
      const e = new window.MouseEvent(type, {clientX: 25, clientY: 50, button: 0, bubbles: true, cancelable: true})
      Object.assign(e, {pointerId: 21, pointerType: 'mouse'})
      surface.dispatchEvent(e)
    })
    await paintEvent('pointerdown')
    await paintEvent('pointerup')
    assert.deepEqual([...map.data.slice(0,3)], [255,179,197])
    assert.equal(project.maps[2].data[0], 51)
    assert.equal(project.maps[3].data[0], 255)
    await clickTree('[aria-label="Undo (Ctrl Z)"]')
    assert.deepEqual([...map.data], [255,0,0,255,0,0,255,255])
    assert.equal(project.maps[2].data[0], 191)
    assert.equal(project.maps[3].data[0], 0)
    await paintEvent('pointerdown')
    await paintEvent('pointercancel')
    assert.equal(project.maps[3].data[0], 0)
    await clickTree(master)
    assert.ok(!el('.material-channel'))

    await act(() => el('.random-brush').click())
    assert.equal(
      el('[aria-label="Random rotation"]').matches(':disabled'),
      false,
    )
    assert.equal(el('[aria-label="Random rotation slider"]').max, '180')
    await act(() => el('.random-brush').click())
    await rotate({ ctrlKey: true })
    assert.equal(degrees(), '0\u00b0')
    await rotate()
    assert.equal(degrees(), '90\u00b0')
    assert.ok(dial.classList.contains('shown'))
    await mouse('pointermove', 60)
    assert.equal(dial.style.left, '60px')
    await rotate({ repeat: true })
    assert.equal(degrees(), '90\u00b0')
    await act(() =>
      surface.dispatchEvent(
        new window.WheelEvent('wheel', {
          bubbles: true,
          cancelable: true,
          deltaY: -1,
          shiftKey: true,
        }),
      ),
    )
    assert.equal(degrees(), '89\u00b0')
    await act(() =>
      document.body.dispatchEvent(
        new window.MouseEvent('pointerdown', { bubbles: true }),
      ),
    )
    assert.equal(dial.classList.contains('shown'), false)
    await rotate()
    await new Promise((resolve) => setTimeout(resolve, 1050))
    assert.equal(dial.classList.contains('shown'), false)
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
    const all = (s) => [...document.querySelectorAll(s)]
    assert.equal(all('.ref-empty').length, 3)
    const slots = all('.ref-empty')
    assert.ok(parseFloat(slots[0].style.left) < parseFloat(slots[1].style.left))
    assert.ok(parseFloat(slots[2].style.top) > parseFloat(slots[0].style.top))
    globalThis.FileReader = class {
      readAsDataURL(file) {
        this.result = file.url
        this.onload()
      }
    }
    globalThis.Image = class {
      naturalWidth = 100
      naturalHeight = 50
      set src(v) {
        this.onload()
      }
    }
    async function paste(id) {
      const e = new window.Event('paste', { bubbles: true, cancelable: true })
      e.clipboardData = {
        files: [{ type: 'image/png', url: 'data:image/png;base64,' + id }],
      }
      await act(async () => {
        document.body.dispatchEvent(e)
      })
      assert.ok(e.defaultPrevented)
    }
    await act(() => slots[2].focus())
    await paste('BB')
    assert.equal(el('.ref-image').alt, 'Bottom reference')
    await paste('AA')
    await paste('CC')
    assert.equal(all('.ref-image').length, 3)
    assert.equal(all('.ref-empty').length, 0)
    const image = el('.ref-image')
    Object.defineProperty(image, 'naturalWidth', { value: 100 })
    Object.defineProperty(image, 'naturalHeight', { value: 50 })
    image.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: 100,
      height: 50,
    })
    const point = (type, x) =>
      act(() => {
        image.dispatchEvent(
          new window.MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            clientX: x,
            clientY: 25,
          }),
        )
      })
    const click = (label) =>
      act(() => el('[aria-label="' + label + '"]').click())
    const left = image.style.left,
      width = image.style.width
    await point('pointerdown', 10)
    await point('pointermove', 30)
    await point('pointerup', 30)
    assert.equal(image.style.left, left)
    await act(() =>
      image.dispatchEvent(
        new window.WheelEvent('wheel', { deltaY: -120, bubbles: true }),
      ),
    )
    const sheet = el('.sheet')
    const relative = () =>
      all('.ref-image').map((img) =>
        ['left', 'top', 'width', 'height'].map((k) =>
          (
            (parseFloat(img.style[k]) -
              (k === 'left' || k === 'top' ? parseFloat(sheet.style[k]) : 0)) /
            parseFloat(sheet.style.width)
          ).toFixed(6),
        ),
      )
    assert.ok(parseFloat(image.style.width) > parseFloat(width))
    const zoomed = relative()
    await click('Fit texture')
    assert.deepEqual(relative(), zoomed)
    assert.equal(image.style.width, width)
    assert.equal(el('[aria-label="Scale up"]'), null)
    await click('Move reference')
    await point('pointerdown', 10)
    await point('pointermove', 50)
    await point('pointerup', 50)
    assert.notEqual(image.style.left, left)
    await click('Scale up')
    assert.ok(parseFloat(image.style.width) > parseFloat(width))
    const adjusted = relative()
    await click('Zoom in')
    assert.deepEqual(relative(), adjusted)
    const beforePan = parseFloat(image.style.left)
    for (const [type, x] of [
      ['pointerdown', 10],
      ['pointermove', 40],
      ['pointerup', 40],
    ]) {
      await act(() =>
        surface.dispatchEvent(
          new window.MouseEvent(type, {
            bubbles: true,
            button: 1,
            clientX: x,
            clientY: 30,
          }),
        ),
      )
    }
    assert.ok(Math.abs(parseFloat(image.style.left) - beforePan - 30) < 0.001)
    assert.deepEqual(relative(), adjusted)
    await click('Pick reference color')
    const moved = image.style.left
    await point('pointerdown', 40)
    await point('pointermove', 70)
    await point('pointerup', 70)
    assert.equal(image.style.left, moved)
    assert.equal(color(), '#112233')
    assert.deepEqual([...map.data], [255, 0, 0, 255, 0, 0, 255, 255])
    assert.ok(el('[aria-label="Undo (Ctrl Z)"]').disabled)
    await click('Remove reference')
    assert.equal(all('.ref-image').length, 2)
    assert.equal(all('.ref-empty').length, 1)

    // Run the real 3D view and OrbitControls with only GPU drawing stubbed.
    Object.defineProperties(window.HTMLElement.prototype, {
      clientWidth: { value: 720 },
      clientHeight: { value: 640 },
    })
    project.clay = new MeshStandardMaterial()
    project.material = new MeshStandardMaterial()
    map.texture = { image: map.canvas }
    project.baseY = -1
    arm.position.set(2, 1, 0)
    project.model.updateMatrixWorld(true)
    await clickTree('.mode button:nth-child(4)')
    const mode = el('.atlas-mode')
    assert.equal(mode.children[0].getAttribute('aria-pressed'), 'true')
    assert.equal(mode.nextElementSibling.textContent.trim(), 'Optimize layout')
    assert.equal(mode.nextElementSibling.nextElementSibling.textContent.trim(), 'Optimize size')
    await clickTree('.atlas-mode button:last-child')
    assert.equal(mode.children[1].getAttribute('aria-pressed'), 'true')
    await clickTree('.atlas-mode button:first-child')
    await clickTree('.mode button:nth-child(3)')

    await clickTree('.mode button:first-child')
    await clickTree('.tree-switch button:last-child')
    await click('Focus Arm')
    assert.deepEqual(project.nav.camera.target, [2, 1, 0])
    const initial = structuredClone(project.nav.camera)
    await act(() => el('.scene .surface canvas').dispatchEvent(
      new window.WheelEvent('wheel', {deltaY: -100, bubbles: true, cancelable: true})))
    const close = structuredClone(project.nav.camera)
    assert.notDeepEqual(close.position, initial.position)
    await click('Focus (F)')
    assert.deepEqual(project.nav.camera, close)
    await clickTree('.mode button:nth-child(3)')
    await clickTree('.mode button:first-child')
    assert.deepEqual(project.nav.camera, close)
    await click('Focus Arm')
    assert.deepEqual(project.nav.camera.target, [2, 1, 0])
    assert.notDeepEqual(project.nav.camera.position, close.position)

    await clickTree(master)
    await clickTree('[aria-label="Metallic settings"] [aria-label="Pick #b6b6b6"]')
    for (const type of ['pointerdown', 'pointerup']) {
      await act(() => {
        const event = new window.MouseEvent(type, {
          clientX: 50, clientY: 50, button: 0, bubbles: true, cancelable: true,
        })
        Object.assign(event, {pointerId: 28, pointerType: 'mouse'})
        el('.scene .surface canvas').dispatchEvent(event)
      })
    }
    const painted = [0, 4].find(i => project.maps[3].data[i] === 182)
    assert.notEqual(painted, undefined)
    assert.equal(project.maps[2].data[painted], 51)
    assert.deepEqual([...map.data.slice(painted, painted + 3)], [17, 34, 51])
    await click('Undo (Ctrl Z)')
    assert.deepEqual([...map.data], [255, 0, 0, 255, 0, 0, 255, 255])
    assert.equal(project.maps[3].data[painted], 0)
    assert.equal(project.maps[2].data[painted], 191)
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
