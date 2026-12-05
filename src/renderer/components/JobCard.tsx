import { useEffect, useState } from 'react'
import type { Job } from '../../shared/types'
import { useT, type Key } from '../i18n'
import { PillButton } from './PillButton'
import { StageBar, formatElapsed } from './StageBar'

const RETRYABLE = new Set(['failed', 'interrupted', 'needs_login', 'paused_limit'])
const MESSAGE = new Set(['waiting', 'failed', 'interrupted', 'needs_login', 'paused_limit', 'cancelled'])

export { formatElapsed }

export function sourceTitle(job: Job): string {
  const s = job.input.source
  return s.kind === 'url' ? s.url : s.path.split(/[\\/]/).pop() || s.path
}

const LANG_LABEL: Record<string, string> = { de: 'Deutsch', en: 'English', fr: 'Français', it: 'Italiano' }

export function JobCard({ job, onCancel, onRetry }: { job: Job; onCancel: (id: string) => void; onRetry: (id: string) => void }) {
  const t = useT()
  const [now, setNow] = useState(() => Date.now())
  const live = job.state === 'running'
  useEffect(() => {
    if (!live) return
    const i = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(i)
  }, [live])
  const start = Date.parse(job.startedAt ?? job.createdAt)
  const end = job.endedAt ? Date.parse(job.endedAt) : now
  const showElapsed = job.state !== 'waiting' && !Number.isNaN(start)
  return (
    <article className="jobcard" data-state={job.state}>
      <div className="jobcard-head">
        <div>
          <div className="jobcard-title">{sourceTitle(job)}</div>
          <div className="jobcard-meta">
            {LANG_LABEL[job.input.language] ?? job.input.language} · {t(`audience.${job.input.audience}` as Key)}
            {showElapsed && <> · <span aria-label={t('queue.elapsed')}>{formatElapsed(end - start)}</span></>}
          </div>
        </div>
      </div>
      <StageBar stage={job.stage} finished={job.state === 'done'} times={job.stageTimes} now={end} />
      {job.detail && job.state === 'running' && <div className="jobcard-detail">{job.detail}</div>}
      {MESSAGE.has(job.state) && <p className="jobcard-msg">{t(`state.${job.state}` as Key)}</p>}
      {job.state === 'failed' && job.error && <p className="jobcard-err">{job.error}</p>}
      <div className="jobcard-actions">
        {(job.state === 'running' || job.state === 'waiting') && <PillButton className="ghost" onClick={() => onCancel(job.id)}>{t('queue.cancel')}</PillButton>}
        {RETRYABLE.has(job.state) && <PillButton onClick={() => onRetry(job.id)}>{t('queue.retry')}</PillButton>}
      </div>
    </article>
  )
}
