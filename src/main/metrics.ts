import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Job, Stage } from '../shared/types'
import { closeStageTimes, stageDurations } from '../shared/stage-times'

export interface MetricsSummary { demos: number; medianMinutes: number }

export class Metrics {
  private chain: Promise<unknown> = Promise.resolve()
  constructor(private file: string) {}

  private async readAll(): Promise<{ durationsMs: number[]; stagesMs: Partial<Record<Stage, number>>[] }> {
    try {
      const j = JSON.parse(await readFile(this.file, 'utf8')) as { durationsMs?: unknown; stagesMs?: unknown }
      return {
        durationsMs: Array.isArray(j.durationsMs) ? j.durationsMs.filter((n): n is number => typeof n === 'number') : [],
        stagesMs: Array.isArray(j.stagesMs) ? j.stagesMs.filter((o): o is Partial<Record<Stage, number>> => !!o && typeof o === 'object') : [],
      }
    } catch { return { durationsMs: [], stagesMs: [] } }
  }

  private async read(): Promise<number[]> { return (await this.readAll()).durationsMs }

  /** Records a finished (state 'done') job; serialized so concurrent calls do not lose entries. */
  record(job: Job): Promise<void> {
    const p = this.chain.then(async () => {
      if (job.state !== 'done' || !job.startedAt || !job.endedAt) return
      const ms = Date.parse(job.endedAt) - Date.parse(job.startedAt)
      if (!Number.isFinite(ms) || ms < 0) return
      const all = await this.readAll()
      all.durationsMs.push(ms)
      // Per-stage time of each recorded job (only jobs that have stage times), for later tuning.
      if (job.stageTimes) all.stagesMs.push(stageDurations(closeStageTimes(job.stageTimes, job.endedAt), Date.parse(job.endedAt)))
      await mkdir(dirname(this.file), { recursive: true })
      const tmp = `${this.file}.tmp`
      await writeFile(tmp, JSON.stringify(all.stagesMs.length ? all : { durationsMs: all.durationsMs }))
      await rename(tmp, this.file)
    })
    this.chain = p.catch(() => undefined)
    return p
  }

  async summary(): Promise<MetricsSummary> {
    await this.chain
    const d = (await this.read()).sort((a, b) => a - b)
    if (!d.length) return { demos: 0, medianMinutes: 0 }
    const mid = d.length >> 1
    const med = d.length % 2 ? d[mid] : (d[mid - 1] + d[mid]) / 2
    return { demos: d.length, medianMinutes: Math.round((med / 60000) * 10) / 10 }
  }
}
