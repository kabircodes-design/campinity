/**
 * Shared credential resolution for owner-run scripts (never used by the app).
 * Order: --emulator (no credentials) -> Application Default Credentials
 * (gcloud auth application-default login / GOOGLE_APPLICATION_CREDENTIALS)
 * -> the Firebase CLI login on this machine (`firebase login`). Prints the
 * KIND of credential only, never tokens.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const FUNCTIONS_DIR = path.join(__dirname, '..', '..', 'functions')

function findFirebaseTools(explicit) {
  const candidates = []
  if (explicit) candidates.push(explicit)
  if (process.env.FIREBASE_TOOLS_DIR) candidates.push(process.env.FIREBASE_TOOLS_DIR)
  for (const root of [path.join(process.env.LOCALAPPDATA || '', 'npm-cache', '_npx'), path.join(os.homedir(), '.npm', '_npx')]) {
    try {
      for (const d of fs.readdirSync(root)) candidates.push(path.join(root, d, 'node_modules', 'firebase-tools'))
    } catch {}
  }
  candidates.push(path.join(process.env.APPDATA || '', 'npm', 'node_modules', 'firebase-tools'), '/usr/local/lib/node_modules/firebase-tools', '/usr/lib/node_modules/firebase-tools')
  return candidates.find((c) => fs.existsSync(path.join(c, 'lib', 'api.js'))) || null
}

/** Returns { db, kind } for the given project. */
function firestoreForScripts({ project, emulator = null, firebaseToolsDir = null }) {
  const { Firestore } = require(path.join(FUNCTIONS_DIR, 'node_modules', '@google-cloud', 'firestore'))
  if (emulator) {
    process.env.FIRESTORE_EMULATOR_HOST = emulator
    return { db: new Firestore({ projectId: project }), kind: 'emulator' }
  }
  if (process.env.FIRESTORE_EMULATOR_HOST) return { db: new Firestore({ projectId: project }), kind: 'emulator' }
  const adc = process.env.GOOGLE_APPLICATION_CREDENTIALS || path.join(process.env.APPDATA || path.join(os.homedir(), '.config'), 'gcloud', 'application_default_credentials.json')
  if (fs.existsSync(adc)) return { db: new Firestore({ projectId: project }), kind: 'adc' }
  const store = [path.join(os.homedir(), '.config', 'configstore', 'firebase-tools.json')].find((p) => fs.existsSync(p))
  const ftDir = findFirebaseTools(firebaseToolsDir)
  const refreshToken = store ? JSON.parse(fs.readFileSync(store, 'utf8'))?.tokens?.refresh_token : null
  if (!refreshToken || !ftDir) throw new Error('No Google credentials found. Run `npx firebase-tools login` (or `gcloud auth application-default login`) first.')
  const api = require(path.join(ftDir, 'lib', 'api.js'))
  const credentials = { type: 'authorized_user', client_id: api.clientId(), client_secret: api.clientSecret(), refresh_token: refreshToken }
  return { db: new Firestore({ projectId: project, credentials }), kind: 'firebase-cli' }
}

module.exports = { firestoreForScripts }
