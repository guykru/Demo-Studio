import type { JobInput } from '../../shared/types'

const VIDEO_EXT = new Set(['mp4', 'mov', 'm4v', 'webm', 'mkv'])

export type SourceResult =
  | { ok: true; source: JobInput['source'] }
  | { ok: false; reason: 'not_url' | 'not_video_file' }

export function validateSource(input: string): SourceResult {
  const s = input.trim()
  if (/^https?:\/\/\S+$/i.test(s)) {
    try {
      new URL(s)
      return { ok: true, source: { kind: 'url', url: s } }
    } catch {
      return { ok: false, reason: 'not_url' }
    }
  }
  const looksLikePath = s.startsWith('/') || /^[A-Za-z]:[\\/]/.test(s) || /\.[A-Za-z0-9]+$/.test(s)
  if (!looksLikePath || /^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return { ok: false, reason: 'not_url' }
  const m = /\.([A-Za-z0-9]+)$/.exec(s)
  if (m && VIDEO_EXT.has(m[1].toLowerCase())) return { ok: true, source: { kind: 'file', path: s } }
  return { ok: false, reason: 'not_video_file' }
}
