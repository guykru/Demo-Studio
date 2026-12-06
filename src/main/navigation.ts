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

/** A presentation window may only show its own demo (`ds-demo://<id>/demo.html`), never another page or file. */
export function isDemoNavigation(url: string, demoUrl: string): boolean {
  try {
    const target = new URL(url), own = new URL(demoUrl)
    return own.protocol === 'ds-demo:' && target.protocol === own.protocol && target.host === own.host && target.pathname === own.pathname
  } catch { return false }
}
