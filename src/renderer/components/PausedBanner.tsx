import { useCallback, useEffect, useState } from 'react'
import type { QueueState } from '../../shared/types'
import { useT, type Key } from '../i18n'
import { PillButton } from './PillButton'

/** Shows why the queue is paused (login, usage limit, no claude) with a re-check that resumes it when OK. */
export function PausedBanner() {
  const t = useT()
  const [state, setState] = useState<QueueState>({ paused: false, reason: null })
  const [checking, setChecking] = useState(false)
  const [login, setLogin] = useState<'idle' | 'opened' | 'failed'>('idle')
  const refresh = useCallback(() => window.studio.queue.state().then(setState).catch(() => {}), [])
  useEffect(() => {
    void refresh()
    return window.studio.queue.onState(setState)
  }, [refresh])
  const recheck = async () => {
    setChecking(true)
    try { await window.studio.env.check(true) } catch { /* banner stays */ }
    await refresh()
    setChecking(false)
  }
  const openLogin = async () => {
    const r = await window.studio.env.openLogin().catch(() => ({ ok: false as const, reason: 'open_failed' }))
    setLogin(r.ok ? 'opened' : 'failed')
  }
  if (!state.paused || state.reason === 'quit') return null
  const reason = state.reason ?? 'other'
  return (
    <div className="paused" role="status">
      <div>
        <div className="paused-title">{t('queue.paused.title')}</div>
        <p className="paused-msg">{t(`queue.paused.${reason}` as Key)}</p>
        {login === 'opened' && <p className="paused-msg">{t('onb.login.terminalHint')}</p>}
        {login === 'failed' && <p className="paused-msg" role="alert">{t('onb.login.openFailed')}</p>}
      </div>
      <div className="paused-actions">
        {reason === 'login' && <PillButton className="ghost" onClick={() => { void openLogin() }}>{t('onb.login.signIn')}</PillButton>}
        <PillButton onClick={() => { void recheck() }} disabled={checking}>{checking ? t('queue.checking') : t('queue.recheck')}</PillButton>
      </div>
    </div>
  )
}
