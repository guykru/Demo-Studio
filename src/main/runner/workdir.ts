import { access, chmod, copyFile, cp, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import { UUID_RE } from '../library/store'
import type { Job } from '../../shared/types'
import { inputBasename } from './args'
import type { RuntimePaths } from './runtime-types'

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
  await writeFile(join(wd, '.claude', 'settings.json'), JSON.stringify({ permissions: { denyInsteadOfPrompting: true } }, null, 2))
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
  await writeShims(join(wd, 'bin'), runtime, platform)
  return wd
}

async function writeShims(bin: string, rt: RuntimePaths, platform: NodeJS.Platform): Promise<void> {
  await mkdir(bin, { recursive: true })
  const shims: [string[], string, string][] = [[['node'], rt.electron, 'ELECTRON_RUN_AS_NODE=1']]
  if (rt.python) shims.push([['python', 'python3'], rt.python, ''])
  if (rt.ffmpeg) shims.push([['ffmpeg'], rt.ffmpeg, ''])
  for (const [, target] of shims) if (/["$`%]/.test(target)) throw new Error('unsafe_path')
  for (const [names, target, envSet] of shims) {
    for (const name of names) {
      if (platform === 'win32') {
        await writeFile(join(bin, `${name}.cmd`), `${envSet ? '@set ' + envSet + '& ' : '@'}"${target}" %*\r\n`)
      }
      const p = join(bin, name)
      const t = platform === 'win32' ? target.replace(/\\/g, '/') : target
      await writeFile(p, `#!/bin/sh\n${envSet ? envSet + ' ' : ''}exec "${t}" "$@"`)
      await chmod(p, 0o755)
    }
  }
}

export function buildEnv(
  workdir: string, rt: RuntimePaths, baseEnv: NodeJS.ProcessEnv, sep: string = delimiter,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...baseEnv }
  const pk = Object.keys(baseEnv).find(k => k.toLowerCase() === 'path') ?? 'PATH'
  env[pk] = join(workdir, 'bin') + sep + (baseEnv[pk] ?? '')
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
