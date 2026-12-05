import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Settings } from '../shared/types'

export const defaultLanguage = (locale: string): 'de' | 'en' => (/^de/i.test(locale) ? 'de' : 'en')

export class SettingsStore {
  constructor(private file: string, private defaults: Settings) {}

  async get(): Promise<Settings> {
    try {
      const j = JSON.parse(await readFile(this.file, 'utf8')) as Partial<Settings>
      return {
        language: j.language === 'de' || j.language === 'en' ? j.language : this.defaults.language,
        libraryRoot: typeof j.libraryRoot === 'string' && j.libraryRoot ? j.libraryRoot : this.defaults.libraryRoot,
      }
    } catch { return { ...this.defaults } }
  }

  async set(patch: Partial<Settings>): Promise<Settings> {
    const cur = await this.get()
    const next: Settings = {
      language: patch.language === 'de' || patch.language === 'en' ? patch.language : cur.language,
      libraryRoot: typeof patch.libraryRoot === 'string' && patch.libraryRoot.trim() ? patch.libraryRoot : cur.libraryRoot,
    }
    await mkdir(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    await writeFile(tmp, JSON.stringify(next, null, 2))
    await rename(tmp, this.file)
    return next
  }
}
