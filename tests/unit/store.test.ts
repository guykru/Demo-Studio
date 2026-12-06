import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtemp, mkdir, writeFile, readFile, rm, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LibraryStore } from '../../src/main/library/store'
import { defaultLibraryRoot, jobsFile, jobsRoot } from '../../src/main/paths'
import type { Job } from '../../src/shared/types'

let root: string
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'lib-')) })

async function workdir(result: object | null = { title: 'T', vendor: 'V', chapters: 3, steps: 9, tests: { validator: true, walk: true, inconsistent: 0 } }, html = true) {
  const w = await mkdtemp(join(tmpdir(), 'wd-'))
  await mkdir(join(w, 'output'))
  await writeFile(join(w, 'output', 'report.md'), '# report')
  if (result) await writeFile(join(w, 'output', 'result.json'), JSON.stringify(result))
  if (html) await writeFile(join(w, 'output', 'demo.html'), '<html>x</html>')
  return w
}
const job = (extra: Partial<Job['input']> = {}): Job => ({
  id: 'j1', state: 'done', createdAt: '2026-01-01T00:00:00Z',
  startedAt: '2026-01-01T00:00:00Z', endedAt: '2026-01-01T00:01:00Z',
  input: { source: { kind: 'url', url: 'https://x.test/v' }, language: 'de', audience: 'kunde', ...extra },
})

describe('paths', () => {
  it('builds paths', () => {
    expect(defaultLibraryRoot('/d')).toBe(join('/d', 'Demo Studio'))
    expect(jobsFile('/u')).toBe(join('/u', 'jobs.json'))
    expect(jobsRoot('/u')).toBe(join('/u', 'jobs'))
  })
})

describe('LibraryStore', () => {
  it('importFromWorkdir copies output/*.html as demo.html and report.md, writes meta.json', async () => {
    const s = new LibraryStore(root, { skillVersion: '1.2' })
    const meta = await s.importFromWorkdir(await workdir(), job())
    expect(await readFile(join(root, meta.id, 'demo.html'), 'utf8')).toBe('<html>x</html>')
    expect(await readFile(join(root, meta.id, 'report.md'), 'utf8')).toBe('# report')
    const m = JSON.parse(await readFile(join(root, meta.id, 'meta.json'), 'utf8'))
    expect(m).toMatchObject({ title: 'T', vendor: 'V', skillVersion: '1.2', sourceUrl: 'https://x.test/v', language: 'de' })
    const g = await s.get(meta.id)
    expect(g.history[0]).toMatchObject({ kind: 'created', durationMs: 60000 })
  })
  it('importFromWorkdir rejects when tests not all ok', async () => {
    const s = new LibraryStore(root)
    const w = await workdir({ title: 'T', vendor: 'V', chapters: 1, steps: 1, tests: { validator: true, walk: true, inconsistent: 1 } })
    await expect(s.importFromWorkdir(w, job())).rejects.toThrow('tests_failed')
    await expect(s.importFromWorkdir(await workdir(null), job())).rejects.toThrow('no_demo')
    await expect(s.importFromWorkdir(await workdir(undefined, false), job())).rejects.toThrow('no_demo')
  })
  it('revision updates in place', async () => {
    const s = new LibraryStore(root)
    const a = await s.importFromWorkdir(await workdir(), job())
    const b = await s.importFromWorkdir(await workdir(), job({ reviseDemoId: a.id, reviseText: 'fix' }))
    expect(b.id).toBe(a.id)
    expect(b.createdAt).toBe(a.createdAt)
    const g = await s.get(a.id)
    expect(g.history.map(h => h.kind)).toEqual(['created', 'revised'])
    expect(g.history[1].text).toBe('fix')
  })
  it('list sorts newest first', async () => {
    const s = new LibraryStore(root)
    const a = await s.importFromWorkdir(await workdir(), job())
    await new Promise(r => setTimeout(r, 5))
    const b = await s.importFromWorkdir(await workdir(), job())
    expect((await s.list()).map(m => m.id)).toEqual([b.id, a.id])
  })
  it('exportHtml copies', async () => {
    const s = new LibraryStore(root)
    const a = await s.importFromWorkdir(await workdir(), job())
    const t = join(root, 'out.html')
    await s.exportHtml(a.id, t)
    expect(await readFile(t, 'utf8')).toBe('<html>x</html>')
  })
  it('rejects when report.md is missing', async () => {
    const s = new LibraryStore(root)
    const w = await workdir()
    await rm(join(w, 'output', 'report.md'))
    await expect(s.importFromWorkdir(w, job())).rejects.toThrow('no_demo')
  })
  it('rejects path-traversal id', async () => {
    const s = new LibraryStore(root)
    await expect(s.get('../etc')).rejects.toThrow('bad_id')
    await expect(s.exportHtml('../x', join(root, 'o.html'))).rejects.toThrow('bad_id')
  })
  it('chooses newest html by mtime', async () => {
    const s = new LibraryStore(root)
    const w = await workdir(undefined, false)
    await writeFile(join(w, 'output', 'a.html'), 'old')
    await writeFile(join(w, 'output', 'b.html'), 'new')
    await utimes(join(w, 'output', 'a.html'), new Date(2026, 0, 2), new Date(2026, 0, 2))
    await utimes(join(w, 'output', 'b.html'), new Date(2026, 0, 1), new Date(2026, 0, 1))
    const m = await s.importFromWorkdir(w, job())
    expect(await readFile(join(root, m.id, 'demo.html'), 'utf8')).toBe('old')
  })
  it('revision of missing demo creates a new demo', async () => {
    const s = new LibraryStore(root)
    const ghost = '00000000-0000-4000-8000-000000000000'
    const m = await s.importFromWorkdir(await workdir(), job({ reviseDemoId: ghost, reviseText: 'x' }))
    expect(m.id).not.toBe(ghost)
    expect((await s.get(m.id)).history.map(h => h.kind)).toEqual(['created'])
  })
  it('updatedAt changes on revision', async () => {
    const s = new LibraryStore(root)
    const a = await s.importFromWorkdir(await workdir(), job())
    await new Promise(r => setTimeout(r, 5))
    const b = await s.importFromWorkdir(await workdir(), job({ reviseDemoId: a.id }))
    expect(b.updatedAt).not.toBe(a.updatedAt)
    expect(b.createdAt).toBe(a.createdAt)
  })
  it('durationMs is 0 when startedAt missing', async () => {
    const s = new LibraryStore(root)
    const j = job(); delete j.startedAt
    const m = await s.importFromWorkdir(await workdir(), j)
    expect((await s.get(m.id)).history[0].durationMs).toBe(0)
  })
  it('list skips folders without a usable meta.json instead of failing', async () => {
    const s = new LibraryStore(root)
    const good = await s.importFromWorkdir(await workdir(), job())
    const bad = '11111111-2222-3333-4444-555555555555'
    await mkdir(join(root, bad)); await writeFile(join(root, bad, 'meta.json'), '{"id":"' + bad + '"}')
    await mkdir(join(root, 'Notes')); await writeFile(join(root, 'Notes', 'meta.json'), '{"id":"Notes","title":"x","createdAt":"y"}')
    expect((await s.list()).map(m => m.id)).toEqual([good.id])
  })
  it('does not trust the types in result.json', async () => {
    const s = new LibraryStore(root)
    const w = await workdir({ title: 42, vendor: null, chapters: '3', steps: -1, tests: { validator: true, walk: true, inconsistent: 0 } })
    const meta = await s.importFromWorkdir(w, job())
    expect(meta).toMatchObject({ title: 'Demo', vendor: '', chapters: 0, steps: 0 })
  })
})
