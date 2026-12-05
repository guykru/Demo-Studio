import type { JobInput } from './types'

const VIDEO_EXT = new Set(['mp4', 'mov', 'm4v', 'webm', 'mkv'])

export type SourceResult =
  | { ok: true; source: JobInput['source'] }
  | { ok: false; reason: 'not_url' | 'not_video_file' | 'relative_path' }

const stripQuotes = (s: string): string => {
  const m = /^(["'])(.*)\1$/s.exec(s)
  return m ? m[2].trim() : s
}

// "youtube.com/watch?v=x", "www.example.com", "vimeo.com?x" (no scheme).
const BARE_DOMAIN = /^(?:www\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}(?:[/?#]\S*)?$/i

export function validateSource(input: string): SourceResult {
  let s = stripQuotes(input.trim())
  const isAbsPath = s.startsWith('/') || /^[A-Za-z]:[\\/]/.test(s) || s.startsWith('\\\\')
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(s)
  if (!isAbsPath && !hasScheme && !/\s/.test(s)) {
    const bare = /^www\./i.test(s) || /^[^/?#]+[/?#]/.test(s)
    const ext = /\.([A-Za-z0-9]+)$/.exec(s)
    const isFileLike = !!ext && !/[/?#]/.test(s) && VIDEO_EXT.has(ext[1].toLowerCase())
    if (bare && !isFileLike && BARE_DOMAIN.test(s)) s = `https://${s}`
  }
  if (/^https?:\/\/\S+$/i.test(s)) {
    try {
      new URL(s)
      return { ok: true, source: { kind: 'url', url: s } }
    } catch {
      return { ok: false, reason: 'not_url' }
    }
  }
  const looksLikePath = isAbsPath || /\.[A-Za-z0-9]+$/.test(s)
  if (!looksLikePath || hasScheme) return { ok: false, reason: 'not_url' }
  const m = /\.([A-Za-z0-9]+)$/.exec(s)
  if (!m || !VIDEO_EXT.has(m[1].toLowerCase())) return { ok: false, reason: 'not_video_file' }
  if (!isAbsPath) return { ok: false, reason: 'relative_path' }
  return { ok: true, source: { kind: 'file', path: s } }
}
