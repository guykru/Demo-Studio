import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { resolveDemoUrl } from '../../src/main/demo-protocol'

const ID = '11111111-2222-4333-8444-555555555555'
const root = '/lib'
describe('resolveDemoUrl', () => {
  it('maps ds-demo://<uuid>/demo.html to the library file', () => {
    expect(resolveDemoUrl(`ds-demo://${ID}/demo.html`, root)).toBe(join(root, ID, 'demo.html'))
    expect(resolveDemoUrl(`ds-demo://${ID.toUpperCase()}/demo.html?x=1#y`, root)).toBe(join(root, ID, 'demo.html'))
  })
  it('rejects other hosts, paths, schemes and traversal', () => {
    for (const u of [
      'ds-demo://evil/demo.html', 'ds-demo://../demo.html', `ds-demo://${ID}/other.html`, `ds-demo://${ID}/`,
      `ds-demo://${ID}/../meta.json`, `ds-demo://${ID}/%2e%2e/meta.json`, `ds-demo://${ID}/demo.html/x`,
      `ds-demo://${ID}//demo.html`, `ds-demo://${ID}:81/demo.html`, `ds-demo://u@${ID}/demo.html`,
      `file://${ID}/demo.html`, `https://${ID}/demo.html`, 'ds-demo:///demo.html', 'garbage'
    ]) expect(resolveDemoUrl(u, root), u).toBeNull()
  })
})
