import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))

// Absolute site URL for index.html's canonical / Open Graph tags (share
// previews need absolute URLs). Same setting and default the app already
// uses for share links: VITE_PUBLIC_APP_URL.
function siteUrlInHtml(mode) {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const siteUrl = (env.VITE_PUBLIC_APP_URL || 'https://campinity-app.vercel.app').replace(/\/+$/, '')
  // order 'pre': substitute before Vite's own HTML pass parses <link href>.
  return {
    name: 'campinity-site-url',
    transformIndexHtml: { order: 'pre', handler: (html) => html.replaceAll('%SITE_URL%', siteUrl) }
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), siteUrlInHtml(mode)],
  // Shown in Settings > About.
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString())
  },
  // Dev server only: don't watch the separate admin app (its Gradle build output locks files on Windows).
  server: { watch: { ignored: ['**/admin-app/**'] } },
  build: {
    target: 'es2019',
    cssCodeSplit: true,
    sourcemap: false
  }
}))
