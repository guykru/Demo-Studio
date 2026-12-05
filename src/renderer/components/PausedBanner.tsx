import { useCallback, useEffect, useState } from 'react'
import type { QueueState } from '../../shared/types'
import { useT, type Key } from '../i18n'
import { PillButton } from './PillButton'

/** Shows why the queue is paused (login, usage limit, no claude) with a re-check that resumes it when OK. */
export function PausedBanner() {
  const t = useT()
  const [state, setState] = useState<QueueState>({ paused: false, reason: null })
  const [checking, setChecking] = useState(false)
  const refresh = useCallback(() => window.studio.queue.state().then(setState).catch(() => {}), [])
  useEffect(() => {
    void refresh()
    return window.studio.queue.onState(setState)
  }, [refresh])
  const recheck = async () => {
    setChecking(true)
    try { await window.studio.env.check() } catch { /* banner stays */ }
    await refresh()
    setChecking(false)
  }
  if (!state.paused || state.reason === 'quit') return null
  const reason = state.reason ?? 'other'
  return (
    <div className="paused" role="status">
      <div>
        <div className="paused-title">{t('queue.paused.title')}</div>
        <p className="paused-msg">{t(`queue.paused.${reason}` as Key)}</p>
      </div>
      <PillButton onClick={() => { void recheck() }} disabled={checking}>{checking ? t('queue.checking') : t('queue.recheck')}</PillButton>
    </div>
  )
}
