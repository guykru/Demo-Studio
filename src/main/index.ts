import { app, BrowserWindow, dialog, ipcMain, protocol, shell } from 'electron'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkEnvironment, findClaude, supportsPermissionPrompts } from './env/check'
import { ensureChromium, resolveRuntime } from './env/runtime'
import { handleDemoProtocol, registerDemoScheme } from './demo-protocol'
import { registerIpc } from './ipc'
import { isAppNavigation } from './navigation'
import { LibraryStore } from './library/store'
import { Metrics } from './metrics'
import { gracefulQuit, wireQueue } from './orchestrator'
import { defaultLibraryRoot, jobsFile, jobsRoot } from './paths'
import { JobQueue } from './queue/queue'
import { ClaudeRunner } from './runner/runner'
import { defaultLanguage, SettingsStore } from './settings'
import type { RuntimePaths } from './runner/runtime-types'

/** SIGINT → SIGKILL escalation in the runner. */
const KILL_GRACE_MS = 5_000
/** How long quit waits for the running job; longer than the kill grace, force-kills the tree after it. */
const QUIT_WAIT_MS = 12_000

// Must be registered before the app is ready.
registerDemoScheme(protocol)

let mainWindow: BrowserWindow | null = null

/** Keeps a window on file:// content; external http(s) links open in the system browser. */
function lockNavigation(win: BrowserWindow): void {
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://') && !(process.env['ELECTRON_RENDERER_URL'] && url.startsWith(process.env['ELECTRON_RENDERER_URL']))) e.preventDefault()
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
}

/** The app window may only ever show its own renderer; every other navigation is blocked. */
function lockAppNavigation(win: BrowserWindow, appUrl: string, devUrl?: string): void {
  win.webContents.on('will-navigate', (e, url) => {
    if (!isAppNavigation(url, { appUrl, devUrl })) e.preventDefault()
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1100,
    height: 760,
    backgroundColor: '#F5F5F7',
    title: 'Demo Studio',
    webPreferences: { preload: join(__dirname, '../preload/index.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false }
  })
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  const indexFile = join(__dirname, '../renderer/index.html')
  lockAppNavigation(win, devUrl ?? pathToFileURL(indexFile).href, devUrl)
  win.on('closed', () => { if (mainWindow === win) mainWindow = null })
  if (process.env['ELECTRON_RENDERER_URL']) void win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
  mainWindow = win
  return win
}

function presentDemo(htmlPath: string): void {
  const win = new BrowserWindow({
    fullscreen: true,
    backgroundColor: '#000000',
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false }
  })
  lockNavigation(win)
  win.setMenuBarVisibility(false)
  void win.loadFile(htmlPath)
}

const send = (channel: string, payload: unknown): void => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload)
}

async function bootstrap(): Promise<{ runner: ClaudeRunner; queue: JobQueue }> {
  const userData = app.getPath('userData')
  const settings = new SettingsStore(join(userData, 'settings.json'), {
    language: defaultLanguage(app.getLocale()),
    libraryRoot: defaultLibraryRoot(app.getPath('documents')),
  })
  const { libraryRoot } = await settings.get()

  const skillDir = app.isPackaged ? join(process.resourcesPath, 'skill') : join(app.getAppPath(), 'resources', 'skill')
  const skillVersion = (await readFile(join(skillDir, 'skill-version.txt'), 'utf8').catch(() => 'unknown')).trim()
  handleDemoProtocol(protocol, libraryRoot)
  const library = new LibraryStore(libraryRoot, { skillVersion })
  const queue = new JobQueue(jobsFile(userData))
  await queue.load()
  const metrics = new Metrics(join(userData, 'metrics.json'))

  const resolve = (claude: string | null): RuntimePaths => resolveRuntime({
    isPackaged: app.isPackaged, resourcesPath: process.resourcesPath, appPath: app.getAppPath(),
    userData, execPath: process.execPath, claude: claude ?? '',
  })
  const runtime = resolve(await findClaude())
  runtime.permissionPrompts = await supportsPermissionPrompts(runtime.claude)
  if (!runtime.claude) queue.setPaused('no_claude')

  const runner = new ClaudeRunner({
    queue, library, runtime, skillDir, jobsRoot: jobsRoot(userData), libraryRoot, killGraceMs: KILL_GRACE_MS,
  })
  const pump = wireQueue({
    queue, runner, metrics,
    onPersistError: e => {
      console.error('persist_failed', e)
      send('app:error', { code: 'persist_failed', message: e.message })
    },
  })
  queue.on('changed', () => send('jobs:changed', queue.list()))
  queue.on('paused', (s: unknown) => send('queue:state', s))
  runner.on('progress', (id: string, stage: string, detail?: string) => send('jobs:progress', { id, stage, detail }))

  const resume = (): void => {
    if (runtime.claude && queue.pauseState().reason !== 'quit') queue.setPaused(null)
    pump()
  }

  registerIpc(ipcMain, {
    queue, library, metrics, settings,
    checkEnv: async () => {
      // Re-resolve: claude may have been installed or logged in since startup.
      const found = await findClaude()
      if (found) Object.assign(runtime, resolve(found), { permissionPrompts: await supportsPermissionPrompts(found) })
      const status = await checkEnvironment({ runtime, claudePath: found ?? undefined })
      if (found && status.claude.loggedIn !== false) resume()
      return status
    },
    ensureChromium: async () => { await ensureChromium({ userData, runtime }) },
    libraryRoot: () => libraryRoot,
    showSaveDialog: async name => {
      const r = await dialog.showSaveDialog(mainWindow ?? undefined as never, { defaultPath: name, filters: [{ name: 'HTML', extensions: ['html'] }] })
      return r.canceled ? undefined : r.filePath
    },
    pickDirectory: async () => {
      const r = await dialog.showOpenDialog(mainWindow ?? undefined as never, { properties: ['openDirectory', 'createDirectory'] })
      return r.canceled ? undefined : r.filePaths[0]
    },
    openPath: p => shell.openPath(p),
    openExternal: url => shell.openExternal(url),
    present: presentDemo,
    pump,
    cancelRunning: () => runner.cancel(),
  })
  return { runner, queue }
}

app.whenReady().then(async () => {
  const { runner, queue } = await bootstrap()
  createWindow()
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })

  let quitting = false
  app.on('before-quit', e => {
    if (quitting) return
    quitting = true
    // Pause first: no next job may start while quitting, even when nothing runs right now.
    if (!runner.isBusy) { queue.setPaused('quit'); return }
    e.preventDefault()
    // The running job ends as `interrupted` (retryable); past the wait the tree is force-killed.
    void gracefulQuit({ queue, runner, waitMs: QUIT_WAIT_MS })
      .catch(err => console.error('quit', err))
      .finally(() => app.quit())
  })
}).catch(e => { console.error('startup failed', e); app.exit(1) })

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
