import { describe, it, expect, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { JobQueue } from '../../src/main/queue/queue'
import { wireQueue } from '../../src/main/orchestrator'

const input = { source: { kind: 'url' as const, url: 'https://a.b' }, language: 'de', audience: 'kunde' as const }
const tick = () => new Promise(r => setTimeout(r, 20))

async function setup() {
  const queue = new JobQueue(join(await mkdtemp(join(tmpdir(), 'o-')), 'jobs.json'))
  const runner = Object.assign(new EventEmitter(), { isBusy: false, start: vi.fn() })
  const metrics = { record: vi.fn(async () => undefined) }
  const pump = wireQueue({ queue, runner, metrics })
  return { queue, runner, metrics, pump }
}

describe('wireQueue', () => {
  it('starts the next waiting job on change', async () => {
    const { queue, runner } = await setup()
    const j = queue.add(input)
    await tick()
    expect(runner.start).toHaveBeenCalledWith(expect.objectContaining({ id: j.id }))
  })
  it('does not start while paused or busy', async () => {
    const { queue, runner, pump } = await setup()
    queue.paused = true
    queue.add(input); await tick()
    expect(runner.start).not.toHaveBeenCalled()
    queue.paused = false; runner.isBusy = true; pump()
    expect(runner.start).not.toHaveBeenCalled()
  })
  it('pauses on needs_login before the next job starts', async () => {
    const { queue, runner } = await setup()
    const a = queue.add(input); queue.add(input)
    await tick(); runner.start.mockClear()
    queue.update(a.id, { state: 'needs_login' }); runner.emit('finished', a.id, 'needs_login')
    await tick()
    expect(queue.paused).toBe(true)
    expect(runner.start).not.toHaveBeenCalled()
  })
  it('records metrics for done jobs only', async () => {
    const { queue, runner, metrics } = await setup()
    queue.paused = true
    const a = queue.add(input)
    queue.update(a.id, { state: 'done' }); runner.emit('finished', a.id, 'done')
    runner.emit('finished', a.id, 'failed')
    expect(metrics.record).toHaveBeenCalledTimes(1)
  })
  it('forwards persistError', async () => {
    const queue = new JobQueue('/x/jobs.json')
    const cb = vi.fn()
    wireQueue({ queue, runner: Object.assign(new EventEmitter(), { isBusy: false, start: vi.fn() }), metrics: { record: vi.fn() as never }, onPersistError: cb })
    const e = new Error('disk'); queue.emit('persistError', e)
    expect(cb).toHaveBeenCalledWith(e)
  })
})
