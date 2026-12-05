import { chmod, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

/**
 * Makes the first-start checks pass so the onboarding does not cover the library:
 * a fake `claude` on PATH that answers the login probe, and a Playwright-style chromium marker in userData.
 */
export async function seedHealthyEnv(userData: string): Promise<Record<string, string>> {
  const bin = await mkdtemp(join(tmpdir(), 'ds-bin-'))
  const claude = join(bin, 'claude')
  await writeFile(claude, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "1.0.0 (fake)"; else echo \'{"type":"result","is_error":false,"result":"OK"}\'; fi\n')
  await chmod(claude, 0o755)
  const chromium = join(userData, 'browsers', 'chromium-1')
  await mkdir(chromium, { recursive: true })
  await writeFile(join(chromium, 'INSTALLATION_COMPLETE'), '')
  return { ...(process.env as Record<string, string>), PATH: `${bin}${delimiter}${process.env['PATH'] ?? ''}` }
}
