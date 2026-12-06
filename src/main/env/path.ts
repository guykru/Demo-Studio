import { existsSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { defaultExec, type Exec } from './exec'

/**
 * A macOS app started from Finder or the Dock gets a minimal PATH (/usr/bin:/bin:/usr/sbin:/sbin), not the
 * one from the user's shell. Claude Code installed with Homebrew or npm then is not found, and a claude that
 * is a Node script cannot find `node`. These are the usual install locations, added after the existing PATH.
 */
export function extraPathDirs(platform: NodeJS.Platform, home: string): string[] {
  if (platform === 'win32') return []
  const dirs = [join(home, '.local', 'bin'), join(home, '.claude', 'local')]
  if (platform === 'darwin') dirs.push('/opt/homebrew/bin')
  dirs.push('/usr/local/bin', join(home, '.npm-global', 'bin'), join(home, '.bun', 'bin'), join(home, '.volta', 'bin'))
  return dirs
}

/** `current` plus every dir of `add` it does not hold yet (existing ones only), in order. */
export function mergePath(current: string, add: string[], exists: (p: string) => boolean = existsSync, sep: string = delimiter): string {
  const have = current.split(sep).filter(Boolean)
  const seen = new Set(have)
  for (const d of add) {
    if (!d || seen.has(d) || !exists(d)) continue
    seen.add(d); have.push(d)
  }
  return have.join(sep)
}

const MARK = '__DS_PATH__'

/**
 * PATH as the user's login shell sees it (covers nvm, asdf, custom installs). Slow (starts the shell with the
 * user's profile), so it is only asked when claude was not found otherwise. Null when it cannot be read.
 */
export async function loginShellPath(o: { env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; exec?: Exec; timeoutMs?: number } = {}): Promise<string | null> {
  const env = o.env ?? process.env, platform = o.platform ?? process.platform
  if (platform === 'win32') return null
  const shell = env['SHELL'] || (platform === 'darwin' ? '/bin/zsh' : '/bin/sh')
  const r = await (o.exec ?? defaultExec)(shell, ['-ilc', `printf '%s%s%s' ${MARK} "$PATH" ${MARK}`], { env, timeoutMs: o.timeoutMs ?? 5_000 })
  const m = new RegExp(`${MARK}(.*?)${MARK}`, 's').exec(r.stdout ?? '')
  return m && m[1] ? m[1] : null
}
