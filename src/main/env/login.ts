import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { access, constants } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import type { ClaudeLoginState, ClaudeStatus } from '../../shared/types'
import { defaultExec, type Exec, type ExecResult } from './exec'

/**
 * Claude Code login status. Demo Studio never logs in itself and never reads, stores or passes credentials:
 * it only asks the user's own `claude` whether it is logged in, and opens Claude Code's own login in a terminal.
 */

export type LoginResult = boolean | 'unknown' | 'missing'

const AUTH_STATUS_TIMEOUT_MS = 15_000

/** The `auth` command in the Commands list of `claude --help`. */
export const HELP_AUTH_RE = /^\s+auth\b/m

/** True when `claude --help` lists the `auth` command (`claude auth status|login|logout`). Older versions lack it. */
export async function supportsAuthStatus(claude: string, exec: Exec = defaultExec, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  if (!claude) return false
  const r = await exec(claude, ['--help'], { env, timeoutMs: AUTH_STATUS_TIMEOUT_MS })
  return r.code === 0 && HELP_AUTH_RE.test(r.stdout ?? '')
}

/** `claude auth status` prints JSON (`loggedIn`) and exits 0 when logged in, 1 when not. */
export function parseAuthStatus(r: ExecResult): boolean | 'unknown' {
  if (r.timedOut || r.code === null) return 'unknown'
  try {
    const j = JSON.parse((r.stdout ?? '').trim()) as { loggedIn?: unknown }
    if (j && typeof j === 'object' && typeof j.loggedIn === 'boolean') return j.loggedIn
  } catch { /* plain text: decide by exit code */ }
  return r.code === 0 ? true : r.code === 1 ? false : 'unknown'
}

const UNKNOWN_COMMAND_RE = /unknown (?:command|option)|unexpected argument/i

/**
 * Cheap login check: `claude auth status` (no model request) when this claude supports it,
 * otherwise the injected full `-p` probe.
 */
export async function cheapLoginCheck(o: {
  claude: string
  /** Result of supportsAuthStatus for this binary. */
  authStatus: boolean
  probe: () => Promise<boolean | 'unknown'>
  exec?: Exec
  env?: NodeJS.ProcessEnv
}): Promise<LoginResult> {
  if (!o.claude) return 'missing'
  if (!o.authStatus) return o.probe()
  // The "unknown command" complaint goes to stderr, which only arrives through onLine.
  const lines: string[] = []
  const r = await (o.exec ?? defaultExec)(o.claude, ['auth', 'status'], {
    env: o.env ?? process.env, timeoutMs: AUTH_STATUS_TIMEOUT_MS, onLine: l => { lines.push(l) },
  })
  if (r.code !== 0 && UNKNOWN_COMMAND_RE.test(`${r.stdout ?? ''}\n${lines.join('\n')}`)) return o.probe()
  return parseAuthStatus(r)
}

const STATE: Record<string, ClaudeLoginState> = { true: 'logged_in', false: 'logged_out', unknown: 'unknown', missing: 'missing' }
type Mode = 'cheap' | 'full'

/**
 * Keeps the current login status and emits 'status' (ClaudeStatus) on every change.
 * - A full-probe result always wins; a cheap result that arrives while a full probe runs is not applied.
 * - After the full probe or a build reported an auth error, `auth status` is not trusted (it can still say
 *   "logged in" for an expired OAuth session): cheap checks then run the full probe until it succeeds.
 * - Focus re-checks are throttled.
 */
export class LoginMonitor extends EventEmitter {
  private current: ClaudeStatus = { state: 'checking' }
  private suspect = false
  private fullRunning = 0
  private cheapInFlight: Promise<LoginResult> | null = null
  private lastCheckAt = -Infinity
  private readonly now: () => number
  private readonly throttleMs: number

  constructor(private deps: {
    cheap: () => Promise<LoginResult>
    full: () => Promise<LoginResult>
    now?: () => number
    throttleMs?: number
  }) {
    super()
    this.now = deps.now ?? Date.now
    this.throttleMs = deps.throttleMs ?? 20_000
  }

  get status(): ClaudeStatus { return { ...this.current } }

  /** True while `auth status` is not trusted (an auth error was seen): only the full probe counts then. */
  get isSuspect(): boolean { return this.suspect }

  /** Applies a result. `full` results also decide whether `auth status` can be trusted. */
  report(result: LoginResult, mode: Mode): void {
    if (mode === 'full') this.suspect = result === false
    const state = STATE[String(result)] ?? 'unknown'
    if (state === this.current.state) return
    this.current = { state }
    this.emit('status', this.status)
  }

  /** A build ended with an auth error: show logged out and verify with the full probe next time. */
  markAuthFailed(): void { this.report(false, 'full') }

  /** Lets the next focus re-check run at once (the user just went to the terminal to log in). */
  resetThrottle(): void { this.lastCheckAt = -Infinity }

  /** Runs a check (`run` overrides the configured check for this mode) and applies its result. */
  check(mode: Mode, run?: () => Promise<LoginResult>): Promise<LoginResult> {
    this.lastCheckAt = this.now()
    if (mode === 'cheap' && this.suspect) mode = 'full'
    if (mode === 'full') return this.runFull(run ?? this.deps.full)
    if (run) return this.runCheap(run)
    this.cheapInFlight ??= this.runCheap(this.deps.cheap).finally(() => { this.cheapInFlight = null })
    return this.cheapInFlight
  }

  /** Window regained focus: cheap re-check, at most once per throttle window. */
  async onFocus(): Promise<void> {
    if (this.now() - this.lastCheckAt < this.throttleMs) return
    await this.check('cheap')
  }

  private async runCheap(run: () => Promise<LoginResult>): Promise<LoginResult> {
    const r = await run().catch((): LoginResult => 'unknown')
    if (this.fullRunning === 0 && !this.suspect) this.report(r, 'cheap')
    return r
  }

  private async runFull(run: () => Promise<LoginResult>): Promise<LoginResult> {
    this.fullRunning++
    try {
      const r = await run().catch((): LoginResult => 'unknown')
      this.report(r, 'full')
      return r
    } finally { this.fullRunning-- }
  }
}

export interface LaunchCommand { cmd: string; args: string[]; windowsVerbatimArguments?: boolean }

/** POSIX shell single quoting. */
const shQuote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`
/** AppleScript string literal body. */
const asEscape = (s: string): string => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
/** Characters cmd.exe would interpret even in our command line; such a path is refused instead of escaped. */
const CMD_UNSAFE = /["%!^&|<>]/

/**
 * Command that opens the OS terminal running Claude Code's own login (`claude auth login`, falling back to
 * an interactive `claude` where the user can type /login). Null when no terminal can be opened.
 */
export function loginCommand(platform: NodeJS.Platform, claude: string, opts: { linuxTerminal?: string | null } = {}): LaunchCommand | null {
  if (!claude) return null
  if (platform === 'darwin') {
    const q = shQuote(claude)
    return {
      cmd: 'osascript',
      args: ['-e', `tell application "Terminal" to do script "${asEscape(`${q} auth login || ${q}`)}"`, '-e', 'tell application "Terminal" to activate'],
    }
  }
  if (platform === 'win32') {
    if (CMD_UNSAFE.test(claude)) return null
    // Verbatim: Node must not re-quote `""` (start's window title) or the quoted path.
    return { cmd: 'cmd.exe', args: ['/c', 'start', '""', 'cmd', '/k', `"${claude}"`, 'auth', 'login'], windowsVerbatimArguments: true }
  }
  if (!opts.linuxTerminal) return null
  const q = shQuote(claude)
  return { cmd: opts.linuxTerminal, args: ['-e', 'sh', '-c', `${q} auth login || ${q}`] }
}

/** Absolute path of an executable `name` on PATH (POSIX), or null. */
export async function findOnPath(name: string, env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  for (const dir of (env['PATH'] ?? '').split(delimiter).filter(Boolean)) {
    const p = join(dir, name)
    try { await access(p, constants.X_OK); return p } catch { /* next */ }
  }
  return null
}

/** Starts the terminal detached; resolves once it was spawned (osascript: once it ran), or failed to. */
export function launchDetached(c: LaunchCommand): Promise<{ ok: true } | { ok: false; reason: string }> {
  return new Promise(resolve => {
    let child
    try {
      child = spawn(c.cmd, c.args, { detached: true, stdio: 'ignore', windowsVerbatimArguments: c.windowsVerbatimArguments })
    } catch { resolve({ ok: false, reason: 'open_failed' }); return }
    child.once('error', () => resolve({ ok: false, reason: 'open_failed' }))
    // osascript returns quickly; its exit code tells whether Terminal could be controlled (automation permission).
    if (c.cmd === 'osascript') child.once('exit', code => resolve(code === 0 ? { ok: true } : { ok: false, reason: 'open_failed' }))
    else child.once('spawn', () => { child.unref(); resolve({ ok: true }) })
  })
}
