import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { EnvStatus } from '../../shared/types'
import { PillButton } from '../components/PillButton'
import { useT } from '../i18n'

export const INSTALL_URL = 'https://code.claude.com/docs/en/setup'

/** True when the environment blocks building demos (login `unknown` does not block). */
export const envBlocks = (e: EnvStatus): boolean => !e.claude.path || e.claude.loggedIn === false || !e.chromium

function Step({ n, title, ok, children }: { n: number; title: string; ok: boolean; children: ReactNode }) {
  const t = useT()
  return (
    <section className={`onb-step${ok ? ' ok' : ''}`} aria-label={title}>
      <div className="onb-num" aria-hidden="true">{ok ? '✓' : n}</div>
      <div className="onb-body">
        <h2>{title}{ok && <span className="onb-ok">{t('onb.ok')}</span>}</h2>
        {children}
      </div>
    </section>
  )
}

export function Onboarding({ initial, onFinish }: { initial?: EnvStatus; onFinish: () => void }) {
  const t = useT()
  const [env, setEnv] = useState<EnvStatus | null>(initial ?? null)
  const [checking, setChecking] = useState(!initial)
  const [installing, setInstalling] = useState(false)
  const [installError, setInstallError] = useState<string | null>(null)
  const [libraryRoot, setLibraryRoot] = useState('')
  const [changed, setChanged] = useState(false)
  const [login, setLogin] = useState<'idle' | 'opening' | 'opened' | 'failed'>('idle')

  // Buttons ask for the full login probe; opening the page only needs the quick status check.
  const recheck = useCallback(async (full = true) => {
    setChecking(true)
    try { setEnv(await window.studio.env.check(full)) } finally { setChecking(false) }
  }, [])

  useEffect(() => {
    if (!initial) void recheck(false)
    void window.studio.settings.get().then((s) => setLibraryRoot(s.libraryRoot))
  }, [initial, recheck])

  // Main pushes login changes (focus re-check after the terminal login, pre-flight, builds).
  useEffect(() => window.studio.env.onStatus?.((st) => {
    const loggedIn = st.state === 'logged_in' ? true : st.state === 'logged_out' ? false : st.state === 'unknown' ? 'unknown' as const : null
    if (loggedIn === null) return
    setEnv((e) => (e && e.claude.path ? { ...e, claude: { ...e.claude, loggedIn } } : e))
  }), [])

  const openLogin = async () => {
    setLogin('opening')
    const r = await window.studio.env.openLogin().catch(() => ({ ok: false as const, reason: 'open_failed' }))
    setLogin(r.ok ? 'opened' : 'failed')
  }

  const install = async () => {
    setInstalling(true); setInstallError(null)
    const r = await window.studio.env.ensureChromium()
    setInstalling(false)
    if (r.ok) await recheck(false); else setInstallError(r.reason)
  }
  const pick = async () => {
    const r = await window.studio.settings.pickLibraryRoot()
    if (r.ok) { setLibraryRoot(r.path); setChanged(true) }
  }

  const claudeOk = !!env?.claude.path
  const loginOk = claudeOk && env?.claude.loggedIn !== false
  const chromiumOk = !!env?.chromium
  const ready = !!env && claudeOk && loginOk && chromiumOk

  return (
    <div className="page onb">
      <div className="hero">
        <h1>{t('onb.title')}</h1>
        <p>{t('onb.subtitle')}</p>
      </div>
      <div className="onb-list">
        <Step n={1} title={t('onb.claude.title')} ok={claudeOk}>
          {!env ? <p>{t('onb.checking')}</p> : claudeOk ? (
            <p>{t('onb.claude.found')}{env.claude.version ? ` (${env.claude.version})` : ''}</p>
          ) : (
            <>
              <p>{t('onb.claude.missing')}</p>
              {env.claude.cmdOnly && <p className="onb-hint" data-testid="cmd-only">{t('onb.claude.cmdOnly')}</p>}
              <div className="onb-actions">
                <PillButton onClick={() => { void window.studio.app.openExternal(INSTALL_URL) }}>{t('onb.claude.open')}</PillButton>
                <PillButton className="ghost" disabled={checking} onClick={() => { void recheck() }}>{t('onb.claude.recheck')}</PillButton>
              </div>
            </>
          )}
        </Step>
        <Step n={2} title={t('onb.login.title')} ok={loginOk && env?.claude.loggedIn === true}>
          {!env ? <p>{t('onb.checking')}</p> : !claudeOk ? <p className="onb-muted">{t('onb.login.needsClaude')}</p> : (
            <>
              {env.claude.loggedIn === false ? <p>{t('onb.login.false')}</p>
                : env.claude.loggedIn === true ? <p>{t('onb.login.ok')}</p>
                : <p className="onb-hint" data-testid="login-unknown">{t('onb.login.unknown')}</p>}
              <div className="onb-actions">
                <PillButton className={env.claude.loggedIn === true ? 'ghost' : undefined} disabled={login === 'opening'} onClick={() => { void openLogin() }}>
                  {env.claude.loggedIn === true ? t('onb.login.signInAgain') : t('onb.login.signIn')}
                </PillButton>
                {env.claude.loggedIn === false && (
                  <PillButton className="ghost" disabled={checking} onClick={() => { void recheck() }}>{t('onb.claude.recheck')}</PillButton>
                )}
              </div>
              {login === 'opened' && <p className="onb-hint" role="status">{t('onb.login.terminalHint')}</p>}
              {login === 'failed' && <p className="onb-error" role="alert">{t('onb.login.openFailed')}</p>}
            </>
          )}
        </Step>
        <Step n={3} title={t('onb.browser.title')} ok={chromiumOk}>
          {!env ? <p>{t('onb.checking')}</p> : chromiumOk ? <p>{t('onb.browser.ok')}</p> : (
            <>
              <p>{t('onb.browser.missing')}</p>
              {installing && <div className="onb-progress" role="progressbar" aria-label={t('onb.browser.loading')}><span /></div>}
              {installError && <p className="onb-error" role="alert">{t('onb.browser.failed')}: {installError}</p>}
              <div className="onb-actions">
                <PillButton disabled={installing} onClick={() => { void install() }}>
                  {installing ? t('onb.browser.loading') : installError ? t('onb.browser.retry') : t('onb.browser.install')}
                </PillButton>
              </div>
            </>
          )}
        </Step>
        <Step n={4} title={t('onb.library.title')} ok={!!libraryRoot}>
          <p className="onb-path">{libraryRoot}</p>
          <div className="onb-actions"><PillButton className="ghost" onClick={() => { void pick() }}>{t('onb.library.change')}</PillButton></div>
          {changed && <p className="onb-hint">{t('onb.library.restart')}</p>}
        </Step>
      </div>
      <div className="onb-footer">
        <PillButton large disabled={!ready} onClick={onFinish}>{t('onb.next')}</PillButton>
      </div>
    </div>
  )
}
