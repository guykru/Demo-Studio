import { describe, it, expect } from 'vitest'
import { validateSource } from '../../src/main/queue/source'

describe('validateSource', () => {
  it.each([
    'https://www.youtube.com/watch?v=abc123',
    'https://youtu.be/abc123',
    'https://vimeo.com/123',
    'https://example.com/some/page',
    'http://example.com/video',
  ])('accepts url %s', (u) => {
    expect(validateSource(u)).toEqual({ ok: true, source: { kind: 'url', url: u } })
  })
  it('trims input', () => {
    expect(validateSource('  https://vimeo.com/1 \n')).toEqual({ ok: true, source: { kind: 'url', url: 'https://vimeo.com/1' } })
  })
  it.each(['ftp://x', 'hello', '', '   '])('rejects %j as not_url', (s) => {
    expect(validateSource(s)).toEqual({ ok: false, reason: 'not_url' })
  })
  it.each(['/home/u/a.mp4', '/x/a.MOV', 'C:\\v\\a.m4v', '/x/a.webm', '/x/a.mkv', 'clip.mp4'])('accepts file %s', (p) => {
    expect(validateSource(p)).toEqual({ ok: true, source: { kind: 'file', path: p } })
  })
  it.each(['/x/doc.pdf', 'C:\\x\\a.txt', '/x/noext.', 'a.pdf'])('rejects %s as not_video_file', (p) => {
    expect(validateSource(p)).toEqual({ ok: false, reason: 'not_video_file' })
  })
  it('rejects absolute path without extension as not_video_file', () => {
    expect(validateSource('/x/video')).toEqual({ ok: false, reason: 'not_video_file' })
  })
})
