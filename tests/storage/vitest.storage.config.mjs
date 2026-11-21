import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

// Storage-rules tests: run inside `firebase emulators:exec` (Firestore +
// Storage emulators together, so cross-service rules work). Demo project only.
const here = fileURLToPath(new URL('.', import.meta.url)).split('\\').join('/')
const PROJECT = here.replace(/tests\/storage\/$/, '')

export default defineConfig({
  root: here,
  cacheDir: `${here}../node_modules/.vite-cache-storage`,
  resolve: {
    alias: [{ find: /^(firebase)(\/.*)?$/, replacement: `${PROJECT}node_modules/$1$2` }]
  },
  server: { fs: { allow: [PROJECT] } },
  test: {
    environment: 'node',
    include: ['*.test.mjs'],
    testTimeout: 30000,
    hookTimeout: 60000,
    fileParallelism: false
  }
})
