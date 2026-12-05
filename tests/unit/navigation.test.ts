import { describe, expect, it } from 'vitest'
import { isAppNavigation } from '../../src/main/navigation'

describe('isAppNavigation', () => {
  const packaged = 'file:///opt/app/out/renderer/index.html'
  it('allows the packaged index.html (with hash/query)', () => {
    expect(isAppNavigation(packaged, { appUrl: packaged })).toBe(true)
    expect(isAppNavigation(packaged + '#/queue', { appUrl: packaged })).toBe(true)
  })
  it('blocks arbitrary file:// urls', () => {
    expect(isAppNavigation('file:///home/u/video.mp4', { appUrl: packaged })).toBe(false)
    expect(isAppNavigation('file:///opt/app/out/renderer/other.html', { appUrl: packaged })).toBe(false)
  })
  it('allows only the dev server origin in dev', () => {
    const dev = { appUrl: 'http://localhost:5173/', devUrl: 'http://localhost:5173/' }
    expect(isAppNavigation('http://localhost:5173/#x', dev)).toBe(true)
    expect(isAppNavigation('http://localhost:5173.evil.com/', dev)).toBe(false)
    expect(isAppNavigation('file:///home/u/video.mp4', dev)).toBe(false)
    expect(isAppNavigation('https://example.com/', dev)).toBe(false)
  })
  it('blocks garbage', () => {
    expect(isAppNavigation('not a url', { appUrl: packaged })).toBe(false)
  })
})
