import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DemoMeta, HistoryEntry, Job } from '../../shared/types'
import { stageDurations } from '../../shared/stage-times'
export type { HistoryEntry }


interface ResultJson {
  title: string
  vendor: string
  chapters: number
  steps: number
  tests: { validator: boolean; walk: boolean; inconsistent: number }
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function assertId(id: string): void {
  if (!UUID_RE.test(id)) throw new Error('bad_id')
}

async function writeAtomic(file: string, data: string | Buffer): Promise<void> {
  const tmp = `${file}.tmp`
  await writeFile(tmp, data)
  await rename(tmp, file)
}

async function readJson<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(file, 'utf8')) as T
}

export class LibraryStore {
  private skillVersion: string

  constructor(private root: string, opts?: { skillVersion?: string }) {
    this.skillVersion = opts?.skillVersion ?? 'unknown'
  }

  async list(): Promise<DemoMeta[]> {
    let names: string[]
    try { names = await readdir(this.root) } catch { return [] }
    // All at once (a big library on a network or cloud-synced folder is slow one by one). A folder without a
    // usable meta.json (foreign folder, half-written or hand-edited file) is skipped, never fatal.
    const read = await Promise.all(names.filter(n => UUID_RE.test(n)).map(async n => {
      try {
        const m = await readJson<DemoMeta>(join(this.root, n, 'meta.json'))
        return m && typeof m === 'object' && m.id === n && typeof m.title === 'string' && typeof m.createdAt === 'string' ? m : null
      } catch { return null }
    }))
    const metas = read.filter((m): m is DemoMeta => m !== null)
    return metas.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  async get(id: string): Promise<{ meta: DemoMeta; reportMd: string; history: HistoryEntry[] }> {
    assertId(id)
    const dir = join(this.root, id)
    const meta = await readJson<DemoMeta>(join(dir, 'meta.json'))
    const reportMd = await readFile(join(dir, 'report.md'), 'utf8').catch(() => '')
    const history = await readJson<HistoryEntry[]>(join(dir, 'history.json')).catch(() => [])
    return { meta, reportMd, history }
  }

  async importFromWorkdir(workdir: string, job: Job): Promise<DemoMeta> {
    const out = join(workdir, 'output')
    let result: ResultJson
    let htmlPath: string
    try {
      result = await readJson<ResultJson>(join(out, 'result.json'))
      htmlPath = await this.newestHtml(out)
    } catch {
      throw new Error('no_demo')
    }
    const t = result.tests
    if (!(t && t.validator === true && t.walk === true && t.inconsistent === 0)) throw new Error('tests_failed')
    let report: Buffer
    try { report = await readFile(join(out, 'report.md')) } catch { throw new Error('no_demo') }

    const now = new Date().toISOString()
    const revId = job.input.reviseDemoId
    let id: string = randomUUID()
    let createdAt = now
    let history: HistoryEntry[] = []
    let revising = false
    if (revId) {
      try {
        const old = await this.get(revId)
        id = revId
        createdAt = old.meta.createdAt
        history = old.history
        revising = true
      } catch { /* old demo gone: create new */ }
    }
    const durationMs = job.startedAt && job.endedAt ? Date.parse(job.endedAt) - Date.parse(job.startedAt) : 0
    const stageMs = job.stageTimes ? stageDurations(job.stageTimes, Date.parse(job.endedAt ?? now)) : {}
    const timing = Object.keys(stageMs).length ? { stageMs } : {}
    history.push(revising
      ? { at: now, kind: 'revised', text: job.input.reviseText, durationMs, ...timing }
      : { at: now, kind: 'created', durationMs, ...timing })

    // result.json is written by the model: never trust its types.
    const str = (v: unknown, fallback: string): string => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 300) : fallback)
    const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : 0)
    const meta: DemoMeta = {
      id, title: str(result.title, 'Demo'), vendor: str(result.vendor, ''),
      language: job.input.language, audience: job.input.audience,
      chapters: count(result.chapters), steps: count(result.steps),
      ...(job.input.source.kind === 'url' ? { sourceUrl: job.input.source.url } : {}),
      createdAt, updatedAt: now, skillVersion: this.skillVersion,
      tests: { validator: t.validator, walk: t.walk, inconsistent: t.inconsistent },
      ...(job.sessionId ? { sessionId: job.sessionId } : {}),
    }
    const dir = join(this.root, id)
    await mkdir(dir, { recursive: true })
    await writeAtomic(join(dir, 'demo.html'), await readFile(htmlPath))
    await writeAtomic(join(dir, 'report.md'), report)
    await writeAtomic(join(dir, 'history.json'), JSON.stringify(history, null, 2))
    await writeAtomic(join(dir, 'meta.json'), JSON.stringify(meta, null, 2))
    return meta
  }

  async exportHtml(id: string, targetPath: string): Promise<void> {
    assertId(id)
    await copyFile(join(this.root, id, 'demo.html'), targetPath)
  }

  private async newestHtml(out: string): Promise<string> {
    const files = (await readdir(out)).filter(f => f.toLowerCase().endsWith('.html'))
    if (!files.length) throw new Error('no html')
    const withTime = await Promise.all(files.map(async f => ({ f, m: (await stat(join(out, f))).mtimeMs })))
    withTime.sort((a, b) => b.m - a.m)
    return join(out, withTime[0].f)
  }
}
