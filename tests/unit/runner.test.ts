import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ClaudeRunner } from '../../src/main/runner/runner'
import { JobQueue } from '../../src/main/queue/queue'
import { LibraryStore } from '../../src/main/library/store'
import type { Job } from '../../src/shared/types'
import { nodeExecutable, prepareNodeExecutables } from '../helpers/fake-exe'

const here = __dirname
const FAKE = join(here, '../fixtures/fake-claude.mjs')
const fixture = (n: string) => join(here, '../fixtures/stream', `${n}.jsonl`)
let base: string, jobsRoot: string, libRoot: string, skill: string, wrapper: string
let queue: JobQueue, runner: ClaudeRunner

beforeAll(prepareNodeExecutables, 120_000)
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'rn-'))
  jobsRoot = join(base, 'Jürg Müller', 'jobs'); libRoot = join(base, 'lib')
  skill = join(base, 'skill'); await mkdir(skill); await writeFile(join(skill, 'SKILL.md'), 's')
  // Spawned like the real claude (shell:false): a sh wrapper on POSIX, a launcher .exe on Windows.
  wrapper = await nodeExecutable(base, 'fake claude', FAKE)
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
  if (process.platform === 'win32') return true // no zombies (and no ps) on Windows: kill(pid, 0) is authoritative
  try { return !execFileSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).trim().startsWith('Z') } catch { return false } // zombies count as dead
}
const envSnap = { ...process.env }
afterEach(() => { for (const k of Object.keys(process.env)) if (k.startsWith('FAKE_') && !(k in envSnap)) delete process.env[k]
  for (const [k, v] of Object.entries(envSnap)) if (k.startsWith('FAKE_')) process.env[k] = v })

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
    const pathKey = Object.keys(rec.env).find(k => k.toLowerCase() === 'path')! // "Path" on Windows
    expect(rec.env[pathKey].startsWith(join(base, 'Jürg Müller', 'job-tools', job.id))).toBe(true)
  })
  it('records start and end per stage on the job and in the demo history, closed at the end', async () => {
    clear(); withEnv({ FAKE_FIXTURE: fixture('ok'), FAKE_WRITE_OUTPUT: '1', FAKE_STATUS_DELAY_MS: '300',
      FAKE_STATUS_SEQ: JSON.stringify([{ stage: 'video', detail: 'a' }, { stage: 'video', detail: 'b' }, { stage: 'facts' }, { stage: 'build' }, { stage: 'test' }, { stage: 'done' }]) })
    const job = add(); const f = finished(runner); runner.start(job)
    expect((await f).state).toBe('done')
    const j = get(job)
    const st = j.stageTimes!
    for (const s of ['video', 'facts', 'build', 'test', 'done'] as const) {
      expect(st[s]?.start, s).toBeTruthy(); expect(st[s]?.end, s).toBeTruthy()
      expect(Date.parse(st[s]!.end!)).toBeGreaterThanOrEqual(Date.parse(st[s]!.start))
    }
    // video held two statuses (detail change only): one span of about 600 ms, not two
    expect(Date.parse(st.video!.end!) - Date.parse(st.video!.start)).toBeGreaterThanOrEqual(400)
    expect(Date.parse(st.facts!.start)).toBe(Date.parse(st.video!.end!))
    expect(st.done!.end).toBe(j.endedAt)
    const lib = new LibraryStore(libRoot, { skillVersion: 'test' })
    const h = (await lib.get(j.demoId!)).history[0]
    expect(Object.keys(h.stageMs!).sort()).toEqual(['build', 'done', 'facts', 'test', 'video'])
    expect(h.stageMs!.video).toBeGreaterThanOrEqual(400)
  })
  it('retry clears stage times', async () => {
    clear(); withEnv({ FAKE_FIXTURE: fixture('ok'), FAKE_STATUS: JSON.stringify({ stage: 'build' }), FAKE_STATUS_DELAY_MS: '300' })
    const job = add(); const f = finished(runner); runner.start(job)
    await f
    expect(get(job).stageTimes?.build?.end).toBeTruthy()
    queue.retry(job.id)
    expect(get(job).stageTimes).toBeUndefined()
  })
  it('result without output/result.json → failed with reason "Keine Demo erzeugt"', async () => {
    clear(); withEnv({ FAKE_FIXTURE: fixture('ok') })
    const job = add(); const f = finished(runner); runner.start(job)
    const r = await f
    expect(r).toMatchObject({ state: 'failed', error: 'Keine Demo erzeugt' })
    expect(get(job).error).toBe('Keine Demo erzeugt')
  })
  it('a limit notice reported as a normal result without a demo pauses instead of failing', async () => {
    clear(); withEnv({ FAKE_FIXTURE: fixture('limit-as-success') })
    const job = add(); const f = finished(runner); runner.start(job)
    expect(await f).toMatchObject({ state: 'paused_limit' })
    expect(get(job).state).toBe('paused_limit')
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
  it('cancel("interrupted") ends the job as interrupted (retryable), not cancelled', async () => {
    clear(); withEnv({ FAKE_FIXTURE: fixture('ok'), FAKE_SLEEP_MS: '60000' })
    const job = add(); const f = finished(runner); runner.start(job)
    for (let i = 0; i < 100 && !(runner as unknown as { current?: { child?: unknown } }).current?.child; i++) await new Promise(r => setTimeout(r, 20))
    runner.cancel('interrupted')
    expect(await f).toMatchObject({ state: 'interrupted' })
    expect(get(job).state).toBe('interrupted')
  })
  it('forceKill() kills the running tree at once', async () => {
    clear(); const pidFile = join(base, 'child.pid')
    withEnv({ FAKE_FIXTURE: fixture('ok'), FAKE_SLEEP_MS: '60000', FAKE_IGNORE_SIGINT: '1', FAKE_CHILD_PID_FILE: pidFile })
    const r2 = mk({ killGraceMs: 60_000 })
    const job = add(); const f = finished(r2); r2.start(job)
    for (let i = 0; i < 100; i++) { await new Promise(r => setTimeout(r, 50)); try { await readFile(pidFile); break } catch { /* wait */ } }
    r2.cancel('interrupted')
    r2.forceKill()
    expect(await f).toMatchObject({ state: 'interrupted' })
    await new Promise(r => setTimeout(r, 200))
    expect(alive(Number(await readFile(pidFile, 'utf8')))).toBe(false)
  })
  it('revise runs --resume in the workdir of the original job', async () => {
    clear(); const log = join(base, 'calls.jsonl')
    withEnv({ FAKE_FIXTURE: fixture('ok'), FAKE_WRITE_OUTPUT: '1', FAKE_ARGS_LOG: log })
    const orig = add(); let f = finished(runner); runner.start(orig); await f
    const demoId = get(orig).demoId!
    const rev = queue.add({ source: { kind: 'url', url: 'https://x.test/v' }, language: 'de', audience: 'kunde', reviseDemoId: demoId, reviseText: 'kürzer' })
    queue.update(rev.id, { sessionId: 'sess-123', workdirOf: orig.id })
    f = finished(runner); runner.start(get(rev))
    expect(await f).toMatchObject({ state: 'done' })
    const calls = (await readFile(log, 'utf8')).trim().split('\n').map(l => JSON.parse(l))
    expect(calls).toHaveLength(2)
    expect(calls[1].cwd).toBe(calls[0].cwd)
    // canonical form on both sides: macOS /var -> /private/var, Windows 8.3 names (RUNNER~1 -> runneradmin)
    expect(realpathSync.native(calls[1].cwd)).toBe(realpathSync.native(join(jobsRoot, orig.id)))
    expect(calls[1].args).toContain('--resume')
  })
  it('falls back to a fresh run when the resumed session is not found', async () => {
    clear(); const log = join(base, 'calls.jsonl')
    withEnv({ FAKE_FIXTURE: fixture('ok'), FAKE_WRITE_OUTPUT: '1' })
    const orig = add(); let f = finished(runner); runner.start(orig); await f
    const demoId = get(orig).demoId!
    withEnv({ FAKE_ARGS_LOG: log, FAKE_RESUME_NOT_FOUND: '1' })
    const rev = queue.add({ source: { kind: 'url', url: 'https://x.test/v' }, language: 'de', audience: 'kunde', reviseDemoId: demoId, reviseText: 'kürzer' })
    queue.update(rev.id, { sessionId: 'gone', workdirOf: orig.id })
    f = finished(runner); runner.start(get(rev))
    expect(await f).toMatchObject({ state: 'done' })
    const calls = (await readFile(log, 'utf8')).trim().split('\n').map(l => JSON.parse(l))
    expect(calls).toHaveLength(2)
    expect(calls[0].args).toContain('--resume')
    expect(calls[1].args).not.toContain('--resume')
    expect(calls[1].args[1]).toContain('Überarbeite die Demo in output/: kürzer')
    expect(get(rev)).toMatchObject({ state: 'done', demoId, sessionId: 'sess-123' })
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
  it('kills a SIGINT-ignoring grandchild after the parent exits on cancel', async () => {
    clear(); const gf = join(base, 'grand.pid')
    withEnv({ FAKE_FIXTURE: fixture('ok'), FAKE_SLEEP_MS: '60000', FAKE_GRANDCHILD_PID_FILE: gf })
    const job = add(); const f = finished(runner); runner.start(job)
    let g = 0
    for (let i = 0; i < 100 && !g; i++) { await new Promise(r => setTimeout(r, 50)); try { g = Number(await readFile(gf, 'utf8')) } catch { /* wait */ } }
    expect(g && alive(g)).toBe(true)
    await new Promise(r => setTimeout(r, 300))
    runner.cancel()
    expect(await f).toMatchObject({ state: 'cancelled' })
    await new Promise(r => setTimeout(r, 200))
    expect(alive(g)).toBe(false)
  })
  it('win32 cancel force-kills the tree at once (no grace wait, no SIGINT)', async () => {
    clear(); const pidFile = join(base, 'child.pid')
    withEnv({ FAKE_FIXTURE: fixture('ok'), FAKE_SLEEP_MS: '60000', FAKE_IGNORE_SIGINT: '1', FAKE_CHILD_PID_FILE: pidFile })
    const calls: [string, string[]][] = []
    let pid = 0
    const r2 = mk({ platform: 'win32', killGraceMs: 60_000, exec: (cmd: string, args: string[]) => {
      calls.push([cmd, args]); process.kill(pid, 'SIGKILL')
    } })
    const job = add(); const f = finished(r2); r2.start(job)
    for (let i = 0; i < 100; i++) { await new Promise(r => setTimeout(r, 50)); try { await readFile(pidFile); break } catch { /* wait */ } }
    pid = (r2 as unknown as { current: { child: { pid: number } } }).current.child.pid
    const t0 = Date.now()
    r2.cancel()
    expect(await f).toMatchObject({ state: 'cancelled' })
    expect(Date.now() - t0).toBeLessThan(5000)
    expect(calls).toEqual([['taskkill', ['/pid', String(pid), '/T', '/F']]])
    // cleanup: the fake's child survives a plain kill of the fake on POSIX (on Windows it already ended with it)
    try { process.kill(Number(await readFile(pidFile, 'utf8')), 'SIGKILL') } catch { /* already gone */ }
  })
  it('a job retried while its cancelled process is still dying stays waiting', async () => {
    clear(); withEnv({ FAKE_FIXTURE: fixture('ok'), FAKE_SLEEP_MS: '60000', FAKE_IGNORE_SIGINT: '1' })
    const job = add(); const f = finished(runner); runner.start(job)
    for (let i = 0; i < 100 && !(runner as unknown as { current?: { child?: unknown } }).current?.child; i++) await new Promise(r => setTimeout(r, 20))
    queue.cancel(job.id); runner.cancel()
    queue.retry(job.id)
    expect(get(job).state).toBe('waiting')
    await f
    expect(runner.isBusy).toBe(false)
    expect(get(job).state).toBe('waiting')
  })
  it('caps status detail at 200 chars', async () => {
    clear(); withEnv({ FAKE_FIXTURE: fixture('ok'), FAKE_STATUS: JSON.stringify({ stage: 'build', detail: 'x'.repeat(500) }), FAKE_STATUS_DELAY_MS: '300' })
    const job = add(); const p: unknown[][] = []; runner.on('progress', (...a) => p.push(a))
    const f = finished(runner); runner.start(job); await f
    expect((p[0][2] as string).length).toBe(200)
    expect(get(job).detail?.length).toBe(200)
  })
})
