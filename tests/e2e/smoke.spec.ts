import { test, expect } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApp, seedHealthyEnv } from './helpers'

test('app starts and shows library hero, window.studio exposed', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'ds-e2e-'))
  const env = await seedHealthyEnv(userData)
  const app = await launchApp(userData, env)
  const win = await app.firstWindow()
  await expect(win.getByRole('heading', { name: /Deine Demos\.|Your demos\./ })).toBeVisible()
  const keys = await win.evaluate(() => Object.keys(window.studio).sort())
  expect(keys).toEqual(['app', 'env', 'files', 'jobs', 'library', 'metrics', 'queue', 'settings', 'update'])
  expect(await win.evaluate(() => window.studio.jobs.list())).toEqual([])
  expect(await win.evaluate(() => window.studio.queue.state())).toEqual({ paused: false, reason: null })
  expect(await win.evaluate(() => window.studio.settings.get().then(s => Object.keys(s).sort()))).toEqual(['language', 'libraryRoot'])
  expect(await win.evaluate(() => window.studio.jobs.add({ source: { kind: 'url', url: 'nope' }, language: 'de', audience: 'kunde' }))).toEqual({ ok: false, reason: 'not_url' })
  // Login status from main is visible in the top bar from the start.
  await expect(win.getByTestId('claude-status')).toHaveAttribute('data-state', 'logged_in')
  expect(await win.evaluate(() => window.studio.env.status())).toEqual({ state: 'logged_in' })
  await app.close()
})

test('first start without claude shows the setup instead of blocking silently', async () => {
  test.skip(process.platform === 'win32', 'PATH/HOME isolation is POSIX-specific')
  const userData = await mkdtemp(join(tmpdir(), 'ds-e2e-'))
  const home = await mkdtemp(join(tmpdir(), 'ds-home-'))
  const app = await launchApp(userData, { ...(process.env as Record<string, string>), PATH: '/nonexistent', HOME: home, SHELL: '/nonexistent' })
  const win = await app.firstWindow()
  await expect(win.getByRole('heading', { name: /Einrichtung\.|Setup\./ })).toBeVisible()
  await expect(win.getByRole('button', { name: /Installationsseite öffnen|Open install page/ })).toBeVisible()
  expect(await win.evaluate(() => window.studio.queue.state())).toEqual({ paused: true, reason: 'no_claude' })
  await expect(win.getByTestId('claude-status')).toHaveAttribute('data-state', 'missing')
  await expect(win.getByText(/Die Anmeldung ist möglich, sobald Claude Code installiert ist|You can sign in once Claude Code is installed/)).toBeVisible()
  expect(await win.evaluate(() => window.studio.env.openLogin())).toEqual({ ok: false, reason: 'no_claude' })
  await app.close()
})
