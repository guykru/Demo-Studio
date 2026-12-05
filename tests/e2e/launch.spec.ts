import { test, expect, _electron as electron } from '@playwright/test'

test('app opens a window', async () => {
  const app = await electron.launch({ args: ['.'] })
  const win = await app.firstWindow()
  expect(await win.title()).toBe('Demo Studio')
  await app.close()
})
