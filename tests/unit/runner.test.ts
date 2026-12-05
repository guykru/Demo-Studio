import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { mkdtemp, mkdir, writeFile, readFile, chmod } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ClaudeRunner } from '../../src/main/runner/runner'
import { JobQueue } from '../../src/main/queue/queue'
import { LibraryStore } from '../../src/main/library/store'
import type { Job } from '../../src/shared/types'

const here = __dirname
const FAKE = join(here, '../fixtures/fake-claude.mjs')
const fixture = (n: string) => join(here, '../fixtures/stream', `${n}.jsonl`)
let base: string, jobsRoot: string, libRoot: string, skill: string, wrapper: string
let queue: JobQueue, runner: ClaudeRunner

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'rn-'))
  jobsRoot = join(base, 'Jürg Müller', 'jobs'); libRoot = join(base, 'lib')
  skill = join(base, 'skill'); await mkdir(skill); await writeFile(join(skill, 'SKILL.md'), 's')
  wrapper = join(base, 'fake claude.sh')
  await writeFile(wrapper, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`)
  await chmod(wrapper, 0o755)
  queue = new JobQueue(join(base, 'jobs.json'))
  runner = mk()
})
function mk(extra: Record<string, unknown> = {}) {
  return new ClaudeRunner({
    queue, library: new LibraryStore(libRoot, { skillVersion: 'test' }), runtime: { claude: wrapper, electron: process.execPath },
    skillDir: skill, jobsRoot, libraryRoot: libRoot, pollMs: 50, killGraceMs: 300, ...extra,
  })
}
const add = () => queue.add({ source: { kind: 'url', url: 'https://x.test/v' }, language: 'de', audience: 'kunde' })
const finished = (r: ClaudeRunner) => new Promise<{ id: string; state: string; error?: string }>(res =>
  r.once('finished', (id, state, error) => res({ id, state, error })))
const withEnv = (e: Record<string, string>) => { for (const [k, v] of Object.entries(e)) process.env[k] = v }
const clear = () => { for (const k of Object.keys(process.env)) if (k.startsWith('FAKE_')) delete process.env[k] }
const get = (j: Job) => queue.list().find(x => x.id === j.id)!
const alive = (pid: number) => {
  try { process.kill(pid, 0) } catch { return false }
  try { return !readFileSync(`/proc/${pid}/stat`, 'utf8').includes(') Z') } catch { return true } // zombies count as dead
}

describe('ClaudeRunner', () => {
  it('runner emits progress from status.json and imports result', async () => {
    clear(); withEnv({ FAKE_FIXTURE: fixture('ok'), FAKE_STATUS: JSON.stringify({ stage: 'build', detail: 'Baue', at: 'x' }), FAKE_STATUS_DELAY_MS: '400', FAKE_WRITE_OUTPUT: '1', FAKE_ARGS_FILE: join(base, 'args.json') })
    const job = add(); const progress: unknown[][] = []
    runner.on('progress', (...a) => progress.push(a))
    const f = finished(runner); runner.start(job)
    expect(runner.isBusy).toBe(true)
    expect(() => runner.start(job)).toThrow('busy')
    const r = await f
    expect(r.state).toBe('done')
    expect(progress).toContainEqual([job.id, 'build', 'Baue'])
    const j = get(job)
    expect(j).toMatchObject({ state: 'done', sessionId: 'sess-123' })
    expect(j.demoId).toBeTruthy(); expect(j.endedAt).toBeTruthy(); expect(j.startedAt).toBeTruthy()
    expect(runner.isBusy).toBe(false)
    const rec = JSON.parse(await readFile(join(base, 'args.json'), 'utf8'))
    expect(rec.cwd).toContain('Jürg Müller')
    expect(rec.args[0]).toBe('-p'); expect(rec.env.DEMO_STUDIO).toBe('1')
    expect(rec.env.PATH.startsWith(join(jobsRoot, job.id, 'bin'))).toBe(true)
  })
  it('result without output/result.json → failed with reason "Keine Demo erzeugt"', async () => {
    clear(); withEnv({ FAKE_FIXTURE: fixture('ok') })
    const job = add(); const f = finished(runner); runner.start(job)
    const r = await f
    expect(r).toMatchObject({ state: 'failed', error: 'Keine Demo erzeugt' })
    expect(get(job).error).toBe('Keine Demo erzeugt')
  })
  it('failing tests → failed with test message', async () => {
    clear(); withEnv({ FAKE_FIXTURE: fixture('ok'), FAKE_WRITE_OUTPUT: 'bad' })
    const job = add(); const f = finished(runner); runner.start(job)
    expect(await f).toMatchObject({ state: 'failed', error: 'Tests der Demo nicht bestanden' })
  })
  it('maps auth failure, rate limit and error fixtures', async () => {
    for (const [fxn, state] of [['auth-fail', 'needs_login'], ['rate-limit', 'paused_limit'], ['error', 'failed']] as const) {
      clear(); withEnv({ FAKE_FIXTURE: fixture(fxn), FAKE_EXIT: '1' })
      const job = add(); const f = finished(runner); runner.start(job)
      const r = await f
      expect(r.state).toBe(state); expect(get(job).state).toBe(state)
      expect(r.error).toBeTruthy()
    }
  })
  it('kill terminates process tree', async () => {
    clear(); const pidFile = join(base, 'child.pid')
    withEnv({ FAKE_FIXTURE: fixture('ok'), FAKE_SLEEP_MS: '60000', FAKE_CHILD_PID_FILE: pidFile })
    const job = add(); const f = finished(runner); runner.start(job)
    let child = 0
    for (let i = 0; i < 100 && !child; i++) { await new Promise(r => setTimeout(r, 50)); try { child = Number(await readFile(pidFile, 'utf8')) } catch { /* wait */ } }
    expect(child && alive(child)).toBe(true)
    runner.cancel()
    expect(await f).toMatchObject({ state: 'cancelled' })
    await new Promise(r => setTimeout(r, 200))
    expect(alive(child)).toBe(false)
    expect(get(job).state).toBe('cancelled')
  })
  it('escalates to tree kill when SIGINT is ignored', async () => {
    clear(); const pidFile = join(base, 'child.pid')
    withEnv({ FAKE_FIXTURE: fixture('ok'), FAKE_SLEEP_MS: '60000', FAKE_IGNORE_SIGINT: '1', FAKE_CHILD_PID_FILE: pidFile })
    const job = add(); const f = finished(runner); runner.start(job)
    for (let i = 0; i < 100; i++) { await new Promise(r => setTimeout(r, 50)); try { await readFile(pidFile); break } catch { /* wait */ } }
    runner.cancel()
    expect(await f).toMatchObject({ state: 'cancelled' })
    await new Promise(r => setTimeout(r, 200))
    expect(alive(Number(await readFile(pidFile, 'utf8')))).toBe(false)
  })
})
