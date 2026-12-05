import { describe, it, expect } from 'vitest'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Metrics } from '../../src/main/metrics'
import type { Job } from '../../src/shared/types'

const job = (minutes: number, state: Job['state'] = 'done'): Job => ({
  id: 'x', state, createdAt: '2026-01-01T00:00:00Z',
  input: { source: { kind: 'url', url: 'https://a.b' }, language: 'de', audience: 'kunde' },
  startedAt: '2026-01-01T00:00:00Z', endedAt: new Date(Date.parse('2026-01-01T00:00:00Z') + minutes * 60000).toISOString(),
})

describe('metrics', () => {
  it('empty summary', async () => {
    const m = new Metrics(join(await mkdtemp(join(tmpdir(), 'm-')), 'metrics.json'))
    expect(await m.summary()).toEqual({ demos: 0, medianMinutes: 0 })
  })
  it('median of durations (odd and even), persisted', async () => {
    const f = join(await mkdtemp(join(tmpdir(), 'm-')), 'metrics.json')
    const m = new Metrics(f)
    for (const x of [10, 2, 6]) await m.record(job(x))
    expect(await m.summary()).toEqual({ demos: 3, medianMinutes: 6 })
    await m.record(job(20))
    expect(await new Metrics(f).summary()).toEqual({ demos: 4, medianMinutes: 8 })
    expect(JSON.parse(await readFile(f, 'utf8'))).toBeTruthy()
  })
  it('ignores non-done jobs and jobs without timestamps', async () => {
    const m = new Metrics(join(await mkdtemp(join(tmpdir(), 'm-')), 'metrics.json'))
    await m.record(job(5, 'failed'))
    await m.record({ ...job(5), startedAt: undefined })
    expect(await m.summary()).toEqual({ demos: 0, medianMinutes: 0 })
  })
  it('records per-stage time for jobs with stage times, keeping older entries', async () => {
    const f = join(await mkdtemp(join(tmpdir(), 'm-')), 'metrics.json')
    const m = new Metrics(f)
    await m.record(job(1)) // older job without stage times
    const j = job(10)
    await m.record({ ...j, stageTimes: {
      video: { start: '2026-01-01T00:00:00.000Z', end: '2026-01-01T00:03:00.000Z' },
      build: { start: '2026-01-01T00:03:00.000Z' }, // still open: closed at endedAt
    } })
    const saved = JSON.parse(await readFile(f, 'utf8'))
    expect(saved.durationsMs).toEqual([60000, 600000])
    expect(saved.stagesMs).toEqual([{ video: 180000, build: 420000 }])
    expect(await m.summary()).toEqual({ demos: 2, medianMinutes: 5.5 })
  })
})
