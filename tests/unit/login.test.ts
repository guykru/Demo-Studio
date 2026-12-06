import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Exec, ExecResult } from '../../src/main/env/exec'
import { cheapLoginCheck, LoginMonitor, loginCommand, parseAuthStatus, supportsAuthStatus } from '../../src/main/env/login'
import { nodeExecutable, prepareNodeExecutables } from '../helpers/fake-exe'

const HELP_WITH_AUTH = `Usage: claude [options] [command] [prompt]

Commands:
  agents [options]   Manage agents
  auth               Manage authentication
  doctor             Check the health of your Claude Code auto-updater
`
const HELP_OLD = `Usage: claude [options] [command] [prompt]

Commands:
  doctor             Check the health of your Claude Code auto-updater
  mcp                Configure and manage MCP servers
`

describe('parseAuthStatus', () => {
  it('reads loggedIn from the JSON output', () => {
    expect(parseAuthStatus({ code: 0, stdout: '{"loggedIn":true,"authMethod":"claude.ai"}' })).toBe(true)
    expect(parseAuthStatus({ code: 1, stdout: '{"loggedIn":false}' })).toBe(false)
  })
  it('falls back to the exit code (0 logged in, 1 not) without JSON', () => {
    expect(parseAuthStatus({ code: 0, stdout: 'Logged in' })).toBe(true)
    expect(parseAuthStatus({ code: 1, stdout: '' })).toBe(false)
  })
  it('is unknown on timeout, spawn failure or other exit codes', () => {
    expect(parseAuthStatus({ code: null, timedOut: true })).toBe('unknown')
    expect(parseAuthStatus({ code: null })).toBe('unknown')
    expect(parseAuthStatus({ code: 2, stdout: 'boom' })).toBe('unknown')
  })
})

describe('supportsAuthStatus', () => {
  it('true when the help lists the auth command', async () => {
    const exec: Exec = async () => ({ code: 0, stdout: HELP_WITH_AUTH })
    expect(await supportsAuthStatus('/c', exec)).toBe(true)
  })
  it('false for an older claude without it, or a failing help', async () => {
    expect(await supportsAuthStatus('/c', async () => ({ code: 0, stdout: HELP_OLD }))).toBe(false)
    expect(await supportsAuthStatus('/c', async () => ({ code: 1, stdout: HELP_WITH_AUTH }))).toBe(false)
    expect(await supportsAuthStatus('', async () => ({ code: 0, stdout: HELP_WITH_AUTH }))).toBe(false)
  })
})

describe('cheapLoginCheck', () => {
  const calls: string[][] = []
  const execWith = (r: ExecResult): Exec => async (_c, args) => { calls.push(args); return r }
  beforeEach(() => { calls.length = 0 })

  it('uses `claude auth status` when supported and never the -p probe', async () => {
    const probe = vi.fn(async () => true as const)
    const r = await cheapLoginCheck({ claude: '/c', authStatus: true, exec: execWith({ code: 1, stdout: '{"loggedIn":false}' }), probe })
    expect(r).toBe(false)
    expect(calls).toEqual([['auth', 'status']])
    expect(probe).not.toHaveBeenCalled()
  })
  it('falls back to the -p probe on an older claude', async () => {
    const probe = vi.fn(async () => false as const)
    const r = await cheapLoginCheck({ claude: '/c', authStatus: false, exec: execWith({ code: 0 }), probe })
    expect(r).toBe(false)
    expect(calls).toEqual([])
    expect(probe).toHaveBeenCalledTimes(1)
  })
  it('falls back to the probe when auth status errors as an unknown command', async () => {
    const probe = vi.fn(async () => true as const)
    const r = await cheapLoginCheck({ claude: '/c', authStatus: true, exec: execWith({ code: 1, stdout: "error: unknown command 'auth'" }), probe })
    expect(r).toBe(true)
    expect(probe).toHaveBeenCalledTimes(1)
  })
  it('falls back to the probe when the unknown-command complaint is on stderr', async () => {
    const probe = vi.fn(async () => true as const)
    const exec: Exec = async (_c, _a, o) => { o.onLine?.("error: unknown command 'auth'"); return { code: 1, stdout: '' } }
    expect(await cheapLoginCheck({ claude: '/c', authStatus: true, exec, probe })).toBe(true)
    expect(probe).toHaveBeenCalledTimes(1)
  })
  it('reports missing without a claude binary', async () => {
    expect(await cheapLoginCheck({ claude: '', authStatus: true, exec: execWith({ code: 0 }), probe: async () => true })).toBe('missing')
  })
})

describe('cheapLoginCheck with a real spawned fake claude', () => {
  let bin: string
  beforeAll(prepareNodeExecutables, 120_000)
  beforeEach(async () => { bin = join(await mkdtemp(join(tmpdir(), 'login-')), 'bin'); await mkdir(bin) })
  it('reads exit code and JSON from `auth status`', async () => {
    const script = join(bin, 'fake.mjs')
    await writeFile(script, `if (process.argv[2] === 'auth' && process.argv[3] === 'status') { console.log('{"loggedIn":false}'); process.exit(1) }\nprocess.exit(3)\n`)
    const claude = await nodeExecutable(bin, 'claude', script)
    expect(await cheapLoginCheck({ claude, authStatus: true, probe: async () => true })).toBe(false)
  })
})

describe('LoginMonitor', () => {
  function make(o: { cheap?: () => Promise<boolean | 'unknown' | 'missing'>; full?: () => Promise<boolean | 'unknown' | 'missing'> } = {}) {
    let t = 1_000_000
    const cheap = vi.fn(o.cheap ?? (async () => true as const))
    const full = vi.fn(o.full ?? (async () => true as const))
    const m = new LoginMonitor({ cheap, full, now: () => t, throttleMs: 20_000 })
    const states: string[] = []
    m.on('status', (s: { state: string }) => states.push(s.state))
    return { m, cheap, full, states, advance: (ms: number) => { t += ms } }
  }

  it('starts as checking and maps results to states', async () => {
    const { m, states } = make({ cheap: async () => false })
    expect(m.status).toEqual({ state: 'checking' })
    await m.check('cheap')
    expect(m.status).toEqual({ state: 'logged_out' })
    m.report('missing', 'full'); m.report('unknown', 'full'); m.report(true, 'full')
    expect(states).toEqual(['logged_out', 'missing', 'unknown', 'logged_in'])
  })
  it('does not emit when the state is unchanged', async () => {
    const { m, states } = make()
    await m.check('cheap'); await m.check('cheap')
    expect(states).toEqual(['logged_in'])
  })
  it('throttles focus re-checks to one per 20 s', async () => {
    const { m, cheap, advance } = make()
    await m.onFocus()
    await m.onFocus()
    expect(cheap).toHaveBeenCalledTimes(1)
    advance(19_000); await m.onFocus()
    expect(cheap).toHaveBeenCalledTimes(1)
    advance(1_000); await m.onFocus()
    expect(cheap).toHaveBeenCalledTimes(2)
  })
  it('a login attempt lifts the throttle for the next focus', async () => {
    const { m, cheap } = make()
    await m.onFocus()
    m.resetThrottle()
    await m.onFocus()
    expect(cheap).toHaveBeenCalledTimes(2)
  })
  it('shares one in-flight cheap check', async () => {
    let release!: () => void
    const { m, cheap } = make({ cheap: () => new Promise(r => { release = () => r(true) }) })
    const a = m.check('cheap'), b = m.check('cheap')
    release()
    expect(await a).toBe(true); expect(await b).toBe(true)
    expect(cheap).toHaveBeenCalledTimes(1)
  })
  it('after the full probe found an expired session, cheap checks escalate to the full probe', async () => {
    // `auth status` can still say "logged in" while the OAuth session is expired.
    let fullResult: boolean = false
    const { m, cheap, full } = make({ cheap: async () => true, full: async () => fullResult })
    await m.check('full')
    expect(m.status.state).toBe('logged_out')
    expect(await m.check('cheap')).toBe(false)
    expect(cheap).not.toHaveBeenCalled()
    fullResult = true
    expect(await m.check('cheap')).toBe(true)
    expect(m.status.state).toBe('logged_in')
    await m.check('cheap')
    expect(cheap).toHaveBeenCalledTimes(1)
    expect(full).toHaveBeenCalledTimes(3)
  })
  it('a build that failed with an auth error marks the session as suspect', async () => {
    const { m, cheap, full } = make({ cheap: async () => true, full: async () => false })
    await m.check('cheap')
    m.markAuthFailed()
    expect(m.status.state).toBe('logged_out')
    expect(await m.check('cheap')).toBe(false)
    expect(cheap).toHaveBeenCalledTimes(1)
    expect(full).toHaveBeenCalledTimes(1)
  })
  it('a cheap result never overrides a full probe that is still running', async () => {
    let releaseFull!: () => void
    const { m } = make({ cheap: async () => true, full: () => new Promise(r => { releaseFull = () => r(false) }) })
    const f = m.check('full')
    await m.check('cheap')
    expect(m.status.state).toBe('checking')
    releaseFull(); await f
    expect(m.status.state).toBe('logged_out')
  })
  it('a failing check yields unknown instead of throwing', async () => {
    const { m } = make({ cheap: async () => { throw new Error('spawn') } })
    expect(await m.check('cheap')).toBe('unknown')
    expect(m.status.state).toBe('unknown')
  })
})

describe('loginCommand', () => {
  it('macOS: Terminal runs Claude Code\'s own login, path quoted for the shell and AppleScript', () => {
    const c = loginCommand('darwin', '/Users/Jane Doe/.local/bin/claude')!
    expect(c.cmd).toBe('osascript')
    expect(c.args).toEqual([
      '-e', `tell application "Terminal" to do script "'/Users/Jane Doe/.local/bin/claude' auth login || '/Users/Jane Doe/.local/bin/claude'"`,
      '-e', 'tell application "Terminal" to activate',
    ])
  })
  it('macOS: escapes quotes and backslashes in the path', () => {
    const c = loginCommand('darwin', `/x/it's "q"\\/claude`)!
    const script = c.args[1]
    // shell: single quotes closed/escaped; AppleScript: " and \ escaped
    expect(script).toBe(`tell application "Terminal" to do script "'/x/it'\\\\''s \\"q\\"\\\\/claude' auth login || '/x/it'\\\\''s \\"q\\"\\\\/claude'"`)
  })
  it('Windows: new console window with cmd /k, path with spaces quoted, verbatim arguments', () => {
    const c = loginCommand('win32', 'C:\\Users\\Jane Doe\\.local\\bin\\claude.exe')!
    expect(c.cmd).toBe('cmd.exe')
    expect(c.args).toEqual(['/c', 'start', '""', 'cmd', '/k', '"C:\\Users\\Jane Doe\\.local\\bin\\claude.exe"', 'auth', 'login'])
    expect(c.windowsVerbatimArguments).toBe(true)
  })
  it('Windows: refuses a path with cmd metacharacters', () => {
    expect(loginCommand('win32', 'C:\\A&B\\claude.exe')).toBeNull()
    expect(loginCommand('win32', 'C:\\100%\\claude.exe')).toBeNull()
  })
  it('Linux: x-terminal-emulator when available, otherwise null', () => {
    const c = loginCommand('linux', '/home/j d/.local/bin/claude', { linuxTerminal: '/usr/bin/x-terminal-emulator' })!
    expect(c.cmd).toBe('/usr/bin/x-terminal-emulator')
    expect(c.args).toEqual(['-e', 'sh', '-c', `'/home/j d/.local/bin/claude' auth login || '/home/j d/.local/bin/claude'`])
    expect(loginCommand('linux', '/c', { linuxTerminal: null })).toBeNull()
  })
  it('null without a claude binary', () => {
    expect(loginCommand('darwin', '')).toBeNull()
  })
})
