import { describe, it, expect } from 'vitest'
import { join } from 'node:path'
import { extraPathDirs, loginShellPath, mergePath } from '../../src/main/env/path'

describe('extraPathDirs', () => {
  it('covers Homebrew, npm and the native installer on macOS', () => {
    const d = extraPathDirs('darwin', '/Users/a')
    expect(d).toEqual(expect.arrayContaining(['/opt/homebrew/bin', '/usr/local/bin', join('/Users/a', '.local', 'bin')]))
  })
  it('adds nothing on Windows', () => {
    expect(extraPathDirs('win32', 'C:\\Users\\a')).toEqual([])
  })
})

describe('mergePath', () => {
  it('appends only existing dirs that are not there yet, keeping the order', () => {
    const exists = (p: string) => p !== '/gone'
    expect(mergePath('/usr/bin:/bin', ['/opt/homebrew/bin', '/bin', '/gone', '/opt/homebrew/bin', ''], exists, ':'))
      .toBe('/usr/bin:/bin:/opt/homebrew/bin')
  })
  it('works from an empty PATH', () => {
    expect(mergePath('', ['/a'], () => true, ':')).toBe('/a')
  })
})

describe('loginShellPath', () => {
  it('reads PATH from the login shell, ignoring whatever the profile prints', async () => {
    const exec = async (cmd: string, args: string[]) => {
      expect(cmd).toBe('/bin/zsh'); expect(args[0]).toBe('-ilc')
      return { code: 0, stdout: 'Welcome!\n__DS_PATH__/a:/b c/bin__DS_PATH__' }
    }
    expect(await loginShellPath({ env: { SHELL: '/bin/zsh' }, platform: 'darwin', exec })).toBe('/a:/b c/bin')
  })
  it('null on Windows, on a timeout or without output', async () => {
    expect(await loginShellPath({ platform: 'win32', exec: async () => { throw new Error('must not run') } })).toBeNull()
    expect(await loginShellPath({ env: {}, platform: 'linux', exec: async () => ({ code: null, stdout: '', timedOut: true }) })).toBeNull()
  })
})
