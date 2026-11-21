// Starts the Firestore + Storage emulators together (demo project — never
// production) with the repo's firestore.rules and storage.rules, runs the
// Storage-rules tests, then stops them. Usage (from tests/):
//   FIREBASE_CLI=<path to firebase-tools/lib/bin/firebase.js> node storage/run-storage-tests.mjs
// (FIREBASE_CLI defaults to `firebase` on PATH). Needs Java 21 (JAVA_HOME or
// Android Studio's bundled JBR).
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const repo = resolve(here, '..', '..')
const javaHome = [process.env.JAVA_HOME, 'C:/Program Files/Android/Android Studio/jbr'].filter(Boolean).find((p) => existsSync(join(p, 'bin')))
const env = { ...process.env, ...(javaHome ? { PATH: `${join(javaHome, 'bin')}${delimiter}${dirname(process.execPath)}${delimiter}${process.env.PATH}` } : {}) }
const vitest = resolve(here, '..', 'node_modules', 'vitest', 'vitest.mjs')
const inner = `"${process.execPath}" "${vitest}" run --config storage/vitest.storage.config.mjs ${process.argv.slice(2).join(' ')}`
const cli = process.env.FIREBASE_CLI ? [process.execPath, process.env.FIREBASE_CLI] : ['firebase']
const child = spawn(cli[0], [...cli.slice(1), 'emulators:exec', '--only', 'firestore,storage', '--config', join(repo, 'firebase.storage-test.json'), '--project', 'demo-campinity-storage', inner], {
  cwd: resolve(here, '..'), stdio: 'inherit', env, shell: !process.env.FIREBASE_CLI
})
child.on('exit', (code) => process.exit(code ?? 1))
