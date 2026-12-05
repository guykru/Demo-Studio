import { describe, it, expect, vi } from 'vitest'
import { tarCommand, moveDir, PBS_TAG, PBS_PYTHON, assetName } from '../../scripts/fetch-python.mjs'

describe('tarCommand', () => {
  it('uses the Windows system bsdtar explicitly on win32', () => {
    expect(tarCommand('win32', { SystemRoot: 'C:\\Windows' })).toBe('C:\\Windows\\System32\\tar.exe')
  })
  it('falls back to windir, then C:\\Windows, on win32', () => {
    expect(tarCommand('win32', { windir: 'D:\\Win' })).toBe('D:\\Win\\System32\\tar.exe')
    expect(tarCommand('win32', {})).toBe('C:\\Windows\\System32\\tar.exe')
  })
  it('uses plain tar elsewhere', () => {
    expect(tarCommand('darwin', {})).toBe('tar')
    expect(tarCommand('linux', { SystemRoot: 'C:\\Windows' })).toBe('tar')
  })
})

describe('moveDir', () => {
  it('renames when possible', async () => {
    const fs = { rename: vi.fn().mockResolvedValue(undefined), cp: vi.fn(), rm: vi.fn() }
    await moveDir('a', 'b', fs)
    expect(fs.rename).toHaveBeenCalledWith('a', 'b')
    expect(fs.cp).not.toHaveBeenCalled()
  })
  it('copies then removes the source on EXDEV', async () => {
    const err = Object.assign(new Error('cross-device'), { code: 'EXDEV' })
    const fs = { rename: vi.fn().mockRejectedValue(err), cp: vi.fn().mockResolvedValue(undefined), rm: vi.fn().mockResolvedValue(undefined) }
    await moveDir('a', 'b', fs)
    expect(fs.cp).toHaveBeenCalledWith('a', 'b', { recursive: true })
    expect(fs.rm).toHaveBeenCalledWith('a', { recursive: true, force: true })
  })
  it('rethrows other errors', async () => {
    const err = Object.assign(new Error('nope'), { code: 'EACCES' })
    const fs = { rename: vi.fn().mockRejectedValue(err), cp: vi.fn(), rm: vi.fn() }
    await expect(moveDir('a', 'b', fs)).rejects.toThrow('nope')
    expect(fs.cp).not.toHaveBeenCalled()
  })
})

describe('pins', () => {
  it('default pins and asset naming', () => {
    if (!process.env.PBS_TAG) expect(PBS_TAG).toBe('20261026')
    if (!process.env.PBS_PYTHON) expect(PBS_PYTHON).toBe('3.12.16')
    expect(assetName('linux', 'x64')).toBe(`cpython-${PBS_PYTHON}+${PBS_TAG}-x86_64-unknown-linux-gnu-install_only.tar.gz`)
  })
})
