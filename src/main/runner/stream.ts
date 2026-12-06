export type StreamEvent =
  | { type: 'init'; sessionId: string }
  | { type: 'retry'; error: string }
  | { type: 'result'; ok: boolean; text: string; costUsd?: number }

export function parseStreamLine(line: string): StreamEvent | null {
  let o: Record<string, unknown>
  try { o = JSON.parse(line) } catch { return null }
  if (!o || typeof o !== 'object') return null
  if (o.type === 'system' && o.subtype === 'init' && typeof o.session_id === 'string')
    return { type: 'init', sessionId: o.session_id }
  if (o.type === 'system' && o.subtype === 'api_retry')
    return { type: 'retry', error: String(o.error ?? '') }
  if (o.type === 'result') {
    return {
      type: 'result',
      ok: !o.is_error && o.subtype === 'success',
      text: typeof o.result === 'string' ? o.result : '',
      ...(typeof o.total_cost_usd === 'number' ? { costUsd: o.total_cost_usd } : {}),
    }
  }
  return null
}

/** Login missing, expired or rejected (Claude Code wording varies by version, e.g. "Failed to authenticate: OAuth session expired"). */
export const AUTH_RE = /not logged in|please run \/login|\/login\b|invalid api key|authenticat|oauth|session expired|token (?:has )?expired|unauthori[sz]ed|\b401\b/i

/**
 * Usage or rate limit reached. Claude Code's wording varies by version and plan ("Claude AI usage limit reached",
 * "You've hit your session limit · resets 3pm", "5-hour limit reached", "You've reached your weekly limit").
 */
export const LIMIT_RE = /usage limit|limit reached|rate limit|(?:hit|reached|exceeded) your (?:[\w-]+ ){0,3}limit|limit\b.{0,40}\bresets?\b|out of (?:extra )?usage/i

export function mapResult(events: StreamEvent[], stderr = ''): 'done' | 'failed' | 'needs_login' | 'paused_limit' {
  const retries = events.filter((e): e is Extract<StreamEvent, { type: 'retry' }> => e.type === 'retry')
  const results = events.filter((e): e is Extract<StreamEvent, { type: 'result' }> => e.type === 'result')
  const okResult = results.some(r => r.ok)
  if (retries.some(r => r.error === 'authentication_failed' || r.error === 'oauth_org_not_allowed')) return 'needs_login'
  if (results.some(r => !r.ok && AUTH_RE.test(r.text))) return 'needs_login'
  if (!okResult && AUTH_RE.test(stderr)) return 'needs_login'
  if (!okResult && retries.some(r => r.error === 'rate_limit')) return 'paused_limit'
  if (results.some(r => !r.ok && LIMIT_RE.test(r.text))) return 'paused_limit'
  return okResult ? 'done' : 'failed'
}
