import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// In dev, the Go API runs on :8080 and Vite proxies API + auth calls to it,
// so the session cookie stays same-origin.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8080',
      '/auth': 'http://localhost:8080',
    },
  },
})
