import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
export default defineConfig({
  plugins: [react(), tailwind()],
  base: './',
  publicDir: false,
  build: { assetsInlineLimit: 2000000, chunkSizeWarningLimit: 2600 },
  server: { host: '127.0.0.1', port: 5173 },
})
