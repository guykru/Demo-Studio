import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises'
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
})
