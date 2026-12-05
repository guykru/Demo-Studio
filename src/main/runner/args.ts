import { basename } from 'node:path'
import type { Job } from '../../shared/types'

export const ALLOWED =
  'Read,Edit,Write,Glob,Grep,WebFetch,WebSearch,Bash(node *),Bash(python *),Bash(python3 *),Bash(ffmpeg *),Bash(ls *),Bash(mkdir *),Bash(cp *)'

/** Base name of a video path, independent of the host platform's separator. */
export function inputBasename(p: string): string {
  return basename(p.replace(/\\/g, '/'))
}

const oneLine = (t: string) => t.replace(/\r?\n/g, ' ')

export function buildClaudeArgs(job: Job): string[] {
  const i = job.input
  const lines = ['/demo-from-video']
  lines.push(i.source.kind === 'url' ? `Video: ${i.source.url}` : `Videodatei: input/${inputBasename(i.source.path)}`)
  lines.push(`Sprache: ${i.language}`, `Zielgruppe: ${i.audience}`)
  if (i.note) lines.push(`Notiz: ${oneLine(i.note)}`)
  if (i.reviseDemoId && i.reviseText) lines.push(`Überarbeite die Demo in output/: ${oneLine(i.reviseText)}`)
  lines.push('Desktop-Modus: Befolge references/DESKTOP.md.')
  const args = ['-p', lines.join('\n'), '--output-format', 'stream-json', '--verbose',
    '--permission-mode', 'acceptEdits', '--permission-prompts', 'none', '--allowedTools', ALLOWED]
  if (i.reviseDemoId && job.sessionId) args.push('--resume', job.sessionId)
  return args
}
