import { useEffect, useMemo, useRef, useState } from 'react'
import type { Audience, Job } from '../../shared/types'
import { validateSource } from '../../shared/source'
import { JobCard } from '../components/JobCard'
import { PausedBanner } from '../components/PausedBanner'
import { PillButton } from '../components/PillButton'
import { Segmented } from '../components/Segmented'
import { SourceInput } from '../components/SourceInput'
import { useT, type Key } from '../i18n'

const LANGS = [
  { value: 'de', label: 'Deutsch' }, { value: 'en', label: 'English' },
  { value: 'fr', label: 'Français' }, { value: 'it', label: 'Italiano' }
]
const AUDIENCES: Audience[] = ['kunde', 'intern', 'schulung']

export function Queue({ jobs, uiLang, focusSignal }: { jobs: Job[]; uiLang: string; focusSignal: number }) {
  const t = useT()
  const urlRef = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [touched, setTouched] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const [language, setLanguage] = useState(uiLang)
  const [audience, setAudience] = useState<Audience>('kunde')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => { urlRef.current?.focus() }, [focusSignal])

  const result = useMemo(() => (text.trim() ? validateSource(text) : null), [text])
  const errKey = serverError ?? (touched && result && !result.ok ? result.reason : null)
  const error = errKey ? t((errKey in KNOWN ? `source.${errKey}` : 'source.unknown') as Key) : undefined
  const canBuild = !!result?.ok && !busy

  const edit = (v: string) => { setText(v); setServerError(null); setTouched(false) }
  const onFile = (file: File) => {
    edit(window.studio.files.pathFor(file))
    setTouched(true)
  }
  const submit = async () => {
    if (!result?.ok) return
    setBusy(true)
    const r = await window.studio.jobs.add({ source: result.source, language, audience, ...(note.trim() ? { note: note.trim() } : {}) })
    setBusy(false)
    if (r.ok) { setText(''); setNote(''); setTouched(false); setServerError(null) } else setServerError(r.reason)
  }

  const ordered = useMemo(() => [...jobs].reverse(), [jobs])
  return (
    <div className="page">
      <div className="hero">
        <h1>{t('queue.title')}</h1>
        <p>{t('queue.subtitle')}</p>
      </div>
      <form className="newjob" onSubmit={(e) => { e.preventDefault(); void submit() }}>
        <SourceInput ref={urlRef} value={text} error={error} onChange={edit} onFile={onFile} onBlur={() => setTouched(true)} />
        <div className="newjob-row">
          <Segmented small label={t('queue.language')} value={language} onChange={setLanguage} options={LANGS} />
          <Segmented<Audience> small label={t('queue.audience')} value={audience} onChange={setAudience}
            options={AUDIENCES.map((a) => ({ value: a, label: t(`audience.${a}` as Key) }))} />
        </div>
        <input
          type="text" className="note" aria-label={t('queue.note')} placeholder={t('queue.notePlaceholder')}
          value={note} onChange={(e) => setNote(e.target.value)}
        />
        <PillButton large type="submit" disabled={!canBuild}>{t('queue.build')}</PillButton>
      </form>
      <PausedBanner />
      {ordered.length === 0 ? (
        <div className="empty"><span>{t('queue.empty')}</span></div>
      ) : (
        <div className="joblist">
          {ordered.some((j) => j.state !== 'waiting' && j.state !== 'running') && (
            <div className="joblist-tools">
              <button type="button" className="linkbtn" title={t('queue.clearHint')} onClick={() => { void window.studio.jobs.clearFinished() }}>
                {t('queue.clear')}
              </button>
            </div>
          )}
          {ordered.map((j) => (
            <JobCard key={j.id} job={j}
              onCancel={(id) => { void window.studio.jobs.cancel(id) }}
              onRetry={(id) => { void window.studio.jobs.retry(id) }} />
          ))}
        </div>
      )}
    </div>
  )
}

const KNOWN: Record<string, true> = { not_url: true, not_video_file: true, relative_path: true, bad_language: true, bad_audience: true }
