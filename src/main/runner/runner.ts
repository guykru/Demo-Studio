import { EventEmitter } from 'node:events'
import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import type { Job, JobState, Stage } from '../../shared/types'
import type { JobQueue } from '../queue/queue'
import type { LibraryStore } from '../library/store'
import { advanceStageTimes, closeStageTimes } from '../../shared/stage-times'
import { buildClaudeArgs } from './args'
import { AUTH_RE, LIMIT_RE, mapResult, parseStreamLine, type StreamEvent } from './stream'
import { buildEnv, claudeLaunch, prepareWorkdir } from './workdir'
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
/** Claude Code's message when `--resume <id>` names a session it does not have (sessions are kept per directory). */
const SESSION_NOT_FOUND = /No conversation found/i
const resultText = (events: StreamEvent[]): string =>
  [...events].reverse().find((e): e is Extract<StreamEvent, { type: 'result' }> => e.type === 'result')?.text ?? ''

export class ClaudeRunner extends EventEmitter {
  private current: {
    job: Job; child?: ChildProcess; cancelled: boolean; cancelState?: 'cancelled' | 'interrupted'
    killTimer?: NodeJS.Timeout; forced?: boolean
  } | null = null

  constructor(private opts: RunnerOptions) { super() }

  get isBusy(): boolean { return this.current !== null }

  start(job: Job): void {
    if (this.current) throw new Error('busy')
    const run = { job, cancelled: false } as NonNullable<ClaudeRunner['current']>
    this.current = run
    void this.run(run).catch(e => this.finish(run, 'failed', trimErr(e instanceof Error ? e.message : String(e))))
  }

  private get platform(): NodeJS.Platform { return this.opts.platform ?? process.platform }

  /**
   * Stops the running job: interrupt first, forced tree kill after the grace period.
   * `interrupted` (app quit) keeps the job retryable; `cancelled` is a user cancel.
   */
  cancel(state: 'cancelled' | 'interrupted' = 'cancelled'): void {
    const run = this.current
    if (!run || run.cancelled) return
    run.cancelled = true
    run.cancelState = state
    const pid = run.child?.pid
    if (!run.child || pid === undefined) { void this.finish(run, state); return }
    // Windows has no interrupt for a windowless console child: `taskkill` without /F only posts WM_CLOSE,
    // which claude never sees, so the job would just hang for the whole grace period. Kill the tree at once.
    if (this.platform === 'win32') { this.killTree(run, pid); return }
    this.signalGroup(pid, 'SIGINT')
    run.killTimer = setTimeout(() => this.killTree(run, pid), this.opts.killGraceMs ?? 10_000)
  }

  /** Forced tree kill of the running child right now (used when quit cannot wait any longer). */
  forceKill(): void {
    const run = this.current
    const pid = run?.child?.pid
    if (run && pid !== undefined) this.killTree(run, pid)
  }

  private signalGroup(pid: number, sig: NodeJS.Signals): void {
    try { process.kill(-pid, sig) } catch { /* already gone (ESRCH) */ }
  }

  private taskkill(pid: number, force: boolean): void {
    const args = ['/pid', String(pid), '/T', ...(force ? ['/F'] : [])]
    try {
      if (this.opts.exec) this.opts.exec('taskkill', args)
      else {
        // Full path: PATH may not hold System32. An 'error' event without a listener would crash the app.
        const exe = join(process.env['SystemRoot'] ?? process.env['windir'] ?? 'C:\\Windows', 'System32', 'taskkill.exe')
        ;(this.opts.spawn ?? nodeSpawn)(exe, args, { windowsHide: true, stdio: 'ignore' })
          .on('error', e => console.error('taskkill', e))
      }
    } catch { /* ignore */ }
  }

  /** Forced tree kill; runs at most once per run. */
  private killTree(run: NonNullable<ClaudeRunner['current']>, pid: number): void {
    if (run.forced) return
    run.forced = true
    if (run.killTimer) clearTimeout(run.killTimer)
    if (this.platform === 'win32') this.taskkill(pid, true)
    else this.signalGroup(pid, 'SIGKILL')
  }

  private async run(run: NonNullable<ClaudeRunner['current']>): Promise<void> {
    const { queue, runtime } = this.opts
    const id = run.job.id
    queue.update(id, { state: 'running', startedAt: new Date().toISOString(), stageTimes: undefined })
    const job = queue.list().find(j => j.id === id) ?? run.job
    run.job = job
    const wd = await prepareWorkdir(job, this.opts.skillDir, this.opts.jobsRoot, runtime, this.opts.libraryRoot)
    if (run.cancelled) return void this.finish(run, run.cancelState ?? 'cancelled')
    let attempt = await this.attempt(run, wd)
    // Revise resumes the original session. If Claude Code no longer has it, run fresh in the same
    // workdir: the prompt plus the previous demo.html/report.md in output/ are enough to revise.
    if (!run.cancelled && !attempt.closed.err && run.job.sessionId && run.job.input.reviseDemoId
      && mapResult(attempt.events) !== 'done' && SESSION_NOT_FOUND.test(attempt.stderr + resultText(attempt.events))) {
      queue.update(id, { sessionId: undefined })
      run.job = queue.list().find(j => j.id === id) ?? { ...run.job, sessionId: undefined }
      attempt = await this.attempt(run, wd)
    }
    const { events, stderr, closed } = attempt
    if (run.cancelled) return void this.finish(run, run.cancelState ?? 'cancelled')
    if (closed.err) return void this.finish(run, 'failed', trimErr(closed.err.message))

    const state = mapResult(events, stderr)
    const result = [...events].reverse().find((e): e is Extract<StreamEvent, { type: 'result' }> => e.type === 'result')
    const text = trimErr(result?.text || stderr || `claude beendet (Code ${closed.code})`)
    if (state !== 'done') return void this.finish(run, state, text)
    try {
      const fresh = queue.list().find(j => j.id === id) ?? job
      const meta = await this.opts.library.importFromWorkdir(wd, { ...fresh, endedAt: new Date().toISOString() })
      await this.finish(run, 'done', undefined, meta.id)
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e)
      // Some Claude Code versions end a turn that hit the usage limit (or lost the login) as a normal result whose
      // whole text is that notice. Nothing was built then: pause instead of reporting a failed build.
      const said = (result?.text ?? '').trim()
      if (m === 'no_demo' && said.length <= 300) {
        if (LIMIT_RE.test(said)) return void this.finish(run, 'paused_limit', trimErr(said))
        if (AUTH_RE.test(said)) return void this.finish(run, 'needs_login', trimErr(said))
      }
      await this.finish(run, 'failed', m === 'tests_failed' ? 'Tests der Demo nicht bestanden' : m === 'no_demo' ? 'Keine Demo erzeugt' : trimErr(m))
    }
  }

  /** One claude process: spawn, stream events and status.json progress until it exits. */
  private async attempt(run: NonNullable<ClaudeRunner['current']>, wd: string): Promise<{
    events: StreamEvent[]; stderr: string; closed: { code: number | null; err?: Error }
  }> {
    const { queue, runtime } = this.opts
    const id = run.job.id
    const sp = this.opts.spawn ?? nodeSpawn
    const launch = await claudeLaunch(runtime.claude, runtime, process.env, this.platform)
    const child = sp(launch.cmd, [...launch.pre, ...buildClaudeArgs(run.job, { permissionPrompts: runtime.permissionPrompts === true })], {
      cwd: wd, env: { ...buildEnv(wd, runtime, process.env), ...launch.env }, shell: false,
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
        const stage = s.stage as Stage
        // Stage timing as main observes it (poll granularity): a new stage closes the previous one.
        const prev = queue.list().find(j => j.id === id)?.stageTimes
        queue.update(id, { stage, detail, stageTimes: advanceStageTimes(prev, stage, new Date().toISOString()) })
        this.emit('progress', id, s.stage, detail)
      } catch { /* not written yet or partial */ }
    }
    const timer = setInterval(() => void poll(), this.opts.pollMs ?? 2000)
    const closed = await new Promise<{ code: number | null; err?: Error }>(res => {
      child.once('error', err => res({ code: null, err }))
      child.once('close', code => res({ code }))
    })
    clearInterval(timer)
    if (run.cancelled && child.pid !== undefined) this.killTree(run, child.pid)
    if (run.killTimer) clearTimeout(run.killTimer)
    await poll()
    return { events, stderr, closed }
  }

  private async finish(run: NonNullable<ClaudeRunner['current']>, state: JobState, error?: string, demoId?: string): Promise<void> {
    if (this.current !== run) return
    this.current = null
    if (run.killTimer) clearTimeout(run.killTimer)
    const endedAt = new Date().toISOString()
    const now = this.opts.queue.list().find(j => j.id === run.job.id)
    // Cancelled and already retried while the process was still dying: the job waits again, leave it alone.
    if (!(run.cancelled && now?.state === 'waiting')) {
      const stageTimes = closeStageTimes(now?.stageTimes, endedAt)
      this.opts.queue.update(run.job.id, {
        state, endedAt, ...(stageTimes ? { stageTimes } : {}),
        ...(error ? { error } : {}), ...(demoId ? { demoId } : {}),
      })
    }
    this.emit('finished', run.job.id, state, error)
  }
}
