import { describe, it, expect } from 'vitest'
import { mkdtemp, readFile, stat, writeFile, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildClaudeArgs, ALLOWED } from '../../src/main/runner/args'
import { prepareWorkdir, buildEnv, toolsDir } from '../../src/main/runner/workdir'
import type { Job } from '../../src/shared/types'

const D1 = '11111111-1111-4111-8111-111111111111'
const job = (extra: Partial<Job> = {}, input: Partial<Job['input']> = {}): Job => ({
  id: 'j1', state: 'waiting', createdAt: '2026-01-01T00:00:00Z',
  input: { source: { kind: 'url', url: 'https://x.test/v' }, language: 'de', audience: 'kunde', ...input }, ...extra,
})

describe('buildClaudeArgs', () => {
  it('builds args for path with spaces and umlauts', () => {
    const a = buildClaudeArgs(job({}, { source: { kind: 'file', path: '/Users/Jürg Müller/Mein Video.mp4' }, note: 'Bitte kurz' }))
    expect(Array.isArray(a)).toBe(true)
    expect(a.slice(0, 1)).toEqual(['-p'])
    const prompt = a[1]
    const lines = prompt.split('\n')
    expect(lines[0]).toBe('/demo-from-video')
    expect(lines[1]).toBe('Videodatei: input/Mein Video.mp4')
    expect(lines).toContain('Sprache: de')
    expect(lines).toContain('Zielgruppe: kunde')
    expect(lines).toContain('Notiz: Bitte kurz')
    expect(lines[lines.length - 1]).toBe('Desktop-Modus: Befolge references/DESKTOP.md.')
    expect(a).toContain('--verbose')
    expect(a).not.toContain('--bare')
    expect(a.slice(2, 4)).toEqual(['--output-format', 'stream-json'])
    expect(a[a.indexOf('--allowedTools') + 1]).toBe(ALLOWED)
    expect(a[a.indexOf('--permission-mode') + 1]).toBe('acceptEdits')
    expect(a[a.indexOf('--model') + 1]).toBe('sonnet')
    expect(a).not.toContain('--permission-prompts')
  })
  it('allows the subagent tool (Agent, and its older name Task) for the parallel fact-check', () => {
    const tools = ALLOWED.split(',')
    expect(tools).toContain('Agent')
    expect(tools).toContain('Task')
    for (const t of ['WebFetch', 'WebSearch', 'Bash(node *)']) expect(tools).toContain(t)
    expect(tools.some(t => t === 'Bash' || t === 'Bash(*)')).toBe(false)
  })
  it('does not pre-approve the file tools by bare name (that would open every file on disk)', () => {
    const tools = ALLOWED.split(',')
    for (const t of ['Read', 'Edit', 'Write', 'Glob', 'Grep', 'NotebookEdit']) expect(tools).not.toContain(t)
  })
  it('passes --permission-prompts none only when the installed claude supports it', () => {
    const a = buildClaudeArgs(job(), { permissionPrompts: true })
    expect(a[a.indexOf('--permission-prompts') + 1]).toBe('none')
    expect(buildClaudeArgs(job(), { permissionPrompts: false })).not.toContain('--permission-prompts')
  })
  it('uses Video line for url and no Notiz when absent', () => {
    const p = buildClaudeArgs(job())[1]
    expect(p.split('\n')[1]).toBe('Video: https://x.test/v')
    expect(p).not.toContain('Notiz')
  })
  it('adds --resume for revision with sessionId', () => {
    const a = buildClaudeArgs(job({ sessionId: 'sess-1' }, { reviseDemoId: D1, reviseText: 'Mehr Schritte' }))
    expect(a[a.indexOf('--resume') + 1]).toBe('sess-1')
    expect(a[1]).toContain('Überarbeite die Demo in output/: Mehr Schritte')
    expect(buildClaudeArgs(job({}, { reviseDemoId: D1, reviseText: 'x' }))).not.toContain('--resume')
    expect(buildClaudeArgs(job({ sessionId: 's' }))).not.toContain('--resume')
  })
})

describe('workdir', () => {
  it('prepares workdir with shims, skill copy, settings, input and revision files', async () => {
    const base = await mkdtemp(join(tmpdir(), 'wd-'))
    const jobsRoot = join(base, 'Jürg Müller', 'jobs')
    const skill = join(base, 'skill'); await mkdir(join(skill, 'scripts'), { recursive: true })
    await writeFile(join(skill, 'SKILL.md'), 'skill'); await writeFile(join(skill, 'scripts', 'a.mjs'), 'a')
    const video = join(base, 'Mein Video.mp4'); await writeFile(video, 'vid')
    const lib = join(base, 'lib'); await mkdir(join(lib, D1), { recursive: true })
    await writeFile(join(lib, D1, 'demo.html'), 'H'); await writeFile(join(lib, D1, 'report.md'), 'R')
    const rt = { claude: '/c', electron: '/opt/El ectron/electron', python: '/usr/bin/python3', ffmpeg: '/usr/bin/ffmpeg' }
    const j = job({}, { source: { kind: 'file', path: video }, reviseDemoId: D1, reviseText: 't' })
    const wd = await prepareWorkdir(j, skill, jobsRoot, rt, lib, 'linux')
    expect(wd).toBe(join(jobsRoot, 'j1'))
    expect(await readFile(join(wd, '.claude/skills/demo-from-video/scripts/a.mjs'), 'utf8')).toBe('a')
    const settings = JSON.parse(await readFile(join(wd, '.claude/settings.json'), 'utf8'))
    expect(settings.permissions).toMatchObject({ denyInsteadOfPrompting: true, blockReadsOutsideWorkingDirectories: true })
    expect(settings.permissions.deny).toContain('Read(~/.ssh/**)')
    expect(await readFile(join(wd, 'input/Mein Video.mp4'), 'utf8')).toBe('vid')
    expect(await readFile(join(wd, 'output/demo.html'), 'utf8')).toBe('H')
    expect(await readFile(join(wd, 'output/report.md'), 'utf8')).toBe('R')
    expect((await stat(join(wd, 'working'))).isDirectory()).toBe(true)
    // the shims live beside the job folders (the build cannot overwrite them) and all go through the guard
    const tools = toolsDir(wd), guard = join(base, 'Jürg Müller', 'job-tools', 'guard.cjs'), cfg = join(tools, 'guard.json')
    expect(tools).toBe(join(base, 'Jürg Müller', 'job-tools', 'j1'))
    await expect(stat(join(wd, 'bin'))).rejects.toThrow()
    expect(await readFile(join(tools, 'node'), 'utf8')).toBe(`#!/bin/sh\nNODE_OPTIONS= ELECTRON_RUN_AS_NODE=1 exec "/opt/El ectron/electron" "${guard}" "${cfg}" node -- "$@"`)
    expect(await readFile(join(tools, 'python3'), 'utf8')).toContain(`"${cfg}" python -- "$@"`)
    expect(await readFile(join(tools, 'python'), 'utf8')).toContain(`"${cfg}" python -- "$@"`)
    expect(await readFile(join(tools, 'ffmpeg'), 'utf8')).toContain(`"${cfg}" ffmpeg -- "$@"`)
    expect(await readFile(join(tools, 'cp'), 'utf8')).toContain(`"${cfg}" cp -- "$@"`)
    expect(await readFile(join(tools, 'mkdir'), 'utf8')).toContain(`"${cfg}" mkdir -- "$@"`)
    expect(JSON.parse(await readFile(cfg, 'utf8'))).toEqual({ workdir: wd, skill, node: '/opt/El ectron/electron', python: '/usr/bin/python3', ffmpeg: '/usr/bin/ffmpeg' })
    expect(await readFile(guard, 'utf8')).toContain('Demo Studio build guard')
  })
  it('a revise still works when the original video file and the report are gone', async () => {
    const base = await mkdtemp(join(tmpdir(), 'wd-'))
    const skill = join(base, 'skill'); await mkdir(skill); await writeFile(join(skill, 'SKILL.md'), 's')
    const video = join(base, 'v.mp4'); await writeFile(video, 'vid')
    const lib = join(base, 'lib'); await mkdir(join(lib, D1), { recursive: true }); await writeFile(join(lib, D1, 'demo.html'), 'H')
    const rt = { claude: '/c', electron: '/e' }
    const first = job({}, { source: { kind: 'file', path: video } })
    const wd = await prepareWorkdir(first, skill, join(base, 'jobs'), rt, lib, 'linux')
    await rm(video)
    await expect(prepareWorkdir(first, skill, join(base, 'jobs'), rt, lib, 'linux')).rejects.toThrow() // a new build needs the file
    const rev = job({}, { source: { kind: 'file', path: video }, reviseDemoId: D1, reviseText: 't' })
    expect(await prepareWorkdir(rev, skill, join(base, 'jobs'), rt, lib, 'linux')).toBe(wd)
    expect(await readFile(join(wd, 'input/v.mp4'), 'utf8')).toBe('vid')
    expect(await readFile(join(wd, 'output/demo.html'), 'utf8')).toBe('H')
  })
  // Mode bits are POSIX-only (chmod cannot set an exec bit on Windows); there Git Bash runs the
  // shebang shims without one and cmd uses the .cmd shims (see the win32 shim tests).
  it.skipIf(process.platform === 'win32')('makes the sh shims executable on posix', async () => {
    const base = await mkdtemp(join(tmpdir(), 'wd-'))
    const skill = join(base, 'skill'); await mkdir(skill); await writeFile(join(skill, 'SKILL.md'), 's')
    const wd = await prepareWorkdir(job(), skill, join(base, 'jobs'), { claude: 'c', electron: '/e', python: '/p', ffmpeg: '/f' }, undefined, 'linux')
    for (const n of ['node', 'python', 'python3', 'ffmpeg', 'cp', 'mkdir']) expect((await stat(join(toolsDir(wd), n))).mode & 0o777).toBe(0o555)
    expect((await stat(join(toolsDir(wd), 'guard.json'))).mode & 0o222).toBe(0)
  })
  it('skips python/ffmpeg shims when not configured and writes .cmd on win32', async () => {
    const base = await mkdtemp(join(tmpdir(), 'wd-'))
    const skill = join(base, 'skill'); await mkdir(skill); await writeFile(join(skill, 'SKILL.md'), 's')
    const wd = await prepareWorkdir(job(), skill, join(base, 'jobs'), { claude: 'c', electron: 'C:\\E\\app.exe' }, undefined, 'linux')
    await expect(stat(join(toolsDir(wd), 'python'))).rejects.toThrow()
    await expect(stat(join(toolsDir(wd), 'ffmpeg'))).rejects.toThrow()
    const wd2 = await prepareWorkdir(job({ id: 'j2' }), skill, join(base, 'jobs'),
      { claude: 'c', electron: 'C:\\E\\app.exe', python: 'C:\\P\\python.exe', ffmpeg: 'C:\\F\\ffmpeg.exe' }, undefined, 'win32')
    const t2 = toolsDir(wd2), g2 = join(base, 'job-tools', 'guard.cjs'), c2 = join(t2, 'guard.json')
    expect(await readFile(join(t2, 'node.cmd'), 'utf8')).toBe(`@set NODE_OPTIONS=&set ELECTRON_RUN_AS_NODE=1& "C:\\E\\app.exe" "${g2}" "${c2}" node -- %*\r\n`)
    expect(await readFile(join(t2, 'python.cmd'), 'utf8')).toContain(`"${c2}" python -- %*`)
    expect(await readFile(join(t2, 'python3.cmd'), 'utf8')).toContain(`"${c2}" python -- %*`)
    expect(await readFile(join(t2, 'ffmpeg.cmd'), 'utf8')).toContain(`"${c2}" ffmpeg -- %*`)
    expect(await readFile(join(t2, 'cp.cmd'), 'utf8')).toContain(`"${c2}" cp -- %*`)
  })
  it('builds env without touching credentials', () => {
    const base = { PATH: '/usr/bin', ANTHROPIC_API_KEY: 'mine', HOME: '/h' }
    const env = buildEnv('/w', { claude: 'c', electron: '/e', python: '/p', ffmpeg: '/f', chromium: '/ch', nodePath: '/nm' }, base, ':')
    expect(env.PATH).toBe(toolsDir('/w') + ':/usr/bin')
    expect(env).toMatchObject({ DEMO_STUDIO: '1', DS_WORKDIR: '/w', DS_NODE: '/e', DS_PYTHON: '/p', DS_FFMPEG: '/f', DS_CHROMIUM: '/ch', NODE_PATH: '/nm', ANTHROPIC_API_KEY: 'mine' })
    const e2 = buildEnv('/w', { claude: 'c', electron: '/e' }, { PATH: 'x' }, ':')
    expect(e2.DS_PYTHON).toBeUndefined(); expect(e2.NODE_PATH).toBeUndefined(); expect(e2.PLAYWRIGHT_BROWSERS_PATH).toBeUndefined()
  })
  it('collapses newlines in note and reviseText', () => {
    const a = buildClaudeArgs(job({ sessionId: 's' }, { note: 'a\r\nb\nc', reviseDemoId: D1, reviseText: 'x\ny\r\nz' }))
    const lines = a[1].split('\n')
    expect(lines).toContain('Notiz: a b c')
    expect(lines).toContain('Überarbeite die Demo in output/: x y z')
  })
  const sk = async () => {
    const base = await mkdtemp(join(tmpdir(), 'wd-'))
    const skill = join(base, 'skill'); await mkdir(skill); await writeFile(join(skill, 'SKILL.md'), 's')
    return { base, skill }
  }
  it('writes extensionless sh shims with forward slashes on win32', async () => {
    const { base, skill } = await sk()
    const wd = await prepareWorkdir(job(), skill, join(base, 'jobs'),
      { claude: 'c', electron: 'C:\\E\\app.exe', python: 'C:\\P\\python.exe' }, undefined, 'win32')
    const t = toolsDir(wd)
    expect(await readFile(join(t, 'node'), 'utf8')).toMatch(/^#!\/bin\/sh\nNODE_OPTIONS= ELECTRON_RUN_AS_NODE=1 exec "C:\/E\/app\.exe" "[^"\\]+" "[^"\\]+" node -- "\$@"$/)
    expect(await readFile(join(t, 'python3'), 'utf8')).toMatch(/ python -- "\$@"$/)
    expect(await readFile(join(t, 'node.cmd'), 'utf8')).toContain('"C:\\E\\app.exe" ')
  })
  it('rejects unsafe shim targets', async () => {
    const { base, skill } = await sk()
    for (const bad of ['/a/b"c', '/a/$HOME/x', '/a/`x`', 'C:\\%PATH%\\e.exe'])
      await expect(prepareWorkdir(job(), skill, join(base, 'jobs'), { claude: 'c', electron: bad }, undefined, 'linux')).rejects.toThrow('unsafe_path')
  })
  it('rejects non-uuid reviseDemoId', async () => {
    const { base, skill } = await sk()
    await expect(prepareWorkdir(job({}, { reviseDemoId: '../x', reviseText: 't' }), skill, join(base, 'jobs'),
      { claude: 'c', electron: '/e' }, join(base, 'lib'), 'linux')).rejects.toThrow('bad_id')
  })
  it('replaces existing Path key case-insensitively on win32', () => {
    const env = buildEnv('C:\\w', { claude: 'c', electron: 'e' }, { Path: 'C:\\x' }, ';')
    expect(Object.keys(env).filter(k => k.toLowerCase() === 'path')).toEqual(['Path'])
    expect(env.Path).toBe(toolsDir('C:\\w') + ';C:\\x')
  })
  it('uses the workdir of workdirOf (revise) and rejects a non-uuid workdirOf', async () => {
    const { base, skill } = await sk()
    const jobsRoot = join(base, 'jobs')
    const wd = await prepareWorkdir(job({ workdirOf: D1 }), skill, jobsRoot, { claude: 'c', electron: '/e' }, undefined, 'linux')
    expect(wd).toBe(join(jobsRoot, D1))
    await expect(prepareWorkdir(job({ workdirOf: '../x' }), skill, jobsRoot, { claude: 'c', electron: '/e' }, undefined, 'linux')).rejects.toThrow('bad_id')
  })
  it('removes stale results on fresh run, keeps only copied files on revision', async () => {
    const { base, skill } = await sk()
    const jobsRoot = join(base, 'jobs'); const wd = join(jobsRoot, 'j1')
    await mkdir(join(wd, 'output'), { recursive: true })
    await writeFile(join(wd, 'status.json'), '{}'); await writeFile(join(wd, 'output/result.json'), '{}')
    await writeFile(join(wd, 'output/demo.html'), 'old'); await writeFile(join(wd, 'output/keep.txt'), 'k')
    await prepareWorkdir(job(), skill, jobsRoot, { claude: 'c', electron: '/e' }, undefined, 'linux')
    for (const f of ['status.json', 'output/result.json', 'output/demo.html']) await expect(stat(join(wd, f))).rejects.toThrow()
    expect(await readFile(join(wd, 'output/keep.txt'), 'utf8')).toBe('k')
    const lib = join(base, 'lib'); await mkdir(join(lib, D1), { recursive: true })
    await writeFile(join(lib, D1, 'demo.html'), 'H'); await writeFile(join(lib, D1, 'report.md'), 'R')
    await writeFile(join(wd, 'output/result.json'), '{}'); await writeFile(join(wd, 'output/other.html'), 'o')
    await prepareWorkdir(job({}, { reviseDemoId: D1, reviseText: 't' }), skill, jobsRoot, { claude: 'c', electron: '/e' }, lib, 'linux')
    expect(await readFile(join(wd, 'output/demo.html'), 'utf8')).toBe('H')
    await expect(stat(join(wd, 'output/result.json'))).rejects.toThrow()
    await expect(stat(join(wd, 'output/other.html'))).rejects.toThrow()
  })
})
