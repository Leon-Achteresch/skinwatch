import { createReadStream, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'

const TYPES: Record<string, string> = {
  '.json': 'application/json', '.glb': 'model/gltf-binary', '.webp': 'image/webp', '.png': 'image/png', '.exr': 'image/x-exr', '.glsl': 'text/plain',
}

function localAssets(directory: string | undefined): Plugin {
  return {
    name: 'local-assets',
    configureServer({ middlewares }) {
      if (!directory) return
      const root = path.resolve(directory, 'extracted')
      middlewares.use('/extracted', (request, response) => {
        const file = path.join(root, path.normalize(decodeURIComponent((request.url ?? '/').split('?')[0])))
        const size = file.startsWith(root + path.sep) ? statSync(file, { throwIfNoEntry: false }) : undefined
        if (!size?.isFile()) {
          response.statusCode = 404
          response.end()
          return
        }
        response.setHeader('Content-Type', TYPES[path.extname(file)] ?? 'application/octet-stream')
        response.setHeader('Content-Length', size.size)
        createReadStream(file).pipe(response)
      })
    },
  }
}

export default defineConfig({
  base: './',
  plugins: [localAssets(process.env.CS2_WEB)],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: { target: 'es2022', license: { fileName: 'licenses.md' }, modulePreload: { polyfill: false }, chunkSizeWarningLimit: 1000 },
})
