/** Decides whether the app window may navigate to `url`: only its own renderer entry point. */
export function isAppNavigation(url: string, opts: { appUrl: string; devUrl?: string }): boolean {
  let target: URL
  try { target = new URL(url) } catch { return false }
  if (opts.devUrl) {
    try {
      const dev = new URL(opts.devUrl)
      return target.origin === dev.origin && target.protocol.startsWith('http')
    } catch { return false }
  }
  try {
    const app = new URL(opts.appUrl)
    return target.protocol === 'file:' && target.pathname === app.pathname
  } catch { return false }
}
