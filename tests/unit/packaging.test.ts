import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const root = join(__dirname, '../..')
const yml = readFileSync(join(root, 'electron-builder.yml'), 'utf8')
const require = createRequire(import.meta.url)

describe('electron-builder config', () => {
  it('unpacks playwright next to playwright-core (NODE_PATH points at app.asar.unpacked/node_modules)', () => {
    const unpack = yml.slice(yml.indexOf('asarUnpack:')).split('\n').slice(1).filter(l => /^\s+-/.test(l))
    expect(unpack.map(l => l.trim())).toEqual(expect.arrayContaining([
      '- node_modules/playwright/**', '- node_modules/playwright-core/**', '- node_modules/ffmpeg-static/**',
    ]))
  })
  it('ad-hoc signs the mac app after packing', () => {
    expect(yml).toMatch(/^afterPack: \.\/scripts\/after-pack\.cjs$/m)
  })
})

describe('app icon', () => {
  it('is configured for both platforms and the files exist', () => {
    expect(yml).toMatch(/^  icon: build\/icon\.icns$/m)
    expect(yml).toMatch(/^  icon: build\/icon\.ico$/m)
    // Editing the executable must stay on, or the Windows .exe keeps Electron's icon.
    expect(yml).not.toMatch(/signAndEditExecutable:\s*false/)
    expect(readFileSync(join(root, 'build/icon.icns')).subarray(0, 4).toString()).toBe('icns')
    expect([...readFileSync(join(root, 'build/icon.ico')).subarray(0, 4)]).toEqual([0, 0, 1, 0])
  })
})

describe('after-pack hook', () => {
  const { adhocSign } = require(join(root, 'scripts/after-pack.cjs')) as {
    adhocSign(ctx: unknown, exec: (cmd: string, args: string[]) => void): void
  }
  const ctx = (platform: string) => ({
    electronPlatformName: platform, appOutDir: '/out/mac-arm64',
    packager: { appInfo: { productFilename: 'Demo Studio' } },
  })
  it('runs codesign --force --deep --sign - on the .app for darwin', () => {
    const exec = vi.fn()
    adhocSign(ctx('darwin'), exec)
    expect(exec).toHaveBeenCalledWith('codesign', ['--force', '--deep', '--sign', '-', join('/out/mac-arm64', 'Demo Studio.app')])
  })
  it('does nothing for windows', () => {
    const exec = vi.fn()
    adhocSign(ctx('win32'), exec)
    expect(exec).not.toHaveBeenCalled()
  })
})
