import type { EventEmitter } from 'node:events'
import type { Job, JobState, PauseReason } from '../shared/types'
import type { JobQueue } from './queue/queue'

interface RunnerLike extends EventEmitter { readonly isBusy: boolean; start(job: Job): void }

/** Wires queue <-> runner: start the next job, pause on login/limit, record metrics. Returns pump(). */
export function wireQueue(o: {
  queue: JobQueue
  runner: RunnerLike
  metrics: { record(job: Job): Promise<void> }
  onPersistError?: (e: Error) => void
  /**
   * Pre-flight before a job starts (login check). A pause reason keeps the job waiting and pauses the queue
   * instead of letting the build fail; null (or an error in the check itself) lets the job start.
   */
  preflight?: () => Promise<PauseReason | null>
}): () => void {
  const { queue, runner, metrics } = o
  let preflighting = false
  const pump = (): void => {
    if (queue.paused || runner.isBusy || preflighting) return
    const next = queue.next()
    if (!next) return
    if (!o.preflight) { runner.start(next); return }
    preflighting = true
    void o.preflight().catch((e: unknown) => { console.error('preflight', e); return null }).then(reason => {
      preflighting = false
      if (reason) { queue.setPaused(reason); return }
      // The queue may have changed meanwhile (cancel, pause, a job started): start whatever is next now.
      if (queue.paused || runner.isBusy) return
      const now = queue.next()
      if (now) runner.start(now)
    })
  }
  // Deferred: the runner emits 'finished' right after the state update, and a pause decided there must win.
  let scheduled = false
  const schedule = (): void => {
    if (scheduled) return
    scheduled = true
    setImmediate(() => { scheduled = false; pump() })
  }
  queue.on('changed', schedule)
  queue.on('persistError', (e: Error) => o.onPersistError?.(e))
  runner.on('finished', (id: string, state: JobState) => {
    if (state === 'needs_login') queue.setPaused('login')
    if (state === 'paused_limit') queue.setPaused('limit')
    if (state === 'done') {
      const job = queue.list().find(j => j.id === id)
      if (job) void metrics.record(job).catch(e => console.error('metrics', e))
    }
  })
  return pump
}

interface QuitRunner extends EventEmitter {
  readonly isBusy: boolean
  cancel(state?: 'cancelled' | 'interrupted'): void
  forceKill(): void
}

/**
 * Stops work for app quit: pauses the queue first (so no next job can start), stops the running job as
 * `interrupted` (retryable after restart) and waits for it. Past `waitMs` the process tree is force-killed.
 * `waitMs` must be longer than the runner's kill grace so the runner's own escalation normally wins.
 */
export async function gracefulQuit(o: { queue: JobQueue; runner: QuitRunner; waitMs: number }): Promise<void> {
  const { queue, runner } = o
  queue.setPaused('quit')
  if (runner.isBusy) {
    let timer: NodeJS.Timeout | undefined
    const finished = new Promise<boolean>(res => { runner.once('finished', () => res(true)) })
    const timeout = new Promise<boolean>(res => { timer = setTimeout(() => res(false), o.waitMs) })
    runner.cancel('interrupted')
    const inTime = await Promise.race([finished, timeout])
    clearTimeout(timer)
    if (!inTime) runner.forceKill()
  }
  await queue.flush()
}
