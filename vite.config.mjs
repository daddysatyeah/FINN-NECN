import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { brotliCompress } from 'node:zlib'
import { createHash } from 'node:crypto'
import { defineConfig } from 'vite'

const compress = promisify(brotliCompress)
export default defineConfig({
  root: fileURLToPath(new URL('./app', import.meta.url)),
  envDir: false,
  server: {
    fs: {
      allow: [
        fileURLToPath(new URL('./app', import.meta.url)),
        fileURLToPath(new URL('./node_modules', import.meta.url)),
      ],
    },
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
  },
  plugins: [{
    name: 'precompress-assets',
    apply: 'build',
    async writeBundle({ dir }, bundle) {
      const assets = Object.keys(bundle).filter(name => /^assets\/[A-Za-z0-9_-]+-[A-Za-z0-9_-]{8}\.(?:js|css)$/.test(name)).sort()
      await Promise.all(assets.map(async (name) => {
        const path = resolve(dir, name)
        const bytes = await readFile(path)
        if (bytes.length < 1024) return
        const compressed = await compress(bytes)
        if (compressed.length < bytes.length) await writeFile(path + '.br', compressed)
      }))
      const workerPath = resolve(dir, 'finn-push.js')
      const worker = await readFile(new URL('./app/public/finn-push.js', import.meta.url), 'utf8')
      const paths = assets.map(name => '/' + name)
      const version = createHash('sha256').update(worker).update(JSON.stringify(paths)).digest('hex').slice(0, 16)
      await writeFile(workerPath, `globalThis.finnPublicBuild = ${JSON.stringify({ version, paths })}\n${worker}`)
    },
  }],
})
