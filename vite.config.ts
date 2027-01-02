import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

function gymDevRewrite(): Plugin {
  return {
    name: 'gym-dev-rewrite',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (req.url && /^\/gym\/?(?:\?.*)?$/.test(req.url)) {
          req.url = req.url.replace(/^\/gym\/?/, '/gym.html')
        }
        next()
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), gymDevRewrite()],
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        gym: resolve(import.meta.dirname, 'gym.html'),
      },
    },
  },
})
