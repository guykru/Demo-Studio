import { access, stat, constants } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import { homedir } from 'node:os'
import type { RuntimePaths } from '../runner/runtime-types'
import type { EnvStatus } from '../../shared/types'
export type { EnvStatus }
import { defaultExec, type Exec } from './exec'
import { hasChromium } from './runtime'
import { AUTH_RE } from '../runner/stream'

export interface FindOpts { env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; home?: string }

async function isFile(p: string): Promise<boolean> {
  try { return (await stat(p)).isFile() } catch { return false }
}
async function isExec(p: string, platform: NodeJS.Platform): Promise<boolean> {
  if (!(await isFile(p))) return false
  if (platform === 'win32') return true
  try { await access(p, constants.X_OK); return true } catch { return false }
}

function candidates(o: FindOpts): { dirs: string[]; direct: string[]; win: boolean } {
  const env = o.env ?? process.env, platform = o.platform ?? process.platform
  const win = platform === 'win32'
  const pk = Object.keys(env).find(k => k.toLowerCase() === 'path') ?? 'PATH'
  const sep = win ? ';' : delimiter
  const dirs = (env[pk] ?? '').split(sep).map(s => s.trim().replace(/^"|"$/g, '')).filter(Boolean)
  const home = o.home ?? (win ? env.USERPROFILE : undefined) ?? homedir()
  const direct = win
    ? [join(home, '.local', 'bin', 'claude.exe')]
    : [join(home, '.local', 'bin', 'claude'), join(home, '.claude', 'local', 'claude')]
  return { dirs, direct, win }
}

async function search(o: FindOpts): Promise<{ path: string | null; cmdOnly: boolean }> {
  const platform = o.platform ?? process.platform
  const { dirs, direct, win } = candidates(o)
  let cmdOnly = false
  for (const d of dirs) {
    if (win) {
      const exe = join(d, 'claude.exe')
      if (await isExec(exe, platform)) return { path: exe, cmdOnly: false }
      for (const ext of ['.cmd', '.ps1', '.bat']) if (await isFile(join(d, 'claude' + ext))) cmdOnly = true
    } else {
      const p = join(d, 'claude')
      if (await isExec(p, platform)) return { path: p, cmdOnly: false }
    }
  }
  for (const p of direct) if (await isExec(p, platform)) return { path: p, cmdOnly: false }
  return { path: null, cmdOnly }
}

/** Finds a natively spawnable claude binary (shell:false). On win32 only claude.exe counts. */
export async function findClaude(opts: FindOpts = {}): Promise<string | null> {
  return (await search(opts)).path
}
/** Tells whether only a claude.cmd/.ps1 wrapper was found on win32 (cannot be spawned without a shell). */
export async function findClaudeDiagnostics(opts: FindOpts = {}): Promise<{ path: string | null; cmdOnly: boolean }> {
  return search(opts)
}


const PROBE_TIMEOUT_MS = 60_000

export async function checkEnvironment(opts: {
  runtime: Partial<RuntimePaths>
  exec?: Exec
  findOpts?: FindOpts
  /** Skip the lookup and use this binary. */
  claudePath?: string
  probeTimeoutMs?: number
}): Promise<EnvStatus> {
  const exec = opts.exec ?? defaultExec
  const rt = opts.runtime
  let path: string | null = opts.claudePath ?? rt.claude ?? null
  let cmdOnly = false
  if (!path) { const f = await search(opts.findOpts ?? {}); path = f.path; cmdOnly = f.cmdOnly }
  if (path && !(await isExec(path, opts.findOpts?.platform ?? process.platform))) path = null
  const exists = async (p?: string) => !!p && (await isFile(p))
  const out: EnvStatus = {
    claude: { path, loggedIn: 'unknown' },
    chromium: await hasChromium(rt.browsersPath),
    python: await exists(rt.python),
    ffmpeg: await exists(rt.ffmpeg),
  }
  if (cmdOnly) out.claude.cmdOnly = true
  if (!path) return out
  const env: NodeJS.ProcessEnv = { ...process.env }
  const override = opts.findOpts?.env
  const overKey = override && Object.keys(override).find(k => k.toLowerCase() === 'path')
  if (override && overKey) {
    for (const k of Object.keys(env)) if (k.toLowerCase() === 'path') delete env[k]
    env[overKey] = override[overKey]
  }
  const v = await exec(path, ['--version'], { env, timeoutMs: 15_000 })
  const line = v.stdout?.split(/\r?\n/).find(l => l.trim())
  if (v.code === 0 && line) out.claude.version = line.trim()
  out.claude.loggedIn = await probeLogin(path, exec, env, opts.probeTimeoutMs)
  return out
}

/**
 * Full login probe: a one-turn `claude -p` request. Slow and makes a tiny request, but it is the only check
 * that catches an expired OAuth session that `claude auth status` may still report as logged in.
 */
export async function probeLogin(claude: string, exec: Exec = defaultExec, env: NodeJS.ProcessEnv = process.env,
  timeoutMs = PROBE_TIMEOUT_MS): Promise<boolean | 'unknown'> {
  const lines: string[] = []
  const p = await exec(claude, ['-p', 'Antworte nur mit OK', '--output-format', 'json', '--max-turns', '1'],
    { env, timeoutMs, onLine: l => { lines.push(l) } })
  return p.timedOut ? 'unknown' : parseLogin(p.stdout ?? '', lines.join('\n'))
}

function parseLogin(stdout: string, allOutput = ''): boolean | 'unknown' {
  let j: unknown
  try { j = JSON.parse(stdout.trim()) } catch { return AUTH_RE.test(allOutput || stdout) ? false : 'unknown' }
  if (Array.isArray(j)) j = j.find(x => x && typeof x === 'object' && (x as { type?: string }).type === 'result') ?? j[j.length - 1]
  if (!j || typeof j !== 'object') return 'unknown'
  const r = j as { is_error?: boolean; result?: unknown }
  if (r.is_error) return AUTH_RE.test(String(r.result ?? '')) ? false : 'unknown'
  return r.is_error === false ? true : 'unknown'
}

/** True when the installed claude lists `--permission-prompts` in its help (Claude Code v2.1.259+). */
export async function supportsPermissionPrompts(claude: string, exec: Exec = defaultExec, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  if (!claude) return false
  const r = await exec(claude, ['--help'], { env, timeoutMs: 15_000 })
  return r.code === 0 && /--permission-prompts\b/.test(r.stdout ?? '')
}
