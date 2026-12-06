import { app, BrowserWindow, dialog, ipcMain, net, protocol, session, shell } from 'electron'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { homedir } from 'node:os'
import { checkEnvironment, detectCaps, findClaude, probeLogin } from './env/check'
import { cheapLoginCheck, findOnPath, launchDetached, LoginMonitor, loginCommand } from './env/login'
import { extraPathDirs, loginShellPath, mergePath } from './env/path'
import { ensureChromium, resolveRuntime } from './env/runtime'
import { DEMO_SCHEME, handleDemoProtocol, registerDemoScheme } from './demo-protocol'
import { registerIpc } from './ipc'
import { isAppNavigation, isDemoNavigation } from './navigation'
import { LibraryStore } from './library/store'
import { Metrics } from './metrics'
import { gracefulQuit, wireQueue } from './orchestrator'
import { defaultLibraryRoot, jobsFile, jobsRoot } from './paths'
import { JobQueue } from './queue/queue'
import { ClaudeRunner } from './runner/runner'
import { toolsDir } from './runner/workdir'
import { defaultLanguage, SettingsStore } from './settings'
import { Updater } from './update'
import type { RuntimePaths } from './runner/runtime-types'
import type { EnvStatus, Result } from '../shared/types'

/** SIGINT → SIGKILL escalation in the runner. */
const KILL_GRACE_MS = 5_000
/** How long quit waits for the running job; longer than the kill grace, force-kills the tree after it. */
const QUIT_WAIT_MS = 12_000

// One instance per user-data folder: a second one would run the same queue and overwrite jobs.json.
const firstInstance = app.requestSingleInstanceLock()
if (!firstInstance) app.quit()

// Must be registered before the app is ready.
registerDemoScheme(protocol)

/** PATH key as this OS spells it (`Path` on Windows). */
const pathKey = (): string => Object.keys(process.env).find(k => k.toLowerCase() === 'path') ?? 'PATH'
/** Adds dirs to this process's PATH, so claude (and the `node` a script-installed claude needs) is found by every child. */
const addToPath = (dirs: string[]): void => { process.env[pathKey()] = mergePath(process.env[pathKey()] ?? '', dirs) }

let mainWindow: BrowserWindow | null = null
/** Claude Code login status; created in bootstrap (before the window). */
let loginMonitor: LoginMonitor | null = null

/** A presentation window stays on its own demo; external http(s) links open in the system browser. */
function lockNavigation(win: BrowserWindow, demoUrl: string): void {
  win.webContents.on('will-navigate', (e, url) => { if (!isDemoNavigation(url, demoUrl)) e.preventDefault() })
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
  // Back from the terminal (e.g. just logged in): cheap, throttled re-check.
  win.on('focus', () => { void loginMonitor?.onFocus() })
  if (process.env['ELECTRON_RENDERER_URL']) void win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
  mainWindow = win
  return win
}

/**
 * Shows a demo full screen. The demo is generated HTML (built from a video and web pages), so it is loaded
 * through the ds-demo scheme like the preview, not as a file:// page: it gets no access to local files.
 */
function presentDemo(demoId: string): void {
  const demoUrl = `${DEMO_SCHEME}://${demoId.toLowerCase()}/demo.html`
  const win = new BrowserWindow({
    fullscreen: true,
    backgroundColor: '#000000',
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false }
  })
  lockNavigation(win, demoUrl)
  win.setMenuBarVisibility(false)
  void win.loadURL(demoUrl)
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
  // A Finder/Dock start on macOS has no shell PATH: add the usual install locations first.
  addToPath(extraPathDirs(process.platform, homedir()))
  let askedShell = false
  /** Finds claude; when it is nowhere on PATH, asks the login shell for its PATH once (nvm, asdf, custom installs). */
  const locateClaude = async (): Promise<string | null> => {
    const found = await findClaude()
    if (found || askedShell || process.platform === 'win32') return found
    askedShell = true
    const shellPath = await loginShellPath().catch(() => null)
    if (!shellPath) return null
    addToPath(shellPath.split(':'))
    return findClaude()
  }

  const runtime = resolve(await locateClaude())
  if (!runtime.claude) queue.setPaused('no_claude')
  let authStatus = false
  /** Capabilities of the current claude (one `--help`); read in the background so the window opens at once. */
  let caps: Promise<void> = Promise.resolve()
  const loadCaps = (claude: string): Promise<void> => {
    caps = detectCaps(claude).then(c => {
      if (runtime.claude !== claude) return
      runtime.permissionPrompts = c.permissionPrompts
      authStatus = c.authStatus
    }).catch(e => console.error('claude --help', e))
    return caps
  }
  if (runtime.claude) void loadCaps(runtime.claude)

  /**
   * Re-resolves claude (it may have been installed since startup); returns the found binary or null.
   * `redetect` reads its capabilities again even when the path is the same (it may have been updated).
   */
  const refreshClaude = async (redetect = false): Promise<string | null> => {
    const found = await locateClaude()
    if (found) {
      const changed = found !== runtime.claude
      if (changed) Object.assign(runtime, resolve(found), { permissionPrompts: runtime.permissionPrompts })
      if (changed || redetect) await loadCaps(found)
    }
    return found
  }
  /** Full probe in the app's own data folder (not wherever the app was started from). */
  const probe = (claude: string): Promise<boolean | 'unknown'> => probeLogin(claude, undefined, process.env, undefined, userData)
  const cheapLogin = async (claude: string): Promise<boolean | 'unknown' | 'missing'> => {
    await caps
    return cheapLoginCheck({ claude, authStatus, probe: () => probe(claude) })
  }
  const monitor = new LoginMonitor({
    cheap: async () => {
      if (!runtime.claude) await refreshClaude()
      return cheapLogin(runtime.claude)
    },
    full: async () => {
      if (!runtime.claude) await refreshClaude()
      return runtime.claude ? probe(runtime.claude) : 'missing'
    },
  })
  loginMonitor = monitor

  const runner = new ClaudeRunner({
    queue, library, runtime, skillDir, jobsRoot: jobsRoot(userData), libraryRoot, killGraceMs: KILL_GRACE_MS,
  })
  const pump = wireQueue({
    queue, runner, metrics,
    onPersistError: e => {
      console.error('persist_failed', e)
      send('app:error', { code: 'persist_failed', message: e.message })
    },
    // Logged out: keep the job waiting and pause with 'login' instead of letting the build fail.
    preflight: async () => {
      await caps // the build's arguments depend on what this claude supports
      const r = await monitor.check('cheap')
      return r === false ? 'login' : r === 'missing' ? 'no_claude' : null
    },
  })
  queue.on('changed', () => send('jobs:changed', queue.visible()))
  queue.on('paused', (s: unknown) => send('queue:state', s))
  runner.on('finished', (_id: string, state: string) => { if (state === 'needs_login') monitor.markAuthFailed() })
  monitor.on('status', (st: unknown) => {
    send('env:status', st)
    // A successful re-check (focus, pre-flight, "Erneut prüfen") ends a login/no-claude pause.
    const { reason } = queue.pauseState()
    if (monitor.status.state === 'logged_in' && runtime.claude && (reason === 'login' || reason === 'no_claude')) {
      // The jobs the missing login stopped go back in line: nobody has to press "retry" after signing in.
      if (reason === 'login') queue.requeue('needs_login')
      queue.setPaused(null)
      pump()
    }
  })
  runner.on('progress', (id: string, stage: string, detail?: string) => send('jobs:progress', { id, stage, detail }))

  const resume = (): void => {
    const { reason } = queue.pauseState()
    if (runtime.claude && reason !== 'quit') {
      // An explicit re-check resumes the queue: the jobs that the pause stopped continue with it.
      if (reason === 'login') queue.requeue('needs_login')
      if (reason === 'limit') queue.requeue('paused_limit')
      queue.setPaused(null)
    }
    pump()
  }

  const updater = new Updater({
    current: app.getVersion(), platform: process.platform, arch: process.arch,
    fetch: ((url: string, init?: RequestInit) => net.fetch(url, init)) as typeof fetch, // Electron's fetch honours the system proxy
    downloadsDir: app.getPath('downloads'),
    open: async file => {
      if (process.platform === 'win32') {
        // The setup must outlive the app, which quits right after so the setup can replace it.
        await launchDetached({ cmd: file, args: [] }).then(r => { if (!r.ok) throw new Error(r.reason) })
        return
      }
      const err = await shell.openPath(file)
      if (err) throw new Error(err)
    },
    isBusy: () => runner.isBusy,
    quit: () => { setTimeout(() => app.quit(), 500) },
  })
  updater.on('status', (s: unknown) => send('update:status', s))
  // Only real installs look for updates by themselves, a little after start so nothing waits for it.
  if (app.isPackaged && !process.env['DS_NO_UPDATE_CHECK']) setTimeout(() => { void updater.check() }, 4_000)

  registerIpc(ipcMain, {
    queue, library, metrics, settings,
    checkEnv: async (wantFull) => {
      // Re-resolve: claude may have been installed or logged in since startup.
      // Full = the `-p` probe (a real request; catches an expired OAuth session): on an explicit re-check, or
      // while `auth status` is not trusted. Otherwise the cheap `claude auth status`: no request, no waiting.
      const full = wantFull || monitor.isSuspect
      const check: Promise<{ found: string | null; status: EnvStatus }> = (async () => {
        const found = await refreshClaude(full)
        const login = full ? probe : async (c: string) => { const r = await cheapLogin(c); return r === 'missing' ? 'unknown' as const : r }
        return { found, status: await checkEnvironment({ runtime, claudePath: found ?? undefined, login }) }
      })()
      await monitor.check(full ? 'full' : 'cheap', async () => {
        const { status } = await check
        return status.claude.path ? status.claude.loggedIn : 'missing'
      })
      const { found, status } = await check
      if (found && status.claude.loggedIn !== false) resume()
      return status
    },
    loginStatus: () => monitor.status,
    update: { status: () => updater.status, check: () => updater.check(), install: () => updater.install() },
    openLogin: async (): Promise<Result> => {
      if (!runtime.claude) await refreshClaude()
      if (!runtime.claude) return { ok: false, reason: 'no_claude' }
      const linuxTerminal = process.platform === 'linux' ? await findOnPath('x-terminal-emulator') : null
      const cmd = loginCommand(process.platform, runtime.claude, { linuxTerminal })
      if (!cmd) return { ok: false, reason: process.platform === 'win32' ? 'unsafe_path' : 'no_terminal' }
      monitor.resetThrottle()
      return launchDetached(cmd)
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
    removeWorkdirs: async ids => {
      await Promise.all(ids.flatMap(id => [join(jobsRoot(userData), id), toolsDir(join(jobsRoot(userData), id))])
        .map(dir => rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(e => console.error('rm workdir', e))))
    },
  })
  return { runner, queue }
}

app.whenReady().then(async () => {
  if (!firstInstance) return
  app.on('second-instance', () => {
    const win = mainWindow ?? BrowserWindow.getAllWindows()[0]
    if (!win) { createWindow(); return }
    if (win.isMinimized()) win.restore()
    win.show(); win.focus()
  })
  // Neither the app nor a demo needs camera, microphone, location, notifications and the like: refuse them all.
  // Full screen stays possible for demos.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'fullscreen'))
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'fullscreen')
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
