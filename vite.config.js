import { defineConfig } from 'vite'
import { existsSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import localApi from './server/local.js'
import { guestHandler, guestHost } from './server/guest.js'

const community = process.env.OPENZGCA_GUEST !== '0'
function installGuest(server) {
  const { root, build } = server.config
  const output = resolve(root,build.outDir)
  const dist = existsSync(output) ? realpathSync(output) : output
  server.middlewares.use(guestHandler(root,dist))
}

const local = {
  host: '127.0.0.1',
  port: 4188,
  strictPort: true,
  allowedHosts: community ? [guestHost] : [],
}
export default defineConfig({
  define: { 'import.meta.env.OPENZGCA_COMMUNITY': JSON.stringify(community) },
  plugins: [community && {
    name:'openzgca-temporary-community',
    configureServer:installGuest,
    configurePreviewServer:installGuest,
  }, localApi()],
  // Node 24.13 on Windows can abort when removing the previous build in a Unicode path.
  build: { emptyOutDir: process.platform !== 'win32' },
  server: local,
  preview: local,
})
