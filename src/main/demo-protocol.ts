import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { UUID_RE } from './library/store'

export const DEMO_SCHEME = 'ds-demo'

/**
 * Maps `ds-demo://<uuid>/demo.html` to `<libraryRoot>/<uuid>/demo.html`.
 * Returns null for anything else (other scheme, host, path, port, credentials).
 */
export function resolveDemoUrl(url: string, libraryRoot: string): string | null {
  let u: URL
  try { u = new URL(url) } catch { return null }
  if (u.protocol !== `${DEMO_SCHEME}:`) return null
  if (u.port || u.username || u.password) return null
  const id = u.hostname.toLowerCase()
  if (!UUID_RE.test(id)) return null
  if (u.pathname !== '/demo.html') return null
  return join(libraryRoot, id, 'demo.html')
}

/** Must run before app 'ready'. */
export function registerDemoScheme(protocol: { registerSchemesAsPrivileged(s: Array<{ scheme: string; privileges: Record<string, boolean> }>): void }): void {
  protocol.registerSchemesAsPrivileged([{ scheme: DEMO_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }])
}

interface ProtocolLike { handle(scheme: string, h: (req: { url: string }) => Promise<Response>): void }

export function handleDemoProtocol(protocol: ProtocolLike, libraryRoot: string): void {
  protocol.handle(DEMO_SCHEME, async (req) => {
    const file = resolveDemoUrl(req.url, libraryRoot)
    if (!file) return new Response('Not found', { status: 404 })
    try {
      return new Response(await readFile(file), { headers: { 'content-type': 'text/html; charset=utf-8' } })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}
