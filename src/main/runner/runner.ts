import { EventEmitter } from 'node:events'
import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import type { Job, JobState, Stage } from '../../shared/types'
import type { JobQueue } from '../queue/queue'
import type { LibraryStore } from '../library/store'
import { buildClaudeArgs } from './args'
import { mapResult, parseStreamLine, type StreamEvent } from './stream'
import { buildEnv, prepareWorkdir } from './workdir'
import type { RuntimePaths } from './runtime-types'

export type { RuntimePaths } from './runtime-types'
export { prepareWorkdir, buildEnv } from './workdir'

export interface RunnerOptions {
  queue: JobQueue
  library: LibraryStore
  runtime: RuntimePaths
  skillDir: string
  jobsRoot: string
  libraryRoot: string
  spawn?: typeof nodeSpawn
  pollMs?: number
  killGraceMs?: number
  platform?: NodeJS.Platform
  exec?: (cmd: string, args: string[]) => void
}

const STAGES: Stage[] = ['video', 'facts', 'build', 'test', 'done']
const trimErr = (s: string) => s.trim().slice(0, 500)

export class ClaudeRunner extends EventEmitter {
  private current: { job: Job; child?: ChildProcess; cancelled: boolean; killTimer?: NodeJS.Timeout; forced?: boolean } | null = null

  constructor(private opts: RunnerOptions) { super() }

  get isBusy(): boolean { return this.current !== null }

  start(job: Job): void {
    if (this.current) throw new Error('busy')
    const run = { job, cancelled: false } as NonNullable<ClaudeRunner['current']>
    this.current = run
    void this.run(run).catch(e => this.finish(run, 'failed', trimErr(e instanceof Error ? e.message : String(e))))
  }

  private get platform(): NodeJS.Platform { return this.opts.platform ?? process.platform }

  cancel(): void {
    const run = this.current
    if (!run || run.cancelled) return
    run.cancelled = true
    const pid = run.child?.pid
    if (!run.child || pid === undefined) { void this.finish(run, 'cancelled'); return }
    if (this.platform === 'win32') this.taskkill(pid, false)
    else this.signalGroup(pid, 'SIGINT')
    run.killTimer = setTimeout(() => this.forceKill(run, pid), this.opts.killGraceMs ?? 10_000)
  }

  private signalGroup(pid: number, sig: NodeJS.Signals): void {
    try { process.kill(-pid, sig) } catch { /* already gone (ESRCH) */ }
  }

  private taskkill(pid: number, force: boolean): void {
    const args = ['/pid', String(pid), '/T', ...(force ? ['/F'] : [])]
    try {
      if (this.opts.exec) this.opts.exec('taskkill', args)
      else (this.opts.spawn ?? nodeSpawn)('taskkill', args, { windowsHide: true, stdio: 'ignore' })
    } catch { /* ignore */ }
  }

  /** Forced tree kill; runs at most once per run. */
  private forceKill(run: NonNullable<ClaudeRunner['current']>, pid: number): void {
    if (run.forced) return
    run.forced = true
    if (run.killTimer) clearTimeout(run.killTimer)
    if (this.platform === 'win32') this.taskkill(pid, true)
    else this.signalGroup(pid, 'SIGKILL')
  }

  private async run(run: NonNullable<ClaudeRunner['current']>): Promise<void> {
    const { queue, runtime } = this.opts
    const id = run.job.id
    queue.update(id, { state: 'running', startedAt: new Date().toISOString() })
    const job = queue.list().find(j => j.id === id) ?? run.job
    run.job = job
    const wd = await prepareWorkdir(job, this.opts.skillDir, this.opts.jobsRoot, runtime, this.opts.libraryRoot)
    if (run.cancelled) return void this.finish(run, 'cancelled')
    const sp = this.opts.spawn ?? nodeSpawn
    const child = sp(runtime.claude, buildClaudeArgs(job), {
      cwd: wd, env: buildEnv(wd, runtime, process.env), shell: false,
      detached: this.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    })
    run.child = child
    const events: StreamEvent[] = []
    let stderr = ''
    child.stderr?.on('data', (d: Buffer) => { stderr = (stderr + d.toString()).slice(-2000) })
    const rl = createInterface({ input: child.stdout! })
    rl.on('line', line => {
      const ev = parseStreamLine(line)
      if (!ev) return
      events.push(ev)
      if (ev.type === 'init') queue.update(id, { sessionId: ev.sessionId })
    })
    let lastStatus = ''
    const poll = async () => {
      try {
        const s = JSON.parse(await readFile(join(wd, 'status.json'), 'utf8')) as { stage?: string; detail?: string }
        const key = `${s.stage}|${s.detail}`
        if (key === lastStatus || !STAGES.includes(s.stage as Stage)) return
        lastStatus = key
        const detail = typeof s.detail === 'string' ? s.detail.slice(0, 200) : undefined
        queue.update(id, { stage: s.stage as Stage, detail })
        this.emit('progress', id, s.stage, detail)
      } catch { /* not written yet or partial */ }
    }
    const timer = setInterval(() => void poll(), this.opts.pollMs ?? 2000)
    const closed = await new Promise<{ code: number | null; err?: Error }>(res => {
      child.once('error', err => res({ code: null, err }))
      child.once('close', code => res({ code }))
    })
    clearInterval(timer)
    if (run.cancelled && child.pid !== undefined) this.forceKill(run, child.pid)
    if (run.killTimer) clearTimeout(run.killTimer)
    await poll()
    if (run.cancelled) return void this.finish(run, 'cancelled')
    if (closed.err) return void this.finish(run, 'failed', trimErr(closed.err.message))

    const state = mapResult(events)
    const result = [...events].reverse().find((e): e is Extract<StreamEvent, { type: 'result' }> => e.type === 'result')
    const text = trimErr(result?.text || stderr || `claude beendet (Code ${closed.code})`)
    if (state !== 'done') return void this.finish(run, state, text)
    try {
      const fresh = queue.list().find(j => j.id === id) ?? job
      const meta = await this.opts.library.importFromWorkdir(wd, { ...fresh, endedAt: new Date().toISOString() })
      await this.finish(run, 'done', undefined, meta.id)
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e)
      await this.finish(run, 'failed', m === 'tests_failed' ? 'Tests der Demo nicht bestanden' : m === 'no_demo' ? 'Keine Demo erzeugt' : trimErr(m))
    }
  }

  private async finish(run: NonNullable<ClaudeRunner['current']>, state: JobState, error?: string, demoId?: string): Promise<void> {
    if (this.current !== run) return
    this.current = null
    if (run.killTimer) clearTimeout(run.killTimer)
    this.opts.queue.update(run.job.id, {
      state, endedAt: new Date().toISOString(),
      ...(error ? { error } : {}), ...(demoId ? { demoId } : {}),
    })
    this.emit('finished', run.job.id, state, error)
  }
}
