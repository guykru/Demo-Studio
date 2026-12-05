import { test, expect, _electron as electron } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('app starts and shows library hero, window.studio exposed', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'ds-e2e-'))
  const app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`, '--no-sandbox'] })
  const win = await app.firstWindow()
  await expect(win.getByRole('heading', { name: /Deine Demos\.|Your demos\./ })).toBeVisible()
  const keys = await win.evaluate(() => Object.keys(window.studio).sort())
  expect(keys).toEqual(['app', 'env', 'files', 'jobs', 'library', 'metrics', 'settings'])
  expect(await win.evaluate(() => window.studio.jobs.list())).toEqual([])
  expect(await win.evaluate(() => window.studio.settings.get().then(s => Object.keys(s).sort()))).toEqual(['language', 'libraryRoot'])
  expect(await win.evaluate(() => window.studio.jobs.add({ source: { kind: 'url', url: 'nope' }, language: 'de', audience: 'kunde' }))).toEqual({ ok: false, reason: 'not_url' })
  await app.close()
})
