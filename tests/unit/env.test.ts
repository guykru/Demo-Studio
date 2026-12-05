import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtemp, mkdir, writeFile, chmod } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findClaude, checkEnvironment } from '../../src/main/env/check'
import { resolveRuntime, ensureChromium, hasChromium } from '../../src/main/env/runtime'
import type { ExecOpts } from '../../src/main/env/exec'
import { buildEnv } from '../../src/main/runner/workdir'

let base: string, bin: string
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'env-')); bin = join(base, 'bin'); await mkdir(bin)
})
async function fakeClaude(body: string, name = 'claude') {
  const p = join(bin, name)
  await writeFile(p, `#!/bin/sh\n${body}\n`); await chmod(p, 0o755); return p
}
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
  it('requires executable bit on posix', async () => {
    await writeFile(join(bin, 'claude'), 'x'); await chmod(join(bin, 'claude'), 0o644)
    expect(await findClaude({ env: env(), platform: 'linux', home: nohome() })).toBeNull()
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
    runtime: { electron: process.execPath }, findOpts: { env: env(), platform: 'linux', home: nohome() }, claudePath: p, ...extra,
  })
  it('reports version', async () => {
    const p = await fakeClaude(`if [ "$1" = "--version" ]; then echo "2.1.0 (Claude Code)"; else echo '{"result":"OK","is_error":false}'; fi`)
    const r = await run(p)
    expect(r.claude.version).toBe('2.1.0 (Claude Code)')
  })
  it('loggedIn false on auth error json', async () => {
    const p = await fakeClaude(`if [ "$1" = "--version" ]; then echo 1.0; else echo '{"is_error":true,"result":"Invalid API key · Please run /login"}'; fi`)
    expect((await run(p)).claude.loggedIn).toBe(false)
  })
  it('loggedIn true on ok json', async () => {
    const p = await fakeClaude(`if [ "$1" = "--version" ]; then echo 1.0; else echo '{"is_error":false,"result":"OK"}'; fi`)
    expect((await run(p)).claude.loggedIn).toBe(true)
  })
  it('loggedIn unknown on garbage', async () => {
    const p = await fakeClaude(`if [ "$1" = "--version" ]; then echo 1.0; else echo nope; fi`)
    expect((await run(p)).claude.loggedIn).toBe('unknown')
  })
  it('reports chromium/python/ffmpeg booleans', async () => {
    const p = await fakeClaude(`echo 1.0`)
    const r = await run(p, { runtime: { python: process.execPath, ffmpeg: join(base, 'nope'), browsersPath: join(base, 'nobrowsers') } })
    expect(r).toMatchObject({ python: true, ffmpeg: false, chromium: false })
  })
  it('chromium true when browsersPath has a complete install', async () => {
    const p = await fakeClaude(`echo 1.0`)
    const bp = join(base, 'browsers'); await mkdir(join(bp, 'chromium-1200'), { recursive: true })
    await writeFile(join(bp, 'chromium-1200', 'INSTALLATION_COMPLETE'), '')
    expect((await run(p, { runtime: { browsersPath: bp } })).chromium).toBe(true)
  })
  it('chromium false when install is interrupted (no marker)', async () => {
    const p = await fakeClaude(`echo 1.0`)
    const bp = join(base, 'browsers'); await mkdir(join(bp, 'chromium-1200'), { recursive: true })
    expect((await run(p, { runtime: { browsersPath: bp } })).chromium).toBe(false)
  })
  it('reports path null for a non-existent claude and does not probe', async () => {
    let called = false
    const r = await run(join(base, 'missing', 'claude'), { exec: async () => { called = true; return { code: 0 } } })
    expect(r.claude.path).toBeNull(); expect(called).toBe(false)
  })
  it('reports path null for a non-executable claude', async () => {
    const p = join(bin, 'claude'); await writeFile(p, '#!/bin/sh\n'); await chmod(p, 0o644)
    let called = false
    const r = await run(p, { exec: async () => { called = true; return { code: 0 } } })
    expect(r.claude.path).toBeNull(); expect(called).toBe(false)
  })
  it('loggedIn unknown when the probe times out', async () => {
    const p = await fakeClaude(`if [ "$1" = "--version" ]; then echo 1.0; else exec /bin/sleep 5; fi`)
    const r = await run(p, { probeTimeoutMs: 200 })
    expect(r.claude.version).toBe('1.0'); expect(r.claude.loggedIn).toBe('unknown')
  })
  it('finds claude via PATH without explicit claudePath', async () => {
    await fakeClaude(`if [ "$1" = "--version" ]; then echo 3.0; else echo '{"is_error":false,"result":"OK"}'; fi`)
    const r = await checkEnvironment({ runtime: {}, findOpts: { env: env(), platform: 'linux', home: nohome() } })
    expect(r.claude).toMatchObject({ path: join(bin, 'claude'), version: '3.0', loggedIn: true })
  })
  it('spawn env has a single PATH key, replaced by the override', async () => {
    const p = await fakeClaude('')
    const seen: NodeJS.ProcessEnv[] = []
    await run(p, { findOpts: { env: { Path: bin }, platform: 'linux', home: nohome() }, exec: async (_c, _a, o: ExecOpts) => { seen.push(o.env ?? {}); return { code: 0 } } })
    const keys = Object.keys(seen[0]).filter(k => k.toLowerCase() === 'path')
    expect(keys).toHaveLength(1); expect(seen[0][keys[0]]).toBe(bin)
  })
})

describe('resolveRuntime', () => {
  it('resolveRuntime dev paths', () => {
    const rt = resolveRuntime({ isPackaged: false, resourcesPath: '/res', appPath: '/app', userData: '/ud', execPath: '/e/electron', platform: 'linux', claude: '/c/claude', env: { PATH: '' } })
    expect(rt).toMatchObject({ claude: '/c/claude', electron: '/e/electron', nodePath: '/app/node_modules', browsersPath: '/ud/browsers' })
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
    await fakeClaude('', 'python3')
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
