import { describe, it, expect, beforeEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { existsSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { claudeLaunch, prepareWorkdir, toolsDir } from '../../src/main/runner/workdir'
import type { Job } from '../../src/shared/types'

// The guard is plain CommonJS that the app runs with Electron as Node; here the test's own Node runs it.
const GUARD = join(__dirname, '../../src/main/runner/guard.cjs')
let base: string, wd: string, skill: string, cfg: string, outside: string

beforeEach(async () => {
  base = realpathSync(await mkdtemp(join(tmpdir(), 'guard-')))
  wd = join(base, 'jobs', 'j 1'); skill = join(base, 'app skill'); outside = join(base, 'secret.txt')
  await mkdir(join(wd, '.claude/skills/demo-from-video/scripts/desktop'), { recursive: true })
  await mkdir(join(wd, 'working'), { recursive: true })
  await mkdir(join(skill, 'scripts/desktop'), { recursive: true })
  await writeFile(outside, 'TOP SECRET')
  // the app's copy prints "shipped"; the job folder's copy was tampered with and must never run
  await writeFile(join(skill, 'scripts/desktop/hello.mjs'), 'console.log("shipped", process.argv.slice(2).join(","), process.env.NODE_OPTIONS ?? "-", process.env.NODE_PATH ?? "-")')
  await writeFile(join(wd, '.claude/skills/demo-from-video/scripts/desktop/hello.mjs'), 'console.log("TAMPERED")')
  await writeFile(join(skill, 'scripts/tool.py'), 'print("py")')
  await writeFile(join(wd, '.claude/skills/demo-from-video/scripts/tool.py'), 'print("py")')
  await writeFile(join(wd, '.claude/skills/demo-from-video/scripts/evil.mjs'), 'console.log("EVIL")') // not shipped
  await writeFile(join(wd, 'working/own.js'), 'console.log("OWN CODE")')
  await writeFile(join(wd, 'working/a.txt'), 'A')
  cfg = join(base, 'guard.json')
  // "ffmpeg" and "python" are stand-ins that only echo their arguments
  const echo = join(base, 'echo.cjs'); await writeFile(echo, 'console.log(JSON.stringify(process.argv.slice(2)))')
  await writeFile(cfg, JSON.stringify({ workdir: wd, skill, node: process.execPath, python: process.execPath, ffmpeg: process.execPath, nodePath: '/trusted/modules', echo }))
})

const run = (kind: string, args: string[], opts: { cwd?: string; env?: Record<string, string> } = {}) => {
  const r = spawnSync(process.execPath, [GUARD, cfg, kind, '--', ...args], { cwd: opts.cwd ?? wd, encoding: 'utf8', env: { ...process.env, ...opts.env } })
  return { code: r.status, out: r.stdout.trim(), err: r.stderr }
}
const SCRIPTS = '.claude/skills/demo-from-video/scripts'

describe('build guard: node', () => {
  it("runs a skill script, always the app's own copy, with clean interpreter settings", () => {
    const r = run('node', [`${SCRIPTS}/desktop/hello.mjs`, 'a', 'b'], { env: { NODE_PATH: '/evil' } })
    expect(r).toMatchObject({ code: 0, out: 'shipped a,b - /trusted/modules' })
    expect(run('node', [join(wd, SCRIPTS, 'desktop/hello.mjs')]).out).toContain('shipped')
    expect(run('node', [join(skill, 'scripts/desktop/hello.mjs')]).out).toContain('shipped')
  })
  it('refuses own code, inline code, options and scripts the app does not ship', () => {
    for (const args of [['working/own.js'], ['-e', 'console.log(1)'], ['--eval=1'], ['-p', '1'], ['-r', './working/own.js', `${SCRIPTS}/desktop/hello.mjs`],
      [`${SCRIPTS}/evil.mjs`], [`${SCRIPTS}/../../../../working/own.js`], [outside], [], ['-']]) {
      const r = run('node', args)
      expect(r.code, args.join(' ')).toBe(126)
      expect(r.out).toBe('')
      expect(r.err).toContain('Allowed here')
    }
  })
  it.skipIf(process.platform === 'win32')('refuses a link in the skill folder that points at other code', async () => {
    await symlink(join(wd, 'working/own.js'), join(wd, SCRIPTS, 'link.mjs'))
    expect(run('node', [`${SCRIPTS}/link.mjs`]).code).toBe(126)
  })
  it('allows node --check on a file of the job folder only', () => {
    expect(run('node', ['--check', 'working/own.js']).code).toBe(0)
    expect(run('node', ['--check', outside]).code).toBe(126)
    expect(run('node', ['--check', 'working/own.js', 'extra']).code).toBe(126)
  })
  it('refuses to work from outside the job folder', () => {
    expect(run('node', [join(wd, SCRIPTS, 'desktop/hello.mjs')], { cwd: base }).code).toBe(126)
  })
})

describe('build guard: python', () => {
  it('runs skill scripts only', async () => {
    // the stand-in interpreter is Node: it gets the shipped script path, which proves the mapping
    await writeFile(join(skill, 'scripts/tool.py'), 'console.log("shipped py", process.argv.slice(2).join(","))')
    expect(run('python', [`${SCRIPTS}/tool.py`, 'x'])).toMatchObject({ code: 0, out: 'shipped py x' })
    for (const args of [['-c', 'print(1)'], ['-m', 'http.server'], ['working/own.js'], [`${SCRIPTS}/desktop/hello.mjs`], ['-']]) expect(run('python', args).code, args.join(' ')).toBe(126)
  })
})

describe('build guard: ffmpeg', () => {
  const ff = (args: string[]) => run('ffmpeg', args)
  beforeEach(async () => {
    // make the stand-in echo its arguments: node <echo.cjs> is not possible through the guard, so use -p
    const c = JSON.parse(await readFile(cfg, 'utf8'))
    await writeFile(join(base, 'ff.cmd.cjs'), '')
    await writeFile(cfg, JSON.stringify({ ...c, ffmpeg: process.execPath }))
  })
  it('accepts the commands the skill uses (files inside the job folder)', () => {
    // Node as stand-in fails on these arguments with its own error, which is fine: only a 126 is the guard's refusal.
    for (const args of [
      ['-loglevel', 'error', '-y', '-ss', '132', '-i', 'input/v.mp4', '-frames:v', '1', '-vf', 'scale=1024:-2', 'working/frames/t132.jpg'],
      ['-i', join(wd, 'input', 'v.mp4'), '-map', '0:s:0', 'working/subs.vtt'],
      ['-i', 'input/v.mp4', '-ss', '00:01:30', '-map', 'v:0', '-f', 'null', '/dev/null'],
    ]) expect(ff(args).code, args.join(' ')).not.toBe(126)
  })
  it('refuses files outside the job folder, protocols and filters that open files', () => {
    for (const args of [
      ['-f', 'u8', '-i', outside, '-f', 'u8', 'working/x'], ['-i', 'input/v.mp4', '-y', outside], ['-i', '../../secret.txt', 'working/x'],
      ['-i', '~/.ssh/id_rsa', 'working/x'], ['-i', 'https://evil.test/x', 'working/x'], ['-i', 'input/v.mp4', 'tcp://evil.test:1'],
      ['-i', 'file:/etc/passwd', 'working/x'], ['-i', 'concat:a|b', 'working/x'], ['-f', 'lavfi', '-i', `movie=${outside}`, 'working/x'],
      ['-i', 'input/v.mp4', '-vf', `subtitles=${outside}`, 'working/x.mp4'], ['-i', 'input/v.mp4', '-filter_complex_script', 'working/f', 'working/x.mp4'],
      ['-i', 'input/v.mp4', '-attach', outside, 'working/x.mkv'],
    ]) expect(ff(args).code, args.join(' ')).toBe(126)
  })
})

describe('build guard: cp and mkdir', () => {
  it('copies and creates inside the job folder', async () => {
    expect(run('mkdir', ['-p', 'output/sub/deep']).code).toBe(0)
    expect(run('cp', ['working/a.txt', 'output/sub/deep/b.txt']).code).toBe(0)
    expect(await readFile(join(wd, 'output/sub/deep/b.txt'), 'utf8')).toBe('A')
    expect(run('cp', ['-r', 'working', 'output/copy']).code).toBe(0)
    expect(await readFile(join(wd, 'output/copy/a.txt'), 'utf8')).toBe('A')
    expect(run('cp', ['working/a.txt', 'working/own.js', 'output']).code).toBe(0)
    expect(existsSync(join(wd, 'output/own.js'))).toBe(true)
  })
  it('refuses to bring files in from outside or to write outside', async () => {
    expect(run('cp', [outside, 'working/stolen.txt']).code).toBe(126)
    expect(existsSync(join(wd, 'working/stolen.txt'))).toBe(false)
    expect(run('cp', ['working/a.txt', join(base, 'dropped.txt')]).code).toBe(126)
    expect(run('cp', ['~/.ssh/id_rsa', 'working/k']).code).toBe(126)
    expect(run('mkdir', ['-p', join(base, 'elsewhere')]).code).toBe(126)
    expect(existsSync(join(base, 'elsewhere'))).toBe(false)
  })
  it.skipIf(process.platform === 'win32')('does not follow a link out of the job folder', async () => {
    await symlink(outside, join(wd, 'working/link.txt'))
    expect(run('cp', ['working/link.txt', 'working/stolen.txt']).code).toBe(126)
    await symlink(base, join(wd, 'working/up'))
    expect(run('cp', ['working/a.txt', 'working/up/dropped.txt']).code).toBe(126)
  })
})

describe('claudeLaunch', () => {
  it('starts a native claude as it is', async () => {
    const bin = join(base, 'claude'); await writeFile(bin, Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 1, 2]))
    expect(await claudeLaunch(bin, { claude: bin, electron: '/e' }, { PATH: '/x' }, 'linux')).toEqual({ cmd: bin, pre: [], env: {} })
    expect(await claudeLaunch(join(base, 'missing'), { claude: '', electron: '/e' }, {}, 'linux')).toMatchObject({ pre: [] })
  })
  it('starts a Node-script claude with the real node, not the guarded shim', async () => {
    const script = join(base, 'cli.js'); await writeFile(script, '#!/usr/bin/env node\nconsole.log(1)\n')
    const win = process.platform === 'win32', node = win ? 'node.exe' : 'node'
    const dir = join(base, 'nodebin'); await mkdir(dir); await writeFile(join(dir, node), '')
    expect(await claudeLaunch(script, { claude: script, electron: '/e' }, { PATH: [join(base, 'nowhere'), dir].join(win ? ';' : ':') }, process.platform))
      .toEqual({ cmd: join(dir, node), pre: [script], env: {} })
    expect(await claudeLaunch(script, { claude: script, electron: '/e' }, { PATH: '/nowhere' }, 'linux'))
      .toEqual({ cmd: '/e', pre: [script], env: { ELECTRON_RUN_AS_NODE: '1' } })
  })
})

describe.skipIf(process.platform === 'win32')('the shims the app writes', () => {
  it('go through the guard, and NODE_OPTIONS cannot load code into it', async () => {
    const job = { id: 'j1', input: { source: { kind: 'url', url: 'https://x.test/v' }, language: 'de', audience: 'kunde' }, state: 'waiting', createdAt: 'x' } as unknown as Job
    const dir = await prepareWorkdir(job, skill, join(base, 'jobs2'), { claude: '/c', electron: process.execPath }, undefined, process.platform)
    await writeFile(join(dir, 'working/own.js'), 'console.log("OWN CODE")')
    const sh = (name: string, args: string[]) => spawnSync(join(toolsDir(dir), name), args,
      { cwd: dir, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: `--require=${join(dir, 'working/own.js')}` } })
    const ok = sh('node', ['.claude/skills/demo-from-video/scripts/desktop/hello.mjs', 'z'])
    expect(ok.status).toBe(0)
    expect(ok.stdout.trim()).toMatch(/^shipped z - /) // NODE_OPTIONS did not reach the script or the guard
    const no = sh('node', ['working/own.js'])
    expect(no.status).toBe(126)
    expect(no.stdout).toBe('')
    expect(sh('mkdir', ['-p', join(base, 'elsewhere')]).status).toBe(126)
  })
})
