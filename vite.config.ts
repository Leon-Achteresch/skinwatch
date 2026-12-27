import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'

const phoneServer = loadEnv('development', '.', 'SKINWATCH_').SKINWATCH_SERVER ?? 'http://localhost:47800'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  resolve: { alias: { '@': new URL('./src', import.meta.url).pathname } },
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ['**/target/**', '**/src-tauri/**', '**/crates/**'] },
    proxy: { '/api': phoneServer, '/pair': phoneServer },
  },
  build: { target: 'safari16', chunkSizeWarningLimit: 800 },
  test: {
    environment: 'jsdom',
    setupFiles: ['src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    restoreMocks: true,
  },
})
