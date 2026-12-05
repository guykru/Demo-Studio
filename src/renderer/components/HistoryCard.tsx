import { useState } from 'react'
import type { HistoryEntry } from '../../shared/types'
import { useT } from '../i18n'

export function HistoryCard({ history, onRevise, error }: {
  history: HistoryEntry[]
  onRevise: (text: string) => Promise<void>
  error: string | null
}) {
  const t = useT()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const empty = !text.trim()
  const submit = async () => {
    if (empty || busy) return
    setBusy(true)
    try { await onRevise(text.trim()) } finally { setBusy(false) }
  }
  return (
    <section className="detail-card" aria-label={t('detail.history')}>
      <h2>{t('detail.history')}</h2>
      <ul className="history">
        {history.map((h, i) => (
          <li key={i}>
            {new Date(h.at).toLocaleDateString(undefined, { day: '2-digit', month: '2-digit' })} · {h.kind === 'created' ? t('detail.created') : t('detail.revised')}
            {h.kind === 'revised' && h.text ? `: ${h.text}` : ''}
          </li>
        ))}
      </ul>
      <form className="revise" onSubmit={(e) => { e.preventDefault(); void submit() }}>
        <label htmlFor="revise-input">{t('detail.revise')}</label>
        <div className="revise-row">
          <input id="revise-input" type="text" value={text} placeholder={t('detail.revisePlaceholder')} onChange={(e) => setText(e.target.value)} />
          <button type="submit" className="pill dark" disabled={empty || busy}>{t('detail.send')}</button>
        </div>
        {error && <p className="detail-error" role="alert">{error}</p>}
      </form>
    </section>
  )
}
