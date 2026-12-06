import { isAbsolute, join } from 'node:path'
import type { ClaudeStatus, DemoMeta, EnvStatus, Job, JobInput, Result, Settings, UpdateStatus } from '../shared/types'
import { UUID_RE } from './library/store'
import { validateSource } from './queue/source'
import type { JobQueue } from './queue/queue'

export interface IpcDeps {
  queue: JobQueue
  library: {
    list(): Promise<DemoMeta[]>
    get(id: string): Promise<{ meta: DemoMeta; reportMd: string; history: unknown[] }>
    exportHtml(id: string, target: string): Promise<void>
  }
  metrics: { summary(): Promise<{ demos: number; medianMinutes: number }> }
  settings: { get(): Promise<Settings>; set(s: Partial<Settings>): Promise<Settings> }
  /**
   * Re-checks claude and login; resumes a paused queue when claude is found and not logged out.
   * `full` runs the real `-p` probe (explicit re-check); otherwise the cheap `claude auth status` is enough.
   */
  checkEnv(full: boolean): Promise<EnvStatus>
  ensureChromium(): Promise<unknown>
  libraryRoot(): string
  /** Resolves to the chosen path, or undefined when the user cancelled. */
  showSaveDialog(defaultName: string): Promise<string | undefined>
  openPath(path: string): Promise<string>
  /** Opens the demo with this id (validated) in the presentation window. */
  present(demoId: string): void
  /** Start the next waiting job if the queue is not paused. Must NOT clear a needs_login/paused_limit pause (checkEnv does that). */
  pump(): void
  /** Cancel the job currently executing in the runner (kills the claude process). */
  cancelRunning(): void
  /** Deletes the working folders of jobs that were removed from the history (best effort). */
  removeWorkdirs(jobIds: string[]): Promise<void>
  /** Folder picker (openDirectory + createDirectory). Resolves to an absolute path, or undefined when cancelled. */
  pickDirectory(): Promise<string | undefined>
  /** Open a URL in the system browser. Only called with validated http(s) URLs. */
  openExternal(url: string): Promise<unknown>
  /** Current Claude Code login status (main's LoginMonitor). */
  loginStatus(): ClaudeStatus
  /** Opens the OS terminal running Claude Code's own login. Takes no input from the renderer. */
  openLogin(): Promise<Result>
  /** App update: status, check against the public releases, download and open the installer. */
  update: { status(): UpdateStatus; check(): Promise<UpdateStatus>; install(): Promise<Result> }
}

export type Handler = (arg?: unknown, arg2?: unknown) => Promise<unknown>
export interface IpcMainLike { handle(channel: string, fn: (event: unknown, ...args: unknown[]) => unknown): void }

const AUDIENCES = ['kunde', 'intern', 'schulung']
const fail = (reason: string): { ok: false; reason: string } => ({ ok: false, reason })

export function safeFileName(title: string): string {
  // eslint-disable-next-line no-control-regex
  const s = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^[\s.]+|[\s.]+$/g, '')
  return s.slice(0, 120) || 'demo'
}

function validateInput(raw: unknown): { ok: true; input: JobInput } | { ok: false; reason: string } {
  if (!raw || typeof raw !== 'object') return fail('bad_input')
  const r = raw as Record<string, unknown>
  const src = r['source'] as { kind?: unknown; url?: unknown; path?: unknown } | undefined
  if (!src || typeof src !== 'object') return fail('not_url')
  const text = src.kind === 'url' ? src.url : src.kind === 'file' ? src.path : undefined
  if (typeof text !== 'string') return fail('not_url')
  const v = validateSource(text)
  if (!v.ok) return fail(v.reason)
  if (v.source.kind !== src.kind) return fail('not_url')
  // The language goes into the prompt as one line: a short plain name or code only.
  if (typeof r['language'] !== 'string' || !/^[\p{L}][\p{L} -]{0,39}$/u.test(r['language'])) return fail('bad_language')
  if (typeof r['audience'] !== 'string' || !AUDIENCES.includes(r['audience'])) return fail('bad_audience')
  const input: JobInput = { source: v.source, language: r['language'], audience: r['audience'] as JobInput['audience'] }
  if (typeof r['note'] === 'string' && r['note']) input.note = r['note'].slice(0, 2000)
  if (r['reviseDemoId'] !== undefined) {
    if (typeof r['reviseDemoId'] !== 'string' || !UUID_RE.test(r['reviseDemoId'])) return fail('bad_id')
    input.reviseDemoId = r['reviseDemoId']
    if (typeof r['reviseText'] === 'string') input.reviseText = r['reviseText'].slice(0, 5000)
  }
  return { ok: true, input }
}

export function createHandlers(d: IpcDeps): Record<string, Handler> {
  const idOf = (x: unknown): string | null => (typeof x === 'string' && UUID_RE.test(x) ? x : null)
  const withDemo = async (x: unknown): Promise<{ ok: true; id: string; meta: DemoMeta } | { ok: false; reason: string }> => {
    const id = idOf(x)
    if (!id) return fail('bad_id')
    try { return { ok: true, id, meta: (await d.library.get(id)).meta } } catch { return fail('not_found') }
  }

  return {
    'env:check': async (full) => d.checkEnv(full === true),
    'env:status': async () => d.loginStatus(),
    // Arguments from the renderer are ignored on purpose: main decides what runs (the found claude binary).
    'env:openLogin': async () => {
      try { return await d.openLogin() } catch (e) { console.error('openLogin', e); return fail('open_failed') }
    },
    'env:ensureChromium': async () => {
      try { await d.ensureChromium(); return { ok: true } } catch (e) { return fail(e instanceof Error ? e.message : 'chromium_install_failed') }
    },
    'jobs:list': async () => d.queue.visible(),
    'jobs:add': async (raw) => {
      const v = validateInput(raw)
      if (!v.ok) return v
      return { ok: true, job: d.queue.add(v.input) }
    },
    'jobs:cancel': async (id) => {
      if (typeof id === 'string') {
        const wasRunning = d.queue.list().some(j => j.id === id && j.state === 'running')
        d.queue.cancel(id)
        if (wasRunning) d.cancelRunning()
      }
      return { ok: true }
    },
    'jobs:retry': async (id) => {
      if (typeof id === 'string') d.queue.retry(id)
      // A login/limit/no-claude pause only ends after a fresh environment check (which resumes the queue when OK).
      const { reason } = d.queue.pauseState()
      if (reason && reason !== 'quit') {
        try { await d.checkEnv(true) } catch (e) { console.error('env check on retry', e) }
      }
      d.pump()
      return { ok: true }
    },
    'jobs:clearFinished': async () => {
      const { cleared, removed } = d.queue.clearFinished()
      try { await d.removeWorkdirs(removed.map(j => j.id).filter(id => UUID_RE.test(id))) } catch (e) { console.error('removeWorkdirs', e) }
      return { ok: true, removed: cleared }
    },
    'queue:state': async () => d.queue.pauseState(),
    'library:list': async () => d.library.list(),
    'library:get': async (x) => {
      const r = await withDemo(x)
      if (!r.ok) return r
      return { ok: true, ...(await d.library.get(r.id)) }
    },
    'library:exportHtml': async (x) => {
      const r = await withDemo(x)
      if (!r.ok) return r
      const target = await d.showSaveDialog(`${safeFileName(r.meta.title)}.html`)
      if (!target) return { ok: true }
      await d.library.exportHtml(r.id, target)
      return { ok: true, path: target }
    },
    'library:present': async (x) => {
      const r = await withDemo(x)
      if (!r.ok) return r
      d.present(r.id)
      return { ok: true }
    },
    'library:openFolder': async (x) => {
      const r = await withDemo(x)
      if (!r.ok) return r
      const err = await d.openPath(join(d.libraryRoot(), r.id))
      return err ? fail('open_failed') : { ok: true }
    },
    'library:revise': async (x, text) => {
      const r = await withDemo(x)
      if (!r.ok) return r
      if (typeof text !== 'string' || !text.trim()) return fail('empty_text')
      const { meta } = r
      let source: JobInput['source'] | undefined
      if (meta.sourceUrl) {
        const v = validateSource(meta.sourceUrl)
        if (v.ok) source = v.source
      }
      // The latest job that produced (or revised) this demo.
      const origin = d.queue.list().reverse().find(j => j.demoId === r.id)
      // File-sourced demos carry no sourceUrl: reuse the source of the job that produced the demo.
      source ??= origin?.input.source
      if (!source) return fail('no_source')
      const job = d.queue.add({
        source, language: meta.language, audience: meta.audience, reviseDemoId: r.id, reviseText: text.trim().slice(0, 5000),
      })
      // Resume only where the session lives: Claude Code keeps sessions per directory, so the revise
      // runs in the original workdir. Without it, a fresh run revises the copied demo.html instead.
      if (origin) {
        d.queue.update(job.id, { workdirOf: origin.workdirOf ?? origin.id, ...(meta.sessionId ? { sessionId: meta.sessionId } : {}) })
      }
      d.pump()
      const fresh: Job = d.queue.list().find(j => j.id === job.id) ?? job
      return { ok: true, job: fresh }
    },
    'app:openExternal': async (url) => {
      if (typeof url !== 'string') return fail('bad_url')
      let u: URL
      try { u = new URL(url) } catch { return fail('bad_url') }
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return fail('bad_url')
      try { await d.openExternal(u.href) } catch { return fail('open_failed') }
      return { ok: true }
    },
    'settings:get': async () => d.settings.get(),
    'settings:set': async (s) => {
      const patch = (s && typeof s === 'object' ? s : {}) as Partial<Settings>
      if (patch.libraryRoot !== undefined && (typeof patch.libraryRoot !== 'string' || !isAbsolute(patch.libraryRoot))) throw new Error('bad_path')
      return d.settings.set(patch)
    },
    'settings:pickLibraryRoot': async () => {
      const path = await d.pickDirectory()
      if (!path || !isAbsolute(path)) return fail('cancelled')
      await d.settings.set({ libraryRoot: path })
      return { ok: true, path }
    },
    'metrics:summary': async () => d.metrics.summary(),
    // No arguments on purpose: what is downloaded is decided in main from the release list alone.
    'update:status': async () => d.update.status(),
    'update:check': async () => d.update.check(),
    'update:install': async () => {
      try { return await d.update.install() } catch (e) { console.error('update', e); return fail('download_failed') }
    },
  }
}

export function registerIpc(ipc: Pick<IpcMainLike, 'handle'>, d: IpcDeps): void {
  for (const [channel, fn] of Object.entries(createHandlers(d))) {
    ipc.handle(channel, (_e, a, b) => fn(a, b))
  }
}

export type { Result }
