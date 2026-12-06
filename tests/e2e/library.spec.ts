import { test, expect } from '@playwright/test'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApp, seedHealthyEnv } from './helpers'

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
  await writeFile(join(root, id, 'demo.html'), '<!doctype html><title>x</title><h1 id="hi">Hallo Demo</h1>')
  await writeFile(join(root, id, 'report.md'), '## Vor dem Kundentermin prüfen\n\nPreise in CHF.')
  await writeFile(join(userData, 'settings.json'), JSON.stringify({ language: 'de', libraryRoot: root }))
  const env = await seedHealthyEnv(userData)
  const app = await launchApp(userData, env)
  const win = await app.firstWindow()
  await win.getByRole('button', { name: /GitHub für Einsteiger/ }).click()
  await expect(win.getByRole('heading', { name: 'GitHub für Einsteiger' })).toBeVisible()
  await expect(win.getByRole('heading', { name: 'Vor dem Kundentermin prüfen' })).toBeVisible()
  const frame = win.locator('iframe')
  await expect(frame).toHaveAttribute('src', new RegExp(`^ds-demo://${id}/demo\\.html$`))
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts')
  // the custom protocol serves the demo, and nothing else
  await expect(win.frameLocator('iframe').locator('#hi')).toHaveText('Hallo Demo')
  const status = await app.evaluate(async ({ net }, u) => (await net.fetch(u)).status, `ds-demo://${id}/meta.json`)
  expect(status).toBe(404)
  // presenting loads the demo through the same protocol (never as a file:// page) and keeps it there
  const [show] = await Promise.all([app.waitForEvent('window'), win.getByRole('button', { name: 'Präsentieren' }).click()])
  await expect(show.locator('#hi')).toHaveText('Hallo Demo')
  expect(show.url()).toBe(`ds-demo://${id}/demo.html`)
  await show.evaluate(() => { location.href = 'file:///etc/hosts' }).catch(() => undefined)
  await show.waitForTimeout(300)
  expect(show.url()).toBe(`ds-demo://${id}/demo.html`)
  await app.close()
})
