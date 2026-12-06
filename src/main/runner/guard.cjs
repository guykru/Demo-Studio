'use strict'
// Demo Studio build guard. The build's `node`, `python`, `ffmpeg`, `cp` and `mkdir` are small shims that call
// this file (with Electron as Node) instead of the real program. The build reads videos and web pages nobody
// has checked, so a text in them must not be able to make Claude Code run its own code or reach files outside
// the job folder. The guard therefore only
//   - runs the skill's own scripts, and always the copy shipped inside the app, never one from the job folder;
//   - lets `node --check` parse a file of the job folder;
//   - lets ffmpeg, cp and mkdir work on paths inside the job folder.
// Everything else ends with exit code 126 and a message that tells Claude what is allowed.
//   <electron> guard.cjs <config.json> <node|python|ffmpeg|cp|mkdir> -- <arguments...>
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')

const ALLOWED = 'Allowed here: the scripts in the skill folder (node|python <skill-dir>/scripts/...), `node --check <file>`, ' +
  'and ffmpeg, cp, mkdir on files inside the job folder. Use the Read, Write and Edit tools for everything else.'

function refuse(msg) {
  process.stderr.write(`Demo Studio: ${msg}\n${ALLOWED}\n`)
  process.exit(126)
}

const real = p => { try { return fs.realpathSync(p) } catch { return null } }
/** `p` is `dir` or lies below it (both already resolved). */
const inside = (p, dir) => {
  const r = path.relative(dir, p)
  return r === '' || (!r.startsWith('..') && !path.isAbsolute(r))
}
/** Resolves a path that may not exist yet: the deepest existing parent is resolved for real (symlinks). */
function resolveLoose(p) {
  let cur = path.resolve(p)
  const tail = []
  for (;;) {
    const r = real(cur)
    if (r) return path.join(r, ...tail)
    const up = path.dirname(cur)
    if (up === cur) return path.resolve(p)
    tail.unshift(path.basename(cur)); cur = up
  }
}

/** The app's own copy of a skill script named by `arg` (a path into the job folder's skill copy or the app's), or null. */
function skillScript(arg, cfg, wd, exts) {
  if (typeof arg !== 'string' || !arg || arg.startsWith('-')) return null
  const p = real(path.resolve(arg))
  const shipped = real(path.join(cfg.skill, 'scripts'))
  if (!p || !shipped) return null
  for (const base of [path.join(wd, '.claude', 'skills', 'demo-from-video', 'scripts'), shipped]) {
    if (!inside(p, base) || p === base) continue
    const own = real(path.join(shipped, path.relative(base, p)))
    if (own && inside(own, shipped) && fs.statSync(own).isFile() && exts.includes(path.extname(own).toLowerCase())) return own
  }
  return null
}

const PROTOCOL = /^[a-z][a-z0-9+.-]*:/i
const DRIVE = /^[A-Za-z]:[\\/]/
const STREAM = /^[a-z]:\d+$/i // a stream specifier such as v:0

/** ffmpeg may only read and write inside the job folder: no network or special protocols, no filters that open files by name. */
function checkFfmpeg(args, wd) {
  for (const a of args) {
    if (/^-(?:\/|filter_script|filter_complex_script|attach|dump_attachment|report|passlogfile|init_hw_device)/.test(a)) refuse(`ffmpeg option ${a} is not allowed`)
    if (/(?:^|[\s,;[\]='"])(?:a?movie|subtitles|ass|lut3d|lut1d|haldclutsrc|frei0r(?:_src)?|ladspa|lv2|sendcmd|removelogo|drawtext|vidstab\w*)=/i.test(a)) refuse('this ffmpeg filter opens other files and is not allowed')
    if (a.startsWith('-') || a === '/dev/null' || a === 'NUL' || STREAM.test(a)) continue
    if (!DRIVE.test(a) && PROTOCOL.test(a)) refuse(`ffmpeg may only use plain files inside the job folder (${a})`)
    if (a.startsWith('~') || !inside(resolveLoose(a), wd)) refuse(`ffmpeg may only use files inside the job folder (${a})`)
  }
}

function pathArgs(args, wd, what) {
  const paths = args.filter(a => !a.startsWith('-'))
  for (const a of paths) {
    if (a.startsWith('~') || !inside(resolveLoose(a), wd)) refuse(`${what} only works inside the job folder (${a})`)
  }
  return paths
}

function run(cmd, args, env) {
  const child = spawn(cmd, args, { stdio: 'inherit', env, windowsHide: true })
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { try { child.kill(sig) } catch { /* gone */ } })
  child.on('error', e => refuse(`could not start ${path.basename(cmd)}: ${e.message}`))
  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 130 : 1)))
}

function main() {
  const [cfgFile, kind, sep, ...args] = process.argv.slice(2)
  let cfg
  try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')) } catch { return refuse('the guard configuration is missing') }
  const wd = real(cfg.workdir)
  if (sep !== '--' || !wd) return refuse('bad call')
  if (!inside(resolveLoose(process.cwd()), wd)) return refuse('commands only run inside the job folder')
  const env = { ...process.env }
  // Nothing from the command line may load extra code into the interpreters.
  for (const k of Object.keys(env)) if (/^(?:NODE_OPTIONS|PYTHONPATH|PYTHONSTARTUP|PYTHONHOME|PYTHONINSPECT|PYTHONUSERBASE)$/i.test(k)) delete env[k]

  if (kind === 'node') {
    env.ELECTRON_RUN_AS_NODE = '1'
    if (cfg.nodePath) env.NODE_PATH = cfg.nodePath
    if (args[0] === '--check' && args.length === 2 && !args[1].startsWith('-')) {
      const f = real(path.resolve(args[1]))
      if (!f || !inside(f, wd)) return refuse('node --check only works on files inside the job folder')
      return run(cfg.node, ['--check', f], env)
    }
    const script = skillScript(args[0], cfg, wd, ['.js', '.mjs', '.cjs'])
    if (!script) return refuse(`node only runs the skill's own scripts here (got: ${args[0] ?? 'nothing'})`)
    return run(cfg.node, [script, ...args.slice(1)], env)
  }
  if (kind === 'python') {
    if (!cfg.python) return refuse('python is not available')
    const script = skillScript(args[0], cfg, wd, ['.py'])
    if (!script) return refuse(`python only runs the skill's own scripts here (got: ${args[0] ?? 'nothing'})`)
    return run(cfg.python, [script, ...args.slice(1)], env)
  }
  if (kind === 'ffmpeg') {
    if (!cfg.ffmpeg) return refuse('ffmpeg is not available')
    checkFfmpeg(args, wd)
    return run(cfg.ffmpeg, args, env)
  }
  if (kind === 'mkdir') {
    for (const p of pathArgs(args, wd, 'mkdir')) fs.mkdirSync(path.resolve(p), { recursive: true })
    return
  }
  if (kind === 'cp') {
    const paths = pathArgs(args, wd, 'cp')
    if (paths.length < 2) return refuse('cp needs a source and a target')
    const target = path.resolve(paths[paths.length - 1])
    const sources = paths.slice(0, -1).map(p => path.resolve(p))
    const intoDir = fs.existsSync(target) && fs.statSync(target).isDirectory()
    if (sources.length > 1 && !intoDir) return refuse('cp: the target of several sources must be a folder')
    for (const s of sources) {
      const st = fs.lstatSync(s)
      // A link inside the job folder could point anywhere: copy real files and folders only.
      if (st.isSymbolicLink()) return refuse(`cp does not copy links (${s})`)
      fs.cpSync(s, intoDir ? path.join(target, path.basename(s)) : target, { recursive: st.isDirectory(), force: true, verbatimSymlinks: true })
    }
    return
  }
  refuse(`unknown tool ${kind}`)
}

try { main() } catch (e) { refuse(e && e.message ? e.message : String(e)) }
