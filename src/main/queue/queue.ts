import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Job, JobInput, PauseReason, QueueState } from '../../shared/types'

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
      this.jobs = JSON.parse(await readFile(this.file, 'utf8')) as Job[]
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
    if (!j) return
    j.state = 'cancelled'
    this.changed()
  }

  retry(id: string): void {
    const j = this.find(id)
    if (!j) return
    j.state = 'waiting'
    delete j.error; delete j.stage; delete j.detail; delete j.startedAt; delete j.endedAt; delete j.stageTimes
    this.changed()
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
