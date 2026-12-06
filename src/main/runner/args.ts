import { basename } from 'node:path'
import type { Job } from '../../shared/types'

/**
 * What the build may do without a prompt (a prompt nobody answers is a denial).
 * - Reading and editing files inside the job folder needs no rule: reads there are free and `acceptEdits` covers
 *   the edits. The bare names `Read`, `Edit`, `Write` are left out on purpose: they would allow every file on disk.
 * - `node`, `python`, `ffmpeg`, `cp`, `mkdir` are the guarded shims on PATH (runner/guard.cjs): they only run the
 *   skill's own scripts and only touch the job folder, whatever arguments Claude passes.
 * - `Agent` runs subagents (parallel fact-check, see the skill's DESKTOP.md); Claude Code before v2.1.63 called
 *   it `Task`, which newer versions still accept as an alias.
 */
export const ALLOWED =
  'WebFetch,WebSearch,Agent,Task,Bash(node *),Bash(python *),Bash(python3 *),Bash(ffmpeg *),Bash(cp *),Bash(mkdir *)'

/** Model alias for builds: Sonnet is about twice as fast as Opus for this workload (owner's choice, 05.12.2026). */
export const BUILD_MODEL = 'sonnet'

/** Base name of a video path, independent of the host platform's separator. */
export function inputBasename(p: string): string {
  return basename(p.replace(/\\/g, '/'))
}

const oneLine = (t: string) => t.replace(/\r?\n/g, ' ')

export interface ClaudeArgOpts {
  /** Pass `--permission-prompts none` (only Claude Code v2.1.259+ knows it; older print mode denies unanswerable prompts anyway). */
  permissionPrompts?: boolean
}

export function buildClaudeArgs(job: Job, opts: ClaudeArgOpts = {}): string[] {
  const i = job.input
  const lines = ['/demo-from-video']
  lines.push(i.source.kind === 'url' ? `Video: ${i.source.url}` : `Videodatei: input/${inputBasename(i.source.path)}`)
  lines.push(`Sprache: ${i.language}`, `Zielgruppe: ${i.audience}`)
  if (i.note) lines.push(`Notiz: ${oneLine(i.note)}`)
  if (i.reviseDemoId && i.reviseText) lines.push(`Überarbeite die Demo in output/: ${oneLine(i.reviseText)}`)
  lines.push('Desktop-Modus: Befolge references/DESKTOP.md.')
  const args = ['-p', lines.join('\n'), '--output-format', 'stream-json', '--verbose',
    '--model', BUILD_MODEL, '--permission-mode', 'acceptEdits', '--allowedTools', ALLOWED,
    // The build needs no MCP server: the user's own servers would only slow the start and fill the context.
    '--strict-mcp-config']
  if (opts.permissionPrompts) args.push('--permission-prompts', 'none')
  if (i.reviseDemoId && job.sessionId) args.push('--resume', job.sessionId)
  return args
}
