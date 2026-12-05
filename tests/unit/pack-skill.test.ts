import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, existsSync, readFileSync, mkdirSync, writeFileSync, cpSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { packSkill } from '../../scripts/pack-skill.mjs'

const fixture = join(__dirname, '../fixtures/skill')
let tmp: string
beforeEach(() => { tmp = mkdtempSync(join(tmpdir(), 'pack-')) })
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

describe('packSkill', () => {
  it('copies SKILL.md, references, scripts, assets and writes skill-version.txt; excludes .git and working/', async () => {
    const src = join(tmp, 'src'); const out = join(tmp, 'out')
    cpSync(fixture, src, { recursive: true })
    for (const d of ['.git', 'working', 'node_modules', '.superpowers']) {
      mkdirSync(join(src, d), { recursive: true }); writeFileSync(join(src, d, 'x.txt'), 'x')
    }
    const { version } = await packSkill(src, out)
    expect(version).toBe('1.2.3')
    for (const f of ['SKILL.md', 'references/ref.md', 'scripts/hello.mjs', 'assets/a.txt']) expect(existsSync(join(out, f))).toBe(true)
    for (const d of ['.git', 'working', 'node_modules', '.superpowers']) expect(existsSync(join(out, d))).toBe(false)
    expect(readFileSync(join(out, 'skill-version.txt'), 'utf8').trim()).toBe('1.2.3')
  })

  it('falls back to git short SHA, then "unknown"', async () => {
    const src = join(tmp, 'src'); cpSync(fixture, src, { recursive: true })
    writeFileSync(join(src, 'SKILL.md'), '---\nname: x\n---\n# x\n')
    expect((await packSkill(src, join(tmp, 'o1'))).version).toBe('unknown')
  })

  it('replaces stale output', async () => {
    const out = join(tmp, 'out'); mkdirSync(out); writeFileSync(join(out, 'stale.txt'), 's')
    await packSkill(fixture, out)
    expect(existsSync(join(out, 'stale.txt'))).toBe(false)
  })
})
