import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compareVersions, parseRelease, pickAsset, RELEASES_API, Updater, type UpdaterDeps } from '../../src/main/update'

const BASE = 'https://github.com/guykru/Demo-Studio/releases/download/v0.2.0/'
const body = Buffer.from('installer-bytes-'.repeat(1000))
const sha = createHash('sha256').update(body).digest('hex')
const release = (o: Record<string, unknown> = {}) => ({
  tag_name: 'v0.2.0', html_url: 'https://github.com/guykru/Demo-Studio/releases/tag/v0.2.0', draft: false, prerelease: false,
  assets: [
    { name: 'Demo.Studio-0.2.0-arm64.dmg', browser_download_url: BASE + 'Demo.Studio-0.2.0-arm64.dmg', size: body.length, digest: `sha256:${sha}` },
    { name: 'Demo.Studio-0.2.0-x64.dmg', browser_download_url: BASE + 'Demo.Studio-0.2.0-x64.dmg', size: body.length },
    { name: 'Demo.Studio.Setup.0.2.0.exe', browser_download_url: BASE + 'Demo.Studio.Setup.0.2.0.exe', size: body.length, digest: `sha256:${sha}` },
  ], ...o,
})

describe('compareVersions', () => {
  it('compares numerically, ignoring v and suffixes', () => {
    expect(compareVersions('0.10.0', '0.9.9')).toBeGreaterThan(0)
    expect(compareVersions('v0.1.0', '0.1.0')).toBe(0)
    expect(compareVersions('0.1', '0.1.0')).toBe(0)
    expect(compareVersions('1.0.0-beta', '1.0.1')).toBeLessThan(0)
  })
})

describe('pickAsset / parseRelease', () => {
  it('picks the installer for the platform and chip', () => {
    const a = release().assets
    expect(pickAsset(a, 'darwin', 'arm64')?.name).toBe('Demo.Studio-0.2.0-arm64.dmg')
    expect(pickAsset(a, 'darwin', 'x64')?.name).toBe('Demo.Studio-0.2.0-x64.dmg')
    expect(pickAsset(a, 'win32', 'x64')?.name).toBe('Demo.Studio.Setup.0.2.0.exe')
    expect(pickAsset(a, 'linux', 'x64')).toBeNull()
  })
  it('reads version, page and checksum', () => {
    const r = parseRelease(release(), 'win32', 'x64')!
    expect(r).toMatchObject({ version: '0.2.0', asset: { size: body.length, sha256: sha } })
  })
  it('ignores drafts, pre-releases, nonsense and assets hosted anywhere else', () => {
    expect(parseRelease(release({ draft: true }), 'win32', 'x64')).toBeNull()
    expect(parseRelease(release({ prerelease: true }), 'win32', 'x64')).toBeNull()
    expect(parseRelease({ tag_name: 'nightly' }, 'win32', 'x64')).toBeNull()
    expect(parseRelease(null, 'win32', 'x64')).toBeNull()
    const foreign = release({ assets: [{ name: 'Setup.exe', browser_download_url: 'https://evil.test/Setup.exe', size: 1 }] })
    expect(parseRelease(foreign, 'win32', 'x64')!.asset).toBeNull()
  })
})

describe('Updater', () => {
  let dir: string
  let deps: UpdaterDeps & { open: ReturnType<typeof vi.fn>; quit: ReturnType<typeof vi.fn> }
  const fetchFor = (rel: unknown, file: Buffer = body, status = 200) => vi.fn(async (url: string) => {
    if (url === RELEASES_API) return new Response(JSON.stringify(rel), { status })
    return new Response(new Uint8Array(file), { status: 200 })
  }) as unknown as typeof fetch
  const mk = (o: Partial<UpdaterDeps> = {}) => {
    deps = {
      current: '0.1.0', platform: 'win32', arch: 'x64', fetch: fetchFor(release()), downloadsDir: dir,
      open: vi.fn(async () => undefined), isBusy: () => false, quit: vi.fn(), ...o,
    } as typeof deps
    return new Updater(deps)
  }
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'upd-')) })

  it('finds a newer release and tells the listeners', async () => {
    const u = mk(); const seen: string[] = []
    u.on('status', s => seen.push(s.state))
    expect(await u.check()).toMatchObject({ state: 'available', latest: '0.2.0', current: '0.1.0', downloadable: true })
    expect(seen).toEqual(['checking', 'available'])
  })
  it('nothing to do when the release is the same or older, or none exists yet', async () => {
    expect(await mk({ current: '0.2.0' }).check()).toMatchObject({ state: 'none' })
    expect(await mk({ current: '0.3.0' }).check()).toMatchObject({ state: 'none' })
    expect(await mk({ fetch: fetchFor({ message: 'Not Found' }, body, 404) }).check()).toMatchObject({ state: 'none' })
  })
  it('a failed check is an error status, never a throw', async () => {
    const u = mk({ fetch: vi.fn(async () => { throw new Error('offline') }) as unknown as typeof fetch })
    expect(await u.check()).toMatchObject({ state: 'error', error: 'check_failed' })
    expect(await u.install()).toEqual({ ok: false, reason: 'no_update' })
  })
  it('downloads, verifies and opens the installer; Windows then quits the app', async () => {
    const u = mk(); await u.check()
    expect(await u.install()).toEqual({ ok: true })
    const file = join(dir, 'Demo.Studio.Setup.0.2.0.exe')
    expect((await readFile(file)).equals(body)).toBe(true)
    expect(deps.open).toHaveBeenCalledWith(file)
    expect(deps.quit).toHaveBeenCalledTimes(1)
    expect(u.status).toMatchObject({ state: 'ready', file })
  })
  it('macOS opens the disk image and keeps the app running', async () => {
    const u = mk({ platform: 'darwin', arch: 'arm64' }); await u.check()
    expect(await u.install()).toEqual({ ok: true })
    expect(deps.open).toHaveBeenCalledWith(join(dir, 'Demo.Studio-0.2.0-arm64.dmg'))
    expect(deps.quit).not.toHaveBeenCalled()
  })
  it('refuses a download whose checksum or size is wrong and leaves no file behind', async () => {
    const u = mk({ fetch: fetchFor(release(), Buffer.from('x'.repeat(body.length))) }); await u.check()
    expect(await u.install()).toEqual({ ok: false, reason: 'download_failed' })
    expect(u.status).toMatchObject({ state: 'error', error: 'verify_failed' })
    expect(deps.open).not.toHaveBeenCalled()
    expect(await readdir(dir)).toEqual([])
    const short = mk({ fetch: fetchFor(release(), Buffer.from('short')) }); await short.check()
    expect(await short.install()).toEqual({ ok: false, reason: 'download_failed' })
    expect(await readdir(dir)).toEqual([])
  })
  it('refuses an installer that GitHub lists without a checksum', async () => {
    const rel = release() as { assets: Array<{ digest?: string }> }
    for (const a of rel.assets) delete a.digest
    const u = mk({ fetch: fetchFor(rel, body) }); await u.check()
    expect(await u.install()).toEqual({ ok: false, reason: 'download_failed' })
    expect(u.status).toMatchObject({ state: 'error', error: 'verify_failed' })
    expect(deps.open).not.toHaveBeenCalled()
    expect(await readdir(dir)).toEqual([])
  })
  it('does not update while a demo is being built', async () => {
    const u = mk({ isBusy: () => true }); await u.check()
    expect(await u.install()).toEqual({ ok: false, reason: 'busy' })
    expect(u.status.state).toBe('available')
  })
  it('a release without an installer for this computer is not downloadable', async () => {
    const u = mk({ platform: 'linux' })
    expect(await u.check()).toMatchObject({ state: 'available', downloadable: false })
    expect(await u.install()).toEqual({ ok: false, reason: 'no_installer' })
  })
})
