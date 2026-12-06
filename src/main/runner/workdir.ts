import { access, chmod, copyFile, cp, mkdir, open, readdir, rm, writeFile } from 'node:fs/promises'
import { basename, delimiter, dirname, join } from 'node:path'
import GUARD_SOURCE from './guard.cjs?raw'
import { UUID_RE } from '../library/store'
import type { Job } from '../../shared/types'
import { inputBasename } from './args'
import type { RuntimePaths } from './runtime-types'

/**
 * Folder of a job's command shims and guard configuration. It sits beside the job folders, not inside one:
 * the build may write anywhere in its job folder, and must not be able to replace its own guard.
 */
export const toolsDir = (workdir: string): string => join(dirname(dirname(workdir)), 'job-tools', basename(workdir))
const guardFile = (workdir: string): string => join(dirname(toolsDir(workdir)), 'guard.cjs')

/**
 * Claude Code settings of a job folder. The file tools stay inside the job folder, a prompt nobody can answer
 * is a denial, and the usual credential folders are refused by name as well (for Claude Code versions that
 * do not know `blockReadsOutsideWorkingDirectories` yet).
 */
export const JOB_SETTINGS = {
  permissions: {
    denyInsteadOfPrompting: true,
    blockReadsOutsideWorkingDirectories: true,
    deny: ['~/.ssh/**', '~/.aws/**', '~/.azure/**', '~/.gnupg/**', '~/.config/gh/**', '~/.config/gcloud/**', '~/.docker/**', '~/.kube/**',
      '~/.netrc', '~/.npmrc', '~/.git-credentials', '~/Library/Keychains/**'].map(p => `Read(${p})`),
  },
}

const exists = (p: string): Promise<boolean> => access(p).then(() => true, () => false)

export async function prepareWorkdir(
  job: Job, skillDir: string, jobsRoot: string, runtime: RuntimePaths,
  libraryRoot?: string, platform: NodeJS.Platform = process.platform,
): Promise<string> {
  const rev = job.input.reviseDemoId
  if (rev && !UUID_RE.test(rev)) throw new Error('bad_id')
  if (job.workdirOf !== undefined && !UUID_RE.test(job.workdirOf)) throw new Error('bad_id')
  // A revise runs in the original job's directory: Claude Code finds sessions (--resume) per project directory.
  const wd = join(jobsRoot, job.workdirOf ?? job.id)
  await mkdir(wd, { recursive: true })
  await cp(skillDir, join(wd, '.claude', 'skills', 'demo-from-video'), { recursive: true })
  await writeFile(join(wd, '.claude', 'settings.json'), JSON.stringify(JOB_SETTINGS, null, 2))
  await mkdir(join(wd, 'working'), { recursive: true })
  await mkdir(join(wd, 'output'), { recursive: true })
  await rm(join(wd, 'status.json'), { force: true })
  await rm(join(wd, 'output', 'result.json'), { force: true })
  for (const f of await readdir(join(wd, 'output'))) if (f.toLowerCase().endsWith('.html')) await rm(join(wd, 'output', f), { force: true })
  const src = job.input.source
  if (src.kind === 'file') {
    await mkdir(join(wd, 'input'), { recursive: true })
    const target = join(wd, 'input', inputBasename(src.path))
    // A revise runs in the original folder, which still holds the video: the original file may be gone by now.
    await copyFile(src.path, target).catch(async (e: unknown) => { if (!rev || !(await exists(target))) throw e })
  }
  if (rev && libraryRoot) {
    await copyFile(join(libraryRoot, rev, 'demo.html'), join(wd, 'output', 'demo.html'))
    await copyFile(join(libraryRoot, rev, 'report.md'), join(wd, 'output', 'report.md')).catch(() => undefined) // the report is optional
  }
  await rm(join(wd, 'bin'), { recursive: true, force: true }) // shims of older app versions lived inside the job folder
  await writeShims(wd, skillDir, runtime, platform)
  return wd
}

/**
 * Writes the guard, its configuration and the shims `node`, `python`, `python3`, `ffmpeg`, `cp`, `mkdir`. Each shim
 * hands its arguments to the guard (see guard.cjs), which decides what may run. All of it is read-only.
 */
async function writeShims(wd: string, skillDir: string, rt: RuntimePaths, platform: NodeJS.Platform): Promise<void> {
  const bin = toolsDir(wd), guard = guardFile(wd), cfg = join(bin, 'guard.json')
  for (const p of [rt.electron, rt.python, rt.ffmpeg, guard, cfg]) if (p && /["$`%]/.test(p)) throw new Error('unsafe_path')
  await rm(bin, { recursive: true, force: true, maxRetries: 3 })
  await mkdir(bin, { recursive: true })
  await rm(guard, { force: true })
  await writeFile(guard, GUARD_SOURCE, { mode: 0o444 })
  await writeFile(cfg, JSON.stringify({
    workdir: wd, skill: skillDir, node: rt.electron,
    ...(rt.python ? { python: rt.python } : {}), ...(rt.ffmpeg ? { ffmpeg: rt.ffmpeg } : {}), ...(rt.nodePath ? { nodePath: rt.nodePath } : {}),
  }, null, 2), { mode: 0o444 })
  const kinds: [string, string][] = [['node', 'node'], ['cp', 'cp'], ['mkdir', 'mkdir']]
  if (rt.python) kinds.push(['python', 'python'], ['python3', 'python'])
  if (rt.ffmpeg) kinds.push(['ffmpeg', 'ffmpeg'])
  // NODE_OPTIONS is emptied before the guard starts: it could load other code into the guard itself.
  const sh = (p: string): string => (platform === 'win32' ? p.replace(/\\/g, '/') : p)
  for (const [name, kind] of kinds) {
    if (platform === 'win32') {
      await writeFile(join(bin, `${name}.cmd`), `@set NODE_OPTIONS=&set ELECTRON_RUN_AS_NODE=1& "${rt.electron}" "${guard}" "${cfg}" ${kind} -- %*\r\n`, { mode: 0o444 })
    }
    const p = join(bin, name)
    await writeFile(p, `#!/bin/sh\nNODE_OPTIONS= ELECTRON_RUN_AS_NODE=1 exec "${sh(rt.electron)}" "${sh(guard)}" "${sh(cfg)}" ${kind} -- "$@"`)
    await chmod(p, 0o555)
  }
}

export function buildEnv(
  workdir: string, rt: RuntimePaths, baseEnv: NodeJS.ProcessEnv, sep: string = delimiter,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...baseEnv }
  const pk = Object.keys(baseEnv).find(k => k.toLowerCase() === 'path') ?? 'PATH'
  env[pk] = toolsDir(workdir) + sep + (baseEnv[pk] ?? '')
  env.DEMO_STUDIO = '1'
  env.DS_WORKDIR = workdir
  env.DS_NODE = rt.electron
  if (rt.python) env.DS_PYTHON = rt.python
  // The bundled Python sits inside the (read-only, signed) app: keep its bytecode cache in the job folder instead.
  env.PYTHONPYCACHEPREFIX = join(workdir, 'working', '.pycache')
  if (rt.ffmpeg) env.DS_FFMPEG = rt.ffmpeg
  if (rt.chromium) env.DS_CHROMIUM = rt.chromium
  if (rt.nodePath) env.NODE_PATH = rt.nodePath
  if (rt.browsersPath) env.PLAYWRIGHT_BROWSERS_PATH = rt.browsersPath
  return env
}

/**
 * How to start claude for a build. A claude installed with npm is a Node script (`#!/usr/bin/env node`): started
 * as it is, its `node` would be the guarded shim at the front of the build's PATH, which refuses it. Such a script
 * is started with the real Node directly (the one on the app's own PATH, or else Electron as Node).
 */
export async function claudeLaunch(claude: string, rt: RuntimePaths, baseEnv: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform): Promise<{ cmd: string; pre: string[]; env: NodeJS.ProcessEnv }> {
  let head = ''
  try {
    const fh = await open(claude, 'r')
    try { head = (await fh.read(Buffer.alloc(160), 0, 160, 0)).buffer.toString('latin1').split(/\r?\n/)[0] } finally { await fh.close() }
  } catch { /* not readable: spawn it as it is and let that fail with its own error */ }
  if (!/^#!.*\bnode\b/.test(head)) return { cmd: claude, pre: [], env: {} }
  const pk = Object.keys(baseEnv).find(k => k.toLowerCase() === 'path') ?? 'PATH'
  for (const dir of (baseEnv[pk] ?? '').split(platform === 'win32' ? ';' : delimiter).filter(Boolean)) {
    const node = join(dir, platform === 'win32' ? 'node.exe' : 'node')
    if (await exists(node)) return { cmd: node, pre: [claude], env: {} }
  }
  return { cmd: rt.electron, pre: [claude], env: { ELECTRON_RUN_AS_NODE: '1' } }
}
