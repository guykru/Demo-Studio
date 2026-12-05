import { existsSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { delimiter, join } from 'node:path'
import type { RuntimePaths } from '../runner/runtime-types'
import { defaultExec, type Exec } from './exec'

export interface ResolveOpts {
  isPackaged: boolean; resourcesPath: string; appPath: string; userData: string
  execPath: string; platform?: NodeJS.Platform; claude: string
  env?: NodeJS.ProcessEnv
  /** Override the ffmpeg-static lookup (tests). */
  ffmpegStatic?: string | null
}

function onPath(names: string[], env: NodeJS.ProcessEnv, win: boolean): string | undefined {
  const pk = Object.keys(env).find(k => k.toLowerCase() === 'path') ?? 'PATH'
  for (const d of (env[pk] ?? '').split(win ? ';' : delimiter).filter(Boolean)) {
    for (const n of names) {
      const p = win ? join(d, `${n}.exe`) : join(d, n)
      if (existsSync(p)) return p
    }
  }
  return undefined
}

function ffmpegStaticPath(): string | null {
  try {
    const p = createRequire(import.meta.url)('ffmpeg-static') as string | null
    return p ?? null
  } catch { return null }
}

export function resolveRuntime(o: ResolveOpts): RuntimePaths {
  const platform = o.platform ?? process.platform, win = platform === 'win32'
  const env = o.env ?? process.env
  let python: string | undefined
  if (o.isPackaged) {
    const p = win ? join(o.resourcesPath, 'python', 'python.exe') : join(o.resourcesPath, 'python', 'bin', 'python3')
    if (existsSync(p)) python = p
  }
  python ??= onPath(win ? ['python', 'python3'] : ['python3', 'python'], env, win)

  let ff = o.ffmpegStatic === undefined ? ffmpegStaticPath() : o.ffmpegStatic
  if (ff && o.isPackaged) ff = ff.replace('app.asar', 'app.asar.unpacked')
  const ffmpeg = ff && existsSync(ff) ? ff : undefined

  const nodePath = o.isPackaged ? join(o.resourcesPath, 'app.asar.unpacked', 'node_modules') : join(o.appPath, 'node_modules')
  return { claude: o.claude, electron: o.execPath, python, ffmpeg, chromium: undefined, nodePath, browsersPath: join(o.userData, 'browsers') }
}

export async function ensureChromium(opts: {
  userData: string; runtime: RuntimePaths | Partial<RuntimePaths>
  onProgress?: (line: string) => void; exec?: Exec
}): Promise<string> {
  const dir = join(opts.userData, 'browsers')
  try { if (readdirSync(dir).some(n => n.startsWith('chromium-'))) return dir } catch { /* not there yet */ }
  const rt = opts.runtime
  if (!rt.electron || !rt.nodePath) throw new Error('chromium_install_failed')
  const exec = opts.exec ?? defaultExec
  const res = await exec(rt.electron, [join(rt.nodePath, 'playwright-core', 'cli.js'), 'install', 'chromium'], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PLAYWRIGHT_BROWSERS_PATH: dir },
    onLine: l => opts.onProgress?.(l),
  })
  if (res.code !== 0) throw new Error('chromium_install_failed')
  return dir
}
