import { chmod, copyFile, cp, mkdir, writeFile } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import type { Job } from '../../shared/types'
import { inputBasename } from './args'
import type { RuntimePaths } from './runtime-types'

export async function prepareWorkdir(
  job: Job, skillDir: string, jobsRoot: string, runtime: RuntimePaths,
  libraryRoot?: string, platform: NodeJS.Platform = process.platform,
): Promise<string> {
  const wd = join(jobsRoot, job.id)
  await mkdir(wd, { recursive: true })
  await cp(skillDir, join(wd, '.claude', 'skills', 'demo-from-video'), { recursive: true })
  await writeFile(join(wd, '.claude', 'settings.json'), JSON.stringify({ permissions: { denyInsteadOfPrompting: true } }, null, 2))
  await mkdir(join(wd, 'working'), { recursive: true })
  await mkdir(join(wd, 'output'), { recursive: true })
  const src = job.input.source
  if (src.kind === 'file') {
    await mkdir(join(wd, 'input'), { recursive: true })
    await copyFile(src.path, join(wd, 'input', inputBasename(src.path)))
  }
  const rev = job.input.reviseDemoId
  if (rev && libraryRoot) {
    await copyFile(join(libraryRoot, rev, 'demo.html'), join(wd, 'output', 'demo.html'))
    await copyFile(join(libraryRoot, rev, 'report.md'), join(wd, 'output', 'report.md'))
  }
  await writeShims(join(wd, 'bin'), runtime, platform)
  return wd
}

async function writeShims(bin: string, rt: RuntimePaths, platform: NodeJS.Platform): Promise<void> {
  await mkdir(bin, { recursive: true })
  const shims: [string[], string, string][] = [[['node'], rt.electron, 'ELECTRON_RUN_AS_NODE=1']]
  if (rt.python) shims.push([['python', 'python3'], rt.python, ''])
  if (rt.ffmpeg) shims.push([['ffmpeg'], rt.ffmpeg, ''])
  for (const [names, target, envSet] of shims) {
    for (const name of names) {
      if (platform === 'win32') {
        await writeFile(join(bin, `${name}.cmd`), `${envSet ? '@set ' + envSet + '& ' : '@'}"${target}" %*\r\n`)
      } else {
        const p = join(bin, name)
        await writeFile(p, `#!/bin/sh\n${envSet ? envSet + ' ' : ''}exec "${target}" "$@"`)
        await chmod(p, 0o755)
      }
    }
  }
}

export function buildEnv(
  workdir: string, rt: RuntimePaths, baseEnv: NodeJS.ProcessEnv, sep: string = delimiter,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...baseEnv }
  env.PATH = join(workdir, 'bin') + sep + (baseEnv.PATH ?? '')
  env.DEMO_STUDIO = '1'
  env.DS_WORKDIR = workdir
  env.DS_NODE = rt.electron
  if (rt.python) env.DS_PYTHON = rt.python
  if (rt.ffmpeg) env.DS_FFMPEG = rt.ffmpeg
  if (rt.chromium) env.DS_CHROMIUM = rt.chromium
  if (rt.nodePath) env.NODE_PATH = rt.nodePath
  return env
}
