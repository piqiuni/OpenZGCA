import { defineConfig } from 'vite'
import { resolve } from 'node:path'
import localApi from './server/local.js'
import { guestHandler, guestHost } from './server/guest.js'
import { scultaKit } from './tools/sculta-kit.js'

const community = process.env.OPENZGCA_GUEST !== '0'
function installGuest(server) {
  const { root, build } = server.config
  server.middlewares.use(guestHandler(root,resolve(root,build.outDir)))
}

const local = {
  host: '127.0.0.1',
  port: 4188,
  strictPort: true,
  allowedHosts: community ? [guestHost] : [],
}
export default defineConfig({
  plugins: [community && {
    name:'openzgca-temporary-community',
    configureServer:installGuest,
    configurePreviewServer:installGuest,
  }, localApi(), scultaKit()],
  // Node 24.13 on Windows can abort when removing the previous build in a Unicode path.
  build: { emptyOutDir: process.platform !== 'win32' },
  worker: { format:'es' },
  server: local,
  preview: local,
})
