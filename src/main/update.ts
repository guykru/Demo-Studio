import { EventEmitter } from 'node:events'
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { UpdateStatus } from '../shared/types'

/**
 * App updates from the public GitHub releases of this repository. The app only reads the release list and
 * downloads the installer for this platform; it sends nothing but the request itself. The packages are not
 * signed, so there is no silent self-update: the downloaded installer is opened and the user finishes it
 * (Windows: the setup replaces the app; macOS: drag the new app into Programme).
 */
export const RELEASES_API = 'https://api.github.com/repos/guykru/Demo-Studio/releases/latest'
/** Installers are only ever downloaded from this repository's release assets. */
const ASSET_PREFIX = 'https://github.com/guykru/Demo-Studio/releases/download/'

export interface ReleaseAsset { name: string; url: string; size: number; sha256?: string }
export interface Release { version: string; pageUrl: string; asset: ReleaseAsset | null }

/** Compares dotted versions ("0.10.1" > "0.9"); a leading "v" and any "-suffix" are ignored. <0, 0 or >0. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string): number[] => v.trim().replace(/^v/i, '').split(/[-+]/)[0].split('.').map(n => Number.parseInt(n, 10) || 0)
  const x = parts(a), y = parts(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d) return d
  }
  return 0
}

/** The installer for this platform among a release's asset names (GitHub turns spaces into dots). */
export function pickAsset<T extends { name: string }>(assets: T[], platform: NodeJS.Platform, arch: string): T | null {
  if (platform === 'darwin') return assets.find(a => new RegExp(`-${arch === 'arm64' ? 'arm64' : 'x64'}\\.dmg$`, 'i').test(a.name)) ?? null
  if (platform === 'win32') return assets.find(a => /\.exe$/i.test(a.name)) ?? null
  return null
}

/** Reads GitHub's "latest release" answer. Null when it is not a usable release. */
export function parseRelease(json: unknown, platform: NodeJS.Platform, arch: string): Release | null {
  if (!json || typeof json !== 'object') return null
  const r = json as { tag_name?: unknown; html_url?: unknown; draft?: unknown; prerelease?: unknown; assets?: unknown }
  if (typeof r.tag_name !== 'string' || !/^v?\d+(\.\d+)*/.test(r.tag_name) || r.draft === true || r.prerelease === true) return null
  const assets = (Array.isArray(r.assets) ? r.assets : []).flatMap((a: unknown): ReleaseAsset[] => {
    const x = a as { name?: unknown; browser_download_url?: unknown; size?: unknown; digest?: unknown } | null
    if (!x || typeof x.name !== 'string' || typeof x.browser_download_url !== 'string' || !x.browser_download_url.startsWith(ASSET_PREFIX)) return []
    const sha = typeof x.digest === 'string' ? /^sha256:([0-9a-f]{64})$/i.exec(x.digest)?.[1].toLowerCase() : undefined
    return [{ name: x.name, url: x.browser_download_url, size: typeof x.size === 'number' ? x.size : 0, ...(sha ? { sha256: sha } : {}) }]
  })
  const pageUrl = typeof r.html_url === 'string' && r.html_url.startsWith('https://github.com/') ? r.html_url : 'https://github.com/guykru/Demo-Studio/releases'
  return { version: r.tag_name.replace(/^v/i, ''), pageUrl, asset: pickAsset(assets, platform, arch) }
}

/** File name without any path part or characters a file system rejects. */
const safeName = (n: string): string => n.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '') || 'DemoStudio-Update'

export interface UpdaterDeps {
  current: string
  platform: NodeJS.Platform
  arch: string
  fetch: typeof fetch
  /** Folder the installer is saved to (the user's Downloads). */
  downloadsDir: string
  /** Opens the downloaded installer (Windows: starts the setup; macOS: mounts the disk image). */
  open(path: string): Promise<void>
  /** True while a demo is being built: an update would interrupt it. */
  isBusy(): boolean
  /** Called after the Windows setup was started: the app has to close so the setup can replace it. */
  quit(): void
}

export class Updater extends EventEmitter {
  private current: UpdateStatus
  private release: Release | null = null
  private working = false

  constructor(private d: UpdaterDeps) {
    super()
    this.current = { state: 'idle', current: d.current }
  }

  get status(): UpdateStatus { return { ...this.current } }

  private set(patch: Partial<UpdateStatus>): UpdateStatus {
    this.current = { ...this.current, ...patch }
    this.emit('status', this.status)
    return this.status
  }

  /** Asks GitHub for the latest release. Never throws: a failed check leaves `error` in the status. */
  async check(): Promise<UpdateStatus> {
    if (this.working) return this.status
    this.working = true
    this.set({ state: 'checking', error: undefined })
    try {
      const res = await this.d.fetch(RELEASES_API, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'DemoStudio' } })
      if (res.status === 404) { this.release = null; return this.set({ state: 'none' }) } // no release published yet
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const rel = parseRelease(await res.json(), this.d.platform, this.d.arch)
      if (!rel || compareVersions(rel.version, this.d.current) <= 0) { this.release = null; return this.set({ state: 'none', latest: rel?.version }) }
      this.release = rel
      return this.set({ state: 'available', latest: rel.version, pageUrl: rel.pageUrl, downloadable: !!rel.asset })
    } catch (e) {
      return this.set({ state: 'error', error: 'check_failed', detail: e instanceof Error ? e.message : String(e) })
    } finally { this.working = false }
  }

  /** Downloads the installer of the found release, verifies it and opens it. */
  async install(): Promise<{ ok: true } | { ok: false; reason: string }> {
    const rel = this.release
    if (!rel) return { ok: false, reason: 'no_update' }
    if (!rel.asset) return { ok: false, reason: 'no_installer' }
    if (this.working) return { ok: false, reason: 'in_progress' }
    if (this.d.isBusy()) return { ok: false, reason: 'busy' }
    this.working = true
    const asset = rel.asset
    const target = join(this.d.downloadsDir, safeName(asset.name))
    const part = `${target}.part`
    try {
      this.set({ state: 'downloading', progress: 0, error: undefined })
      await mkdir(this.d.downloadsDir, { recursive: true })
      const res = await this.d.fetch(asset.url, { headers: { 'user-agent': 'DemoStudio' }, redirect: 'follow' })
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
      const hash = createHash('sha256')
      const out = createWriteStream(part)
      let got = 0, shown = -1
      try {
        const reader = res.body.getReader()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          hash.update(value); got += value.byteLength
          if (!out.write(value)) await new Promise<void>(r => out.once('drain', () => r()))
          const pct = asset.size ? Math.min(99, Math.floor((got / asset.size) * 100)) : 0
          if (pct !== shown) { shown = pct; this.set({ progress: pct }) }
        }
      } finally {
        await new Promise<void>((res2, rej) => { out.once('error', rej); out.end(() => res2()) })
      }
      if (asset.size && got !== asset.size) throw new Error('size_mismatch')
      // The installers are not signed: GitHub's SHA-256 of the asset is the only integrity check, so it is required.
      if (!asset.sha256 || hash.digest('hex') !== asset.sha256) throw new Error('checksum_mismatch')
      await rm(target, { force: true })
      await rename(part, target)
      if ((await stat(target)).size !== got) throw new Error('size_mismatch')
      await this.d.open(target)
      this.set({ state: 'ready', progress: 100, file: target })
      if (this.d.platform === 'win32') this.d.quit()
      return { ok: true }
    } catch (e) {
      await rm(part, { force: true }).catch(() => undefined)
      const detail = e instanceof Error ? e.message : String(e)
      this.set({ state: 'error', error: /mismatch/.test(detail) ? 'verify_failed' : 'download_failed', detail })
      return { ok: false, reason: 'download_failed' }
    } finally { this.working = false }
  }
}
