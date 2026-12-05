import { describe, it, expect, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { JobQueue } from '../../src/main/queue/queue'
import { gracefulQuit, wireQueue } from '../../src/main/orchestrator'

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
  it('records login and limit as the pause reason', async () => {
    const { queue, runner } = await setup()
    queue.paused = true
    const a = queue.add(input)
    runner.emit('finished', a.id, 'needs_login')
    expect(queue.pauseState()).toEqual({ paused: true, reason: 'login' })
    queue.paused = false
    runner.emit('finished', a.id, 'paused_limit')
    expect(queue.pauseState()).toEqual({ paused: true, reason: 'limit' })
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

describe('wireQueue pre-flight', () => {
  async function withPreflight(result: () => Promise<'login' | 'no_claude' | null>) {
    const queue = new JobQueue(join(await mkdtemp(join(tmpdir(), 'o-')), 'jobs.json'))
    const runner = Object.assign(new EventEmitter(), { isBusy: false, start: vi.fn() })
    const preflight = vi.fn(result)
    const pump = wireQueue({ queue, runner, metrics: { record: vi.fn(async () => undefined) }, preflight })
    return { queue, runner, preflight, pump }
  }
  it('checks the login before a job starts and starts it when OK', async () => {
    const { queue, runner, preflight } = await withPreflight(async () => null)
    const j = queue.add(input)
    await tick()
    expect(preflight).toHaveBeenCalledTimes(1)
    expect(runner.start).toHaveBeenCalledWith(expect.objectContaining({ id: j.id }))
  })
  it('does not start or fail the job when logged out: the queue pauses with reason login, the job stays waiting', async () => {
    const { queue, runner } = await withPreflight(async () => 'login')
    const j = queue.add(input)
    await tick()
    expect(runner.start).not.toHaveBeenCalled()
    expect(queue.pauseState()).toEqual({ paused: true, reason: 'login' })
    expect(queue.list().find(x => x.id === j.id)?.state).toBe('waiting')
  })
  it('resuming after a successful re-check starts the waiting job', async () => {
    let r: 'login' | null = 'login'
    const { queue, runner, pump } = await withPreflight(async () => r)
    const j = queue.add(input)
    await tick()
    r = null
    queue.setPaused(null); pump()
    await tick()
    expect(runner.start).toHaveBeenCalledWith(expect.objectContaining({ id: j.id }))
  })
  it('runs one pre-flight at a time, even when pumped repeatedly', async () => {
    let release!: (v: null) => void
    const { queue, runner, preflight, pump } = await withPreflight(() => new Promise(res => { release = res }))
    queue.add(input); pump(); pump()
    await tick()
    expect(preflight).toHaveBeenCalledTimes(1)
    release(null)
    await tick()
    expect(runner.start).toHaveBeenCalledTimes(1)
  })
  it('does not start a job cancelled during the pre-flight', async () => {
    let release!: (v: null) => void
    const { queue, runner } = await withPreflight(() => new Promise(res => { release = res }))
    const j = queue.add(input)
    await tick()
    queue.cancel(j.id)
    release(null)
    await tick()
    expect(runner.start).not.toHaveBeenCalled()
  })
  it('a failing pre-flight does not block the build', async () => {
    const { queue, runner } = await withPreflight(async () => { throw new Error('spawn') })
    queue.add(input)
    await tick()
    expect(runner.start).toHaveBeenCalledTimes(1)
    expect(queue.paused).toBe(false)
  })
})

describe('gracefulQuit', () => {
  const fakeRunner = (busy: boolean) => Object.assign(new EventEmitter(), {
    isBusy: busy, cancel: vi.fn(), forceKill: vi.fn(),
  })
  it('pauses the queue and returns at once when idle', async () => {
    const queue = new JobQueue(join(await mkdtemp(join(tmpdir(), 'o-')), 'jobs.json'))
    const runner = fakeRunner(false)
    await gracefulQuit({ queue, runner, waitMs: 1000 })
    expect(queue.pauseState()).toEqual({ paused: true, reason: 'quit' })
    expect(runner.cancel).not.toHaveBeenCalled()
  })
  it('cancels the running job as interrupted and waits for it to finish', async () => {
    const queue = new JobQueue(join(await mkdtemp(join(tmpdir(), 'o-')), 'jobs.json'))
    const runner = fakeRunner(true)
    runner.cancel.mockImplementation(() => { setTimeout(() => runner.emit('finished', 'x', 'interrupted'), 30) })
    let done = false
    const p = gracefulQuit({ queue, runner, waitMs: 5000 }).then(() => { done = true })
    expect(queue.paused).toBe(true)
    expect(runner.cancel).toHaveBeenCalledWith('interrupted')
    await new Promise(r => setTimeout(r, 5))
    expect(done).toBe(false)
    await p
    expect(runner.forceKill).not.toHaveBeenCalled()
  })
  it('force-kills the process tree when the runner does not finish in time', async () => {
    const queue = new JobQueue(join(await mkdtemp(join(tmpdir(), 'o-')), 'jobs.json'))
    const runner = fakeRunner(true)
    const t0 = Date.now()
    await gracefulQuit({ queue, runner, waitMs: 60 })
    expect(Date.now() - t0).toBeGreaterThanOrEqual(55)
    expect(runner.forceKill).toHaveBeenCalledTimes(1)
  })
  it('a job started by a late pump during quit cannot start: queue stays paused', async () => {
    const { queue, runner } = await setup()
    runner.isBusy = false
    await gracefulQuit({ queue, runner: Object.assign(runner, { cancel: vi.fn(), forceKill: vi.fn() }), waitMs: 10 })
    queue.add(input); await tick()
    expect(runner.start).not.toHaveBeenCalled()
  })
})
