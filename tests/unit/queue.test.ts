import { describe, it, expect } from 'vitest'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { JobQueue } from '../../src/main/queue/queue'
import type { JobInput } from '../../src/shared/types'

const input: JobInput = { source: { kind: 'url', url: 'https://x.test' }, language: 'de', audience: 'kunde' }
const file = async () => join(await mkdtemp(join(tmpdir(), 'q-')), 'jobs.json')

describe('JobQueue', () => {
  it('a cancelled job is not overwritten by a late done/failed update', async () => {
    const q = new JobQueue(await file())
    const j = q.add(input)
    q.cancel(j.id)
    q.update(j.id, { state: 'done', endedAt: 'x' })
    expect(q.list()[0].state).toBe('cancelled')
    q.retry(j.id)
    expect(q.list()[0].state).toBe('waiting')
  })
  it('queue persists and reloads', async () => {
    const f = await file()
    const q = new JobQueue(f)
    const j = q.add(input)
    await q.flush()
    const q2 = new JobQueue(f)
    await q2.load()
    expect(q2.list().map(x => x.id)).toEqual([j.id])
  })
  it('marks running job interrupted on load', async () => {
    const f = await file()
    const q = new JobQueue(f)
    const j = q.add(input)
    q.update(j.id, { state: 'running' })
    await q.flush()
    const q2 = new JobQueue(f)
    await q2.load()
    expect(q2.list()[0].state).toBe('interrupted')
  })
  it('next returns oldest waiting job only when none running and not paused', async () => {
    const q = new JobQueue(await file())
    const a = q.add(input); const b = q.add(input)
    expect(q.next()?.id).toBe(a.id)
    q.paused = true
    expect(q.next()).toBeUndefined()
    q.paused = false
    q.update(a.id, { state: 'running' })
    expect(q.next()).toBeUndefined()
    q.update(a.id, { state: 'done' })
    expect(q.next()?.id).toBe(b.id)
  })
  it('tracks a pause reason and emits paused on change', async () => {
    const q = new JobQueue(await file())
    const seen: unknown[] = []
    q.on('paused', s => seen.push(s))
    expect(q.pauseState()).toEqual({ paused: false, reason: null })
    q.setPaused('login')
    expect(q.paused).toBe(true)
    expect(q.pauseState()).toEqual({ paused: true, reason: 'login' })
    q.setPaused('login')
    q.paused = false
    expect(q.pauseState()).toEqual({ paused: false, reason: null })
    q.paused = true
    expect(q.pauseState().reason).toBe('other')
    expect(seen).toEqual([{ paused: true, reason: 'login' }, { paused: false, reason: null }, { paused: true, reason: 'other' }])
  })
  it('cancel of waiting job sets cancelled', async () => {
    const q = new JobQueue(await file())
    const a = q.add(input)
    q.cancel(a.id)
    expect(q.list()[0].state).toBe('cancelled')
  })
  it('retry resets and emits changed', async () => {
    const q = new JobQueue(await file())
    const a = q.add(input)
    q.update(a.id, { state: 'failed', error: 'x', stage: 'build', detail: 'd', startedAt: 's', endedAt: 'e' })
    let n = 0; q.on('changed', () => n++)
    q.retry(a.id)
    const j = q.list()[0]
    expect(j).toMatchObject({ state: 'waiting' })
    expect(j.error).toBeUndefined(); expect(j.stage).toBeUndefined(); expect(j.startedAt).toBeUndefined()
    expect(n).toBe(1)
  })
  it('emits persistError when jobs.json cannot be written', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'q-'))
    const blocker = join(dir, 'blocker')
    await writeFile(blocker, 'x')
    const q = new JobQueue(join(blocker, 'jobs.json'))
    const errs: unknown[] = []
    q.on('persistError', e => errs.push(e))
    q.add(input)
    await q.flush()
    expect(errs).toHaveLength(1)
    expect(errs[0]).toBeInstanceOf(Error)
    // chain stays alive
    q.add(input)
    await q.flush()
    expect(errs).toHaveLength(2)
  })
})
