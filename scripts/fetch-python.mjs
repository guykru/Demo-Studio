#!/usr/bin/env node
// Bundled Python runtime for the packaged app (python-build-standalone, "install_only" build).
//   node scripts/fetch-python.mjs --check   fail with a clear message if resources/python is missing (used by dist:*)
//   node scripts/fetch-python.mjs --fetch   download the pinned release for this OS/arch into resources/python
// The layout must match src/main/env/runtime.ts: python/bin/python3 (mac, linux) or python/python.exe (win).
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile, rename, cp } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Pinned release. Bump both together; the tag has a SHA256SUMS file next to the assets.
export const PBS_TAG = process.env.PBS_TAG || '20261026'
export const PBS_PYTHON = process.env.PBS_PYTHON || '3.12.16'
// Third-party modules the skill's scripts import (contact_sheets.py, diff_shots.py: `from PIL import ...`).
// Installed into the bundled Python as binary wheels; --check fails when one cannot be imported.
export const PIP_PACKAGES = [{ spec: process.env.DS_PILLOW_SPEC || 'pillow==12.3.0', module: 'PIL' }]

const TRIPLES = {
  'darwin-arm64': 'aarch64-apple-darwin',
  'darwin-x64': 'x86_64-apple-darwin',
  'win32-x64': 'x86_64-pc-windows-msvc',
  'linux-x64': 'x86_64-unknown-linux-gnu',
  'linux-arm64': 'aarch64-unknown-linux-gnu',
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dest = resolve(root, 'resources/python')
const interpreter = (d) => join(d, process.platform === 'win32' ? 'python.exe' : 'bin/python3')

export function assetName(platform = process.platform, arch = process.arch) {
  const triple = TRIPLES[`${platform}-${arch}`]
  if (!triple) throw new Error(`No python-build-standalone build for ${platform}/${arch}`)
  return `cpython-${PBS_PYTHON}+${PBS_TAG}-${triple}-install_only.tar.gz`
}

// Windows: PATH may resolve `tar` to Git's GNU tar, which mis-parses C:\ paths; use the system bsdtar.
export function tarCommand(platform = process.platform, env = process.env) {
  if (platform !== 'win32') return 'tar'
  return `${env.SystemRoot || env.windir || 'C:\\Windows'}\\System32\\tar.exe`
}

// rename, falling back to copy+remove when source and destination are on different devices (EXDEV).
export async function moveDir(src, dst, fs = { rename, cp, rm }) {
  try {
    await fs.rename(src, dst)
  } catch (e) {
    if (e?.code !== 'EXDEV') throw e
    await fs.cp(src, dst, { recursive: true })
    await fs.rm(src, { recursive: true, force: true })
  }
}

// Arguments for the bundled interpreter: install the pinned packages as wheels only (no compiler on the build host).
export function pipArgs(packages = PIP_PACKAGES) {
  return ['-m', 'pip', 'install', '--no-input', '--disable-pip-version-check', '--no-warn-script-location',
    '--only-binary=:all:', '--no-compile', ...packages.map(p => p.spec)]
}

// Names of the modules the interpreter at `py` cannot import (empty = all there).
export function missingModules(py, packages = PIP_PACKAGES, run = execFileSync) {
  return packages.map(p => p.module).filter(m => {
    try { run(py, ['-c', `import ${m}`], { stdio: 'ignore' }); return false } catch { return true }
  })
}

export function check() {
  if (existsSync(interpreter(dest))) {
    const missing = missingModules(interpreter(dest))
    if (!missing.length) return
    console.error(
      `resources/python cannot import ${missing.join(', ')} (the skill's scripts need it).\n` +
      `Run "node scripts/fetch-python.mjs --fetch" again.`
    )
    process.exit(1)
  }
  console.error(
    `resources/python is missing (expected ${interpreter(dest)}).\n` +
    `The packaged app bundles its own Python. Run "node scripts/fetch-python.mjs --fetch" first ` +
    `(downloads python-build-standalone ${PBS_PYTHON}+${PBS_TAG} for ${process.platform}/${process.arch}).`
  )
  process.exit(1)
}

async function get(url) {
  const r = await fetch(url, { redirect: 'follow' })
  if (!r.ok) throw new Error(`GET ${url} -> HTTP ${r.status}`)
  return Buffer.from(await r.arrayBuffer())
}

export async function fetchPython() {
  const name = assetName()
  const base = `https://github.com/astral-sh/python-build-standalone/releases/download/${PBS_TAG}`
  const sums = (await get(`${base}/SHA256SUMS`)).toString('utf8')
  const line = sums.split(/\r?\n/).find(l => l.trim().endsWith(` ${name}`) || l.trim().endsWith(`*${name}`))
  if (!line) throw new Error(`${name} not listed in SHA256SUMS of release ${PBS_TAG}`)
  const expected = line.trim().split(/\s+/)[0].toLowerCase()
  const buf = await get(`${base}/${encodeURIComponent(name)}`)
  const actual = createHash('sha256').update(buf).digest('hex')
  if (actual !== expected) throw new Error(`sha256 mismatch for ${name}: expected ${expected}, got ${actual}`)
  console.log(`sha256 ok ${actual} ${name}`)

  const work = await mkdtemp(join(tmpdir(), 'ds-python-'))
  const tgz = join(work, 'python.tar.gz')
  await writeFile(tgz, buf)
  // the archive contains a single top-level "python/" directory
  execFileSync(tarCommand(), ['-xzf', tgz, '-C', work], { stdio: 'inherit' })
  await rm(dest, { recursive: true, force: true })
  await mkdir(dirname(dest), { recursive: true })
  await moveDir(join(work, 'python'), dest)
  await rm(work, { recursive: true, force: true })
  if (!existsSync(interpreter(dest))) throw new Error(`extracted archive has no ${interpreter(dest)}`)
  execFileSync(interpreter(dest), pipArgs(), { stdio: 'inherit' })
  const missing = missingModules(interpreter(dest))
  if (missing.length) throw new Error(`bundled Python cannot import ${missing.join(', ')} after pip install`)
  console.log(`Python ${PBS_PYTHON} -> ${dest}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2]
  if (mode === '--check') check()
  else if (mode === '--fetch') fetchPython().catch(e => { console.error(`fetch-python failed: ${e.message}`); process.exit(1) })
  else { console.error('usage: fetch-python.mjs --check | --fetch'); process.exit(2) }
}
