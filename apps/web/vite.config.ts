import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// In dev, the Go API runs on :8080 and Vite proxies API + auth calls to it,
// so the session cookie stays same-origin.
// The config runs in Node; declared here so the web app's tsconfig need not pull in all of @types/node.
declare const process: { env: Record<string, string | undefined> }

const api = process.env.PATOK_API_URL ?? 'http://localhost:8080'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': api,
      '/auth': api,
    },
  },
})
