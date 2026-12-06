import { test, expect, _electron as electron } from '@playwright/test'

test('app opens a window', async () => {
  const app = await electron.launch({ args: ['.'] })
  const win = await app.firstWindow()
  expect(await win.title()).toBe('Demo Studio')
  // The built window carries a Content Security Policy and still renders under it.
  const csp = await win.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')
  expect(csp).toContain("default-src 'none'")
  expect(csp).toContain("script-src 'self'")
  await expect(win.locator('#root > *').first()).toBeVisible()
  await app.close()
})
