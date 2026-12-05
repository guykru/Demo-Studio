import { test, expect, _electron as electron } from '@playwright/test'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('card click opens detail', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'ds-e2e-'))
  const root = await mkdtemp(join(tmpdir(), 'ds-lib-'))
  const id = '11111111-2222-4333-8444-555555555555'
  await mkdir(join(root, id), { recursive: true })
  const meta = {
    id, title: 'GitHub für Einsteiger', vendor: 'GITHUB', language: 'de', audience: 'kunde',
    chapters: 7, steps: 30, createdAt: '2026-11-19T10:00:00Z', updatedAt: '2026-11-19T10:00:00Z',
    skillVersion: 'test', tests: { validator: true, walk: true, inconsistent: 0 }
  }
  await writeFile(join(root, id, 'meta.json'), JSON.stringify(meta))
  await writeFile(join(userData, 'settings.json'), JSON.stringify({ language: 'de', libraryRoot: root }))
  const app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`, '--no-sandbox'] })
  const win = await app.firstWindow()
  await win.getByRole('button', { name: /GitHub für Einsteiger/ }).click()
  await expect(win.getByRole('heading', { name: 'GitHub für Einsteiger' })).toBeVisible()
  await app.close()
})
