import { _electron as electron, type ElectronApplication } from '@playwright/test'
import { chmod, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

/**
 * Makes the first-start checks pass so the onboarding does not cover the library:
 * a fake `claude` on PATH that answers the login probe, and a Playwright-style chromium marker in userData.
 */
export async function seedHealthyEnv(userData: string): Promise<Record<string, string>> {
  const bin = await mkdtemp(join(tmpdir(), 'ds-bin-'))
  if (process.platform === 'win32') {
    // Only a real claude.exe counts on Windows: compile a tiny stand-in with the .NET Framework compiler every runner has.
    const src = join(bin, 'claude.cs')
    await writeFile(src, 'class P{static void Main(string[] a){System.Console.WriteLine(a.Length>0&&a[0]=="--version"?"1.0.0 (fake)":"{\\"type\\":\\"result\\",\\"is_error\\":false,\\"result\\":\\"OK\\"}");}}')
    const csc = join(process.env['WINDIR'] ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
    execFileSync(csc, ['/nologo', `/out:${join(bin, 'claude.exe')}`, src])
  } else {
    const claude = join(bin, 'claude')
    await writeFile(claude, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "1.0.0 (fake)"; else echo \'{"type":"result","is_error":false,"result":"OK"}\'; fi\n')
    await chmod(claude, 0o755)
  }
  const chromium = join(userData, 'browsers', 'chromium-1')
  await mkdir(chromium, { recursive: true })
  await writeFile(join(chromium, 'INSTALLATION_COMPLETE'), '')
  const pathKey = Object.keys(process.env).find(k => k.toLowerCase() === 'path') ?? 'PATH'
  return { ...(process.env as Record<string, string>), [pathKey]: `${bin}${delimiter}${process.env[pathKey] ?? ''}` }
}

/**
 * Launches the dev build ('.') or, when DS_APP_PATH is set, the packaged executable
 * (e.g. dist/linux-unpacked/demo-studio, "dist/mac-arm64/Demo Studio.app/Contents/MacOS/Demo Studio", dist/win-unpacked/Demo Studio.exe).
 */
export function launchApp(userData: string, env: Record<string, string>): Promise<ElectronApplication> {
  const exe = process.env['DS_APP_PATH']
  const flags = [`--user-data-dir=${userData}`, '--no-sandbox']
  return exe
    ? electron.launch({ executablePath: exe, args: flags, env })
    : electron.launch({ args: ['.', ...flags], env })
}
