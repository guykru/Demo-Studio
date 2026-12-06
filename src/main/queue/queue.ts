import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Job, JobInput, JobState, PauseReason, QueueState } from '../../shared/types'

/** States a job can be cancelled from / retried from. Anything else is a stale click and is ignored. */
const CANCELLABLE = new Set<JobState>(['waiting', 'running'])
const RETRYABLE = new Set<JobState>(['failed', 'needs_login', 'paused_limit', 'interrupted', 'cancelled'])

export class JobQueue extends EventEmitter {
  private jobs: Job[] = []
  private pauseReason: PauseReason | null = null

  get paused(): boolean { return this.pauseReason !== null }
  /** `true` keeps an existing reason (or uses `other`); `false` clears the pause. */
  set paused(v: boolean) { this.setPaused(v ? (this.pauseReason ?? 'other') : null) }

  /** Pause with a reason (or resume with null). Emits 'paused' with the new state on change. */
  setPaused(reason: PauseReason | null): void {
    if (reason === this.pauseReason) return
    this.pauseReason = reason
    this.emit('paused', this.pauseState())
  }

  pauseState(): QueueState { return { paused: this.paused, reason: this.pauseReason } }

  constructor(private file: string) { super() }

  async load(): Promise<void> {
    try {
      const raw: unknown = JSON.parse(await readFile(this.file, 'utf8'))
      // A damaged or hand-edited file must not take the app down: keep only entries that look like jobs.
      this.jobs = (Array.isArray(raw) ? raw : []).filter((j): j is Job =>
        !!j && typeof j === 'object' && typeof (j as Job).id === 'string' && typeof (j as Job).state === 'string'
        && !!(j as Job).input && typeof (j as Job).input === 'object' && !!(j as Job).input.source)
    } catch {
      this.jobs = []
    }
    for (const j of this.jobs) if (j.state === 'running') j.state = 'interrupted'
  }

  add(input: JobInput): Job {
    const job: Job = { id: randomUUID(), input, state: 'waiting', createdAt: new Date().toISOString() }
    this.jobs.push(job)
    this.changed()
    return job
  }

  cancel(id: string): void {
    const j = this.find(id)
    if (!j || !CANCELLABLE.has(j.state)) return
    j.state = 'cancelled'
    this.changed()
  }

  retry(id: string): void {
    const j = this.find(id)
    if (!j || !RETRYABLE.has(j.state)) return
    this.reset(j)
    this.changed()
  }

  /** Puts every job in `state` back in line (e.g. `needs_login` jobs once the login is back). Returns how many. */
  requeue(state: 'needs_login' | 'paused_limit'): number {
    const hit = this.jobs.filter(j => j.state === state)
    for (const j of hit) this.reset(j)
    if (hit.length) this.changed()
    return hit.length
  }

  private reset(j: Job): void {
    j.state = 'waiting'
    delete j.error; delete j.stage; delete j.detail; delete j.startedAt; delete j.endedAt; delete j.stageTimes
  }

  next(): Job | undefined {
    if (this.paused || this.jobs.some(j => j.state === 'running')) return undefined
    return this.jobs.find(j => j.state === 'waiting')
  }

  update(id: string, patch: Partial<Job>): void {
    const j = this.find(id)
    if (!j) return
    // A late runner result must not overwrite a user cancellation (retry() is the only way back).
    if (j.state === 'cancelled' && patch.state && patch.state !== 'cancelled') {
      const { state: _ignored, ...rest } = patch
      patch = rest
    }
    Object.assign(j, patch)
    this.changed()
  }

  list(): Job[] { return this.jobs.map(j => ({ ...j })) }

  /** The jobs the user sees: everything not cleared from the history. */
  visible(): Job[] { return this.list().filter(j => !j.archived) }

  /**
   * Clears the history: every job that is neither waiting nor running goes away. Jobs that produced a demo
   * are only hidden, because a later revise resumes in their folder. Returns the jobs that were removed
   * for good and own a folder nobody else needs (the caller deletes those folders).
   */
  clearFinished(): { cleared: number; removed: Job[] } {
    const gone = this.jobs.filter(j => !j.archived && !CANCELLABLE.has(j.state))
    if (!gone.length) return { cleared: 0, removed: [] }
    const removed: Job[] = []
    for (const j of gone) {
      if (j.state === 'done' && j.demoId) j.archived = true
      else removed.push({ ...j })
    }
    const drop = new Set(removed.map(j => j.id))
    this.jobs = this.jobs.filter(j => !drop.has(j.id))
    this.changed()
    return { cleared: gone.length, removed: removed.filter(j => !j.workdirOf) }
  }

  private find(id: string): Job | undefined { return this.jobs.find(j => j.id === id) }

  private changed(): void {
    this.emit('changed')
    void this.persist()
  }

  private writing: Promise<void> = Promise.resolve()
  private persist(): Promise<void> {
    this.writing = this.writing.then(async () => {
      await mkdir(dirname(this.file), { recursive: true })
      const tmp = `${this.file}.tmp`
      await writeFile(tmp, JSON.stringify(this.jobs, null, 2))
      await rename(tmp, this.file)
    }).catch((e: unknown) => {
      this.emit('persistError', e instanceof Error ? e : new Error(String(e)))
    })
    return this.writing
  }

  /** Resolves when all pending writes are done. */
  flush(): Promise<void> { return this.writing }
}
