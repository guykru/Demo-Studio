import { describe, expect, it } from 'vitest'
import { isAppNavigation, isDemoNavigation } from '../../src/main/navigation'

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

describe('isDemoNavigation', () => {
  const own = 'ds-demo://123e4567-e89b-42d3-a456-426614174000/demo.html'
  it('allows the demo itself (with hash/query)', () => {
    expect(isDemoNavigation(own, own)).toBe(true)
    expect(isDemoNavigation(own + '#c1s2', own)).toBe(true)
  })
  it('blocks other demos, files and web pages', () => {
    expect(isDemoNavigation('ds-demo://223e4567-e89b-42d3-a456-426614174000/demo.html', own)).toBe(false)
    expect(isDemoNavigation('ds-demo://123e4567-e89b-42d3-a456-426614174000/meta.json', own)).toBe(false)
    expect(isDemoNavigation('file:///etc/passwd', own)).toBe(false)
    expect(isDemoNavigation('https://example.com/demo.html', own)).toBe(false)
    expect(isDemoNavigation('not a url', own)).toBe(false)
  })
  it('never allows anything for a window that is not on a demo', () => {
    expect(isDemoNavigation('file:///a/demo.html', 'file:///a/demo.html')).toBe(false)
  })
})
