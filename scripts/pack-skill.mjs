#!/usr/bin/env node
// Packs the demo-from-video skill into resources/skill for bundling with the app.
import { cp, rm, mkdir, readFile, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { basename, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const EXCLUDE = new Set(['.git', '.superpowers', 'working', 'node_modules'])

async function readVersion(srcDir) {
  try {
    const md = await readFile(resolve(srcDir, 'SKILL.md'), 'utf8')
    const fm = md.match(/^---\r?\n([\s\S]*?)\r?\n---/)
    const m = fm && fm[1].match(/^version:\s*["']?([^"'\r\n]+?)["']?\s*$/m)
    if (m) return m[1]
  } catch { /* fall through */ }
  try {
    const sha = execFileSync('git', ['-C', srcDir, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    if (sha) return sha
  } catch { /* fall through */ }
  return 'unknown'
}

export async function packSkill(srcDir, outDir) {
  const src = resolve(srcDir)
  const out = resolve(outDir)
  const version = await readVersion(src)
  await rm(out, { recursive: true, force: true })
  await mkdir(out, { recursive: true })
  await cp(src, out, { recursive: true, filter: (p) => !EXCLUDE.has(basename(p)) })
  await writeFile(resolve(out, 'skill-version.txt'), version + '\n')
  return { version }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const src = process.env.SKILL_SRC || resolve(root, '../demo-from-video')
  const out = resolve(root, 'resources/skill')
  packSkill(src, out).then(
    ({ version }) => console.log(`Packed skill ${version} -> ${out}`),
    (e) => { console.error(`pack-skill failed: ${e.message}`); process.exit(1) }
  )
}
