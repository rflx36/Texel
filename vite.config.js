import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { readFileSync } from 'node:fs'

// Capture polygon corner indices at Three's triangulation boundary. The stock
// geometry otherwise loses any distinction between quads and pairs of triangles.
const polygons = {
  name: 'texel-fbx-polygons',
  resolveId(id) {
    if (id === 'virtual:polygon-fbx') return '\0' + id
  },
  load(id) {
    if (id !== '\0virtual:polygon-fbx') return
    let src = readFileSync(
      new URL(
        './node_modules/three/examples/jsm/loaders/FBXLoader.js',
        import.meta.url,
      ),
      'utf8',
    )
    const loop = 'for ( const [ i0, i1, i2 ] of triangles ) {',
      pos = "geo.setAttribute( 'position', positionAttribute );"
    if (!src.includes(loop) || !src.includes(pos))
      throw Error('Check FBXLoader polygon hook for this Three.js version')
    return src
      .replaceAll("from '../", "from 'three/addons/")
      .replace(
        loop,
        'if(triangles.length) (buffers.polygons??=[]).push([buffers.vertex.length/3,triangles.flat()]);\n' +
          loop,
      )
      .replace(pos, pos + '\ngeo.userData.polygons=buffers.polygons;')
  },
}
export default defineConfig({
  plugins: [polygons, react(), tailwind()],
  base: './',
  publicDir: false,
  build: { assetsInlineLimit: 2000000, chunkSizeWarningLimit: 2600 },
  server: { host: '127.0.0.1', port: 5173 },
})
