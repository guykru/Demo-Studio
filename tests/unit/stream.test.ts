import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseStreamLine, mapResult, type StreamEvent } from '../../src/main/runner/stream'

const fx = (n: string): StreamEvent[] =>
  readFileSync(join(__dirname, '../fixtures/stream', `${n}.jsonl`), 'utf8').split('\n')
    .map(parseStreamLine).filter((e): e is StreamEvent => e !== null)

describe('parseStreamLine', () => {
  it('parses init, retry and result lines from fixtures', () => {
    expect(fx('ok')).toEqual([
      { type: 'init', sessionId: 'sess-123' },
      { type: 'result', ok: true, text: 'Demo fertig.', costUsd: 0.42 },
    ])
    expect(fx('auth-fail')[1]).toEqual({ type: 'retry', error: 'authentication_failed' })
    expect(fx('error')[1]).toMatchObject({ type: 'result', ok: false })
  })
  it('returns null for invalid or irrelevant lines', () => {
    expect(parseStreamLine('not json')).toBeNull()
    expect(parseStreamLine('')).toBeNull()
    expect(parseStreamLine('{"type":"assistant"}')).toBeNull()
    expect(parseStreamLine('null')).toBeNull()
  })
})
describe('mapResult', () => {
  it('maps authentication_failed to needs_login', () => {
    expect(mapResult(fx('auth-fail'))).toBe('needs_login')
    expect(mapResult([{ type: 'retry', error: 'oauth_org_not_allowed' }])).toBe('needs_login')
    expect(mapResult([{ type: 'result', ok: false, text: 'Not logged in' }])).toBe('needs_login')
  })
  it('maps rate_limit to paused_limit', () => {
    expect(mapResult(fx('rate-limit'))).toBe('paused_limit')
    expect(mapResult([{ type: 'retry', error: 'rate_limit' }])).toBe('paused_limit')
    expect(mapResult([{ type: 'result', ok: false, text: 'usage limit reached' }])).toBe('paused_limit')
  })
  it('maps ok to done and others to failed', () => {
    expect(mapResult(fx('ok'))).toBe('done')
    expect(mapResult(fx('error'))).toBe('failed')
    expect(mapResult([])).toBe('failed')
  })
  it('knows the newer limit wordings', () => {
    for (const text of ["You've hit your session limit · resets 3pm", 'Claude AI usage limit reached|1765000000', '5-hour limit reached ∙ resets 2am', "You've reached your weekly limit"]) {
      expect(mapResult([{ type: 'result', ok: false, text }])).toBe('paused_limit')
    }
    expect(mapResult([{ type: 'result', ok: false, text: 'The video has no time limit.' }])).toBe('failed')
  })
  it('does not apply login/limit regexes to successful results', () => {
    expect(mapResult([{ type: 'result', ok: true, text: 'Demo zu SAML-Authentication und Rate Limit fertig' }])).toBe('done')
    expect(mapResult([{ type: 'retry', error: 'authentication_failed' }, { type: 'result', ok: true, text: 'x' }])).toBe('needs_login')
    expect(mapResult([{ type: 'result', ok: false, text: 'usage limit reached' }])).toBe('paused_limit')
  })
  it('maps expired OAuth session (result text or stderr) to needs_login', () => {
    const msg = 'Failed to authenticate: OAuth session expired and could not be refreshed'
    expect(mapResult([{ type: 'result', ok: false, text: msg }])).toBe('needs_login')
    expect(mapResult([], msg)).toBe('needs_login')
    expect(mapResult([], 'API Error: 401 Unauthorized')).toBe('needs_login')
    expect(mapResult([], 'some other crash')).toBe('failed')
    expect(mapResult([{ type: 'result', ok: true, text: 'done' }], msg)).toBe('done')
  })
})
