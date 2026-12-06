import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { mkdtemp, mkdir, writeFile, chmod } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findClaude, checkEnvironment, supportsPermissionPrompts, detectCaps, probeLogin } from '../../src/main/env/check'
import { resolveRuntime, ensureChromium, hasChromium } from '../../src/main/env/runtime'
import type { ExecOpts } from '../../src/main/env/exec'
import { buildEnv } from '../../src/main/runner/workdir'
import { exeName, nodeExecutable, prepareNodeExecutables } from '../helpers/fake-exe'

let base: string, bin: string
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'env-')); bin = join(base, 'bin'); await mkdir(bin)
})
beforeAll(prepareNodeExecutables, 120_000)
/** What the fake claude prints for `--version` and for the login probe; `hang` keeps the probe running for 5 s. */
interface FakeSpec { version?: string; probe?: string; hang?: boolean }
/** A really spawnable fake claude (claude.exe on Windows, where production accepts nothing else). */
async function fakeClaude(spec: FakeSpec) {
  const script = join(base, 'fake-claude.mjs')
  await writeFile(script, `const s = ${JSON.stringify(spec)}
if (process.argv[2] === '--version') { if (s.version !== undefined) console.log(s.version) }
else if (s.hang) setTimeout(() => {}, 5000)
else if (s.probe !== undefined) console.log(s.probe)
`)
  return nodeExecutable(bin, 'claude', script)
}
/** The fake is a native program of this host, so the lookup runs with the host's platform rules. */
const plat: NodeJS.Platform = process.platform === 'win32' ? 'win32' : 'linux'
const env = () => ({ PATH: bin })
const nohome = () => join(base, 'home')

describe('findClaude', () => {
  it('reports missing claude', async () => {
    expect(await findClaude({ env: env(), platform: 'linux', home: nohome() })).toBeNull()
    const r = await checkEnvironment({ runtime: {}, findOpts: { env: env(), platform: 'linux', home: nohome() } })
    expect(r.claude.path).toBeNull()
  })
  it('finds claude in ~/.local/bin fallback', async () => {
    const home = join(base, 'home'); await mkdir(join(home, '.local', 'bin'), { recursive: true })
    const p = join(home, '.local', 'bin', 'claude'); await writeFile(p, '#!/bin/sh\n'); await chmod(p, 0o755)
    expect(await findClaude({ env: { PATH: '' }, platform: 'linux', home })).toBe(p)
  })
  // Exec bits only exist on POSIX filesystems; on win32 findClaude only accepts claude.exe (counterpart below).
  it.skipIf(process.platform === 'win32')('requires executable bit on posix', async () => {
    await writeFile(join(bin, 'claude'), 'x'); await chmod(join(bin, 'claude'), 0o644)
    expect(await findClaude({ env: env(), platform: 'linux', home: nohome() })).toBeNull()
  })
  it('ignores a claude without .exe on win32', async () => {
    await writeFile(join(bin, 'claude'), '#!/bin/sh\n'); await chmod(join(bin, 'claude'), 0o755)
    expect(await findClaude({ env: { PATH: bin }, platform: 'win32', home: nohome() })).toBeNull()
  })
  it('ignores claude.cmd on win32', async () => {
    await writeFile(join(bin, 'claude.cmd'), '@echo')
    const o = { env: { PATH: bin }, platform: 'win32' as const, home: nohome() }
    expect(await findClaude(o)).toBeNull()
    const r = await checkEnvironment({ runtime: {}, findOpts: o })
    expect(r.claude).toMatchObject({ path: null, cmdOnly: true })
  })
  it('accepts claude.exe on win32', async () => {
    await writeFile(join(bin, 'claude.exe'), 'x')
    expect(await findClaude({ env: { PATH: bin }, platform: 'win32', home: nohome() })).toBe(join(bin, 'claude.exe'))
  })
})

describe('checkEnvironment', () => {
  type CheckOpts = Parameters<typeof checkEnvironment>[0]
  const run = (p: string, extra: Partial<CheckOpts> = {}) => checkEnvironment({
    runtime: { electron: process.execPath }, findOpts: { env: env(), platform: plat, home: nohome() }, claudePath: p, ...extra,
  })
  const okJson = '{"is_error":false,"result":"OK"}'
  it('reports version', async () => {
    const p = await fakeClaude({ version: '2.1.0 (Claude Code)', probe: '{"result":"OK","is_error":false}' })
    const r = await run(p)
    expect(r.claude.version).toBe('2.1.0 (Claude Code)')
  })
  it('loggedIn false on auth error json', async () => {
    const p = await fakeClaude({ version: '1.0', probe: '{"is_error":true,"result":"Invalid API key · Please run /login"}' })
    expect((await run(p)).claude.loggedIn).toBe(false)
  })
  it('loggedIn false when the probe prints a non-JSON OAuth error', async () => {
    const p = await fakeClaude({ version: '1.0', probe: 'Failed to authenticate: OAuth session expired and could not be refreshed' })
    expect((await run(p)).claude.loggedIn).toBe(false)
  })
  it('loggedIn true on ok json', async () => {
    const p = await fakeClaude({ version: '1.0', probe: okJson })
    expect((await run(p)).claude.loggedIn).toBe(true)
  })
  it('loggedIn unknown on garbage', async () => {
    const p = await fakeClaude({ version: '1.0', probe: 'nope' })
    expect((await run(p)).claude.loggedIn).toBe('unknown')
  })
  it('reports chromium/python/ffmpeg booleans', async () => {
    const p = await fakeClaude({ version: '1.0', probe: '1.0' })
    const r = await run(p, { runtime: { python: process.execPath, ffmpeg: join(base, 'nope'), browsersPath: join(base, 'nobrowsers') } })
    expect(r).toMatchObject({ python: true, ffmpeg: false, chromium: false })
  })
  it('chromium true when browsersPath has a complete install', async () => {
    const p = await fakeClaude({ version: '1.0', probe: '1.0' })
    const bp = join(base, 'browsers'); await mkdir(join(bp, 'chromium-1200'), { recursive: true })
    await writeFile(join(bp, 'chromium-1200', 'INSTALLATION_COMPLETE'), '')
    expect((await run(p, { runtime: { browsersPath: bp } })).chromium).toBe(true)
  })
  it('chromium false when install is interrupted (no marker)', async () => {
    const p = await fakeClaude({ version: '1.0', probe: '1.0' })
    const bp = join(base, 'browsers'); await mkdir(join(bp, 'chromium-1200'), { recursive: true })
    expect((await run(p, { runtime: { browsersPath: bp } })).chromium).toBe(false)
  })
  it('reports path null for a non-existent claude and does not probe', async () => {
    let called = false
    const r = await run(join(base, 'missing', 'claude'), { exec: async () => { called = true; return { code: 0 } } })
    expect(r.claude.path).toBeNull(); expect(called).toBe(false)
  })
  // POSIX-only like 'requires executable bit on posix'; win32 rejects a missing .exe via findClaude instead.
  it.skipIf(process.platform === 'win32')('reports path null for a non-executable claude', async () => {
    const p = join(bin, 'claude'); await writeFile(p, '#!/bin/sh\n'); await chmod(p, 0o644)
    let called = false
    const r = await run(p, { exec: async () => { called = true; return { code: 0 } } })
    expect(r.claude.path).toBeNull(); expect(called).toBe(false)
  })
  it('loggedIn unknown when the probe times out', async () => {
    const p = await fakeClaude({ version: '1.0', hang: true })
    const r = await run(p, { probeTimeoutMs: 200 })
    expect(r.claude.version).toBe('1.0'); expect(r.claude.loggedIn).toBe('unknown')
  })
  it('finds claude via PATH without explicit claudePath', async () => {
    await fakeClaude({ version: '3.0', probe: '{"is_error":false,"result":"OK"}' })
    const r = await checkEnvironment({ runtime: {}, findOpts: { env: env(), platform: plat, home: nohome() } })
    expect(r.claude).toMatchObject({ path: join(bin, exeName('claude')), version: '3.0', loggedIn: true })
  })
  it('spawn env has a single PATH key, replaced by the override', async () => {
    const p = await fakeClaude({})
    const seen: NodeJS.ProcessEnv[] = []
    await run(p, { findOpts: { env: { Path: bin }, platform: 'linux', home: nohome() }, exec: async (_c, _a, o: ExecOpts) => { seen.push(o.env ?? {}); return { code: 0 } } })
    const keys = Object.keys(seen[0]).filter(k => k.toLowerCase() === 'path')
    expect(keys).toHaveLength(1); expect(seen[0][keys[0]]).toBe(bin)
  })
})

describe('resolveRuntime', () => {
  it('resolveRuntime dev paths', () => {
    const rt = resolveRuntime({ isPackaged: false, resourcesPath: '/res', appPath: '/app', userData: '/ud', execPath: '/e/electron', platform: 'linux', claude: '/c/claude', env: { PATH: '' } })
    expect(rt).toMatchObject({ claude: '/c/claude', electron: '/e/electron', nodePath: join('/app', 'node_modules'), browsersPath: join('/ud', 'browsers') })
    expect(rt.chromium).toBeUndefined()
  })
  it('packaged python from resources', async () => {
    const res = join(base, 'res'); await mkdir(join(res, 'python', 'bin'), { recursive: true })
    await writeFile(join(res, 'python', 'bin', 'python3'), '')
    const rt = resolveRuntime({ isPackaged: true, resourcesPath: res, appPath: '/app', userData: '/ud', execPath: '/e', platform: 'linux', claude: '/c', env: { PATH: '' } })
    expect(rt.python).toBe(join(res, 'python', 'bin', 'python3'))
    expect(rt.nodePath).toBe(join(res, 'app.asar.unpacked', 'node_modules'))
  })
  it('python falls back to PATH', async () => {
    await writeFile(join(bin, 'python3'), '')
    const rt = resolveRuntime({ isPackaged: false, resourcesPath: '/r', appPath: '/a', userData: '/u', execPath: '/e', platform: 'linux', claude: '/c', env: { PATH: bin } })
    expect(rt.python).toBe(join(bin, 'python3'))
  })
})

describe('hasChromium', () => {
  it('false for missing/undefined dir', async () => {
    expect(await hasChromium(undefined)).toBe(false)
    expect(await hasChromium(join(base, 'nope'))).toBe(false)
  })
  it('requires INSTALLATION_COMPLETE in a chromium-* dir', async () => {
    await mkdir(join(base, 'b', 'chromium-1'), { recursive: true })
    await mkdir(join(base, 'b', 'ffmpeg-2'), { recursive: true }); await writeFile(join(base, 'b', 'ffmpeg-2', 'INSTALLATION_COMPLETE'), '')
    expect(await hasChromium(join(base, 'b'))).toBe(false)
    await writeFile(join(base, 'b', 'chromium-1', 'INSTALLATION_COMPLETE'), '')
    expect(await hasChromium(join(base, 'b'))).toBe(true)
  })
})

describe('ensureChromium', () => {
  it('returns existing dir without installing', async () => {
    await mkdir(join(base, 'browsers', 'chromium-1234'), { recursive: true })
    await writeFile(join(base, 'browsers', 'chromium-1234', 'INSTALLATION_COMPLETE'), '')
    let called = false
    const dir = await ensureChromium({ userData: base, runtime: { claude: 'c', electron: 'e', nodePath: '/n' }, exec: async () => { called = true; return { code: 0 } } })
    expect(dir).toBe(join(base, 'browsers')); expect(called).toBe(false)
  })
  it('installs via electron run-as-node and reports progress', async () => {
    const seen: string[] = []; let call: any
    const dir = await ensureChromium({
      userData: base, runtime: { claude: 'c', electron: '/e', nodePath: '/n' }, onProgress: l => seen.push(l),
      exec: async (cmd, args, o) => { call = { cmd, args, o }; o.onLine?.('Downloading 10%'); return { code: 0 } },
    })
    expect(dir).toBe(join(base, 'browsers'))
    expect(call.cmd).toBe('/e'); expect(call.args).toEqual([join('/n', 'playwright-core', 'cli.js'), 'install', 'chromium'])
    expect(call.o.env).toMatchObject({ ELECTRON_RUN_AS_NODE: '1', PLAYWRIGHT_BROWSERS_PATH: join(base, 'browsers') })
    expect(seen).toEqual(['Downloading 10%'])
  })
  it('re-installs when chromium dir lacks the completion marker', async () => {
    await mkdir(join(base, 'browsers', 'chromium-1234'), { recursive: true })
    let called = false
    await ensureChromium({ userData: base, runtime: { claude: 'c', electron: 'e', nodePath: '/n' }, exec: async () => { called = true; return { code: 0 } } })
    expect(called).toBe(true)
  })
  it('passes a 15 minute timeout and rejects when it fires', async () => {
    let t: number | undefined
    await expect(ensureChromium({ userData: base, runtime: { claude: 'c', electron: 'e', nodePath: '/n' },
      exec: async (_c, _a, o) => { t = o.timeoutMs; return { code: null, timedOut: true } } })).rejects.toThrow('chromium_install_failed')
    expect(t).toBe(15 * 60_000)
  })
  it('ensureChromium rejects on non-zero exit', async () => {
    await expect(ensureChromium({ userData: base, runtime: { claude: 'c', electron: 'e', nodePath: '/n' }, exec: async () => ({ code: 1 }) }))
      .rejects.toThrow('chromium_install_failed')
  })
})

describe('buildEnv browsersPath', () => {
  it('sets PLAYWRIGHT_BROWSERS_PATH when present', () => {
    expect(buildEnv('/w', { claude: 'c', electron: 'e', browsersPath: '/b' }, {}).PLAYWRIGHT_BROWSERS_PATH).toBe('/b')
    expect(buildEnv('/w', { claude: 'c', electron: 'e' }, {}).PLAYWRIGHT_BROWSERS_PATH).toBeUndefined()
  })
})

describe('supportsPermissionPrompts', () => {
  const fake = (code: number | null, stdout: string) => async () => ({ code, stdout })
  it('true when help lists the flag (Claude Code v2.1.259+)', async () => {
    expect(await supportsPermissionPrompts('claude', fake(0, '  --permission-prompts <who>  Set who answers...\n'))).toBe(true)
  })
  it('false for an older claude whose help lacks it', async () => {
    expect(await supportsPermissionPrompts('claude', fake(0, '  --permission-mode <mode>\n  --permission-prompt-tool <tool>\n'))).toBe(false)
  })
  it('false when help fails or no claude', async () => {
    expect(await supportsPermissionPrompts('claude', fake(1, '--permission-prompts'))).toBe(false)
    expect(await supportsPermissionPrompts('', fake(0, '--permission-prompts'))).toBe(false)
  })
})

describe('detectCaps', () => {
  const help = '  --permission-prompts <target>  Who answers\n\nCommands:\n  auth       Manage authentication\n'
  it('reads both capabilities from one --help call', async () => {
    const calls: string[][] = []
    const exec = async (_c: string, args: string[]) => { calls.push(args); return { code: 0, stdout: help } }
    expect(await detectCaps('claude', exec)).toEqual({ permissionPrompts: true, authStatus: true })
    expect(calls).toEqual([['--help']])
  })
  it('nothing for an old claude, a failing help or no claude', async () => {
    expect(await detectCaps('claude', async () => ({ code: 0, stdout: '  --permission-mode <mode>\n' }))).toEqual({ permissionPrompts: false, authStatus: false })
    expect(await detectCaps('claude', async () => ({ code: 1, stdout: help }))).toEqual({ permissionPrompts: false, authStatus: false })
    expect(await detectCaps('', async () => ({ code: 0, stdout: help }))).toEqual({ permissionPrompts: false, authStatus: false })
  })
})

describe('login check choice', () => {
  it('probeLogin runs in the given folder, with the build model and without MCP servers', async () => {
    let seen: { args: string[]; opts: ExecOpts } | undefined
    const exec = async (_c: string, args: string[], opts: ExecOpts) => { seen = { args, opts }; return { code: 0, stdout: '{"type":"result","is_error":false,"result":"OK"}' } }
    expect(await probeLogin('claude', exec, {}, 1000, '/data')).toBe(true)
    expect(seen!.opts.cwd).toBe('/data')
    expect(seen!.args).toEqual(expect.arrayContaining(['--model', 'sonnet', '--strict-mcp-config']))
  })
  it('checkEnvironment uses the given login check instead of the -p probe', async () => {
    const calls: string[][] = []
    const exec = async (_c: string, args: string[]) => { calls.push(args); return { code: 0, stdout: '9.9.9 (fake)\n' } }
    const r = await checkEnvironment({ runtime: {}, claudePath: process.execPath, exec, login: async () => true })
    expect(r.claude).toMatchObject({ loggedIn: true, version: '9.9.9 (fake)' })
    expect(calls).toEqual([['--version']])
  })
})
