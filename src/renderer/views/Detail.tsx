import { useEffect, useState } from 'react'
import type { DemoMeta, HistoryEntry } from '../../shared/types'
import { HistoryCard } from '../components/HistoryCard'
import { PillButton } from '../components/PillButton'
import { ReportCard } from '../components/ReportCard'
import { useT, type Key } from '../i18n'

const KNOWN = new Set(['bad_id', 'not_found', 'empty_text', 'no_source', 'open_failed'])

export function Detail({ id, onBack, onRevised }: { id: string; onBack: () => void; onRevised: () => void }) {
  const t = useT()
  const [data, setData] = useState<{ meta: DemoMeta; reportMd: string; history: HistoryEntry[] } | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [reviseError, setReviseError] = useState<string | null>(null)
  const reasonText = (reason: string) => t((KNOWN.has(reason) ? `detail.err.${reason}` : 'detail.err.unknown') as Key)

  useEffect(() => {
    let live = true
    setData(null); setLoadFailed(false)
    void window.studio.library.get(id).then((r) => {
      if (!live) return
      if (r.ok) setData({ meta: r.meta, reportMd: r.reportMd, history: r.history }); else setLoadFailed(true)
    }).catch(() => { if (live) setLoadFailed(true) })
    return () => { live = false }
  }, [id])

  const run = async (call: () => Promise<{ ok: boolean } & { reason?: string }>) => {
    setActionError(null)
    try {
      const r = await call()
      if (!r.ok) setActionError(reasonText(r.reason ?? ''))
    } catch { setActionError(reasonText('')) }
  }

  const revise = async (text: string) => {
    setReviseError(null)
    try {
      const r = await window.studio.library.revise(id, text)
      if (r.ok) onRevised(); else setReviseError(reasonText(r.reason))
    } catch { setReviseError(reasonText('')) }
  }

  const back = <button type="button" className="linkbtn" onClick={onBack}>{t('nav.back')}</button>
  if (!data) return <div className="detail">{back}{loadFailed && <p className="detail-error" role="alert">{reasonText('not_found')}</p>}</div>

  const { meta } = data
  const date = new Date(meta.createdAt).toLocaleDateString(meta.language === 'en' ? 'en-GB' : 'de-DE')
  return (
    <div className="detail">
      {back}
      <div className="detail-head">
        <div className="detail-titles">
          <span className="detail-vendor">{meta.vendor}</span>
          <h1>{meta.title}</h1>
          <span className="detail-meta">{meta.chapters} {t('card.chapters')} · {meta.steps} {t('card.steps')} · {date}</span>
        </div>
        <div className="detail-actions">
          <PillButton large onClick={() => void run(() => window.studio.library.present(id))}>{t('detail.present')}</PillButton>
          <PillButton large className="outline" onClick={() => void run(() => window.studio.library.exportHtml(id))}>{t('detail.export')}</PillButton>
        </div>
      </div>
      {actionError && <p className="detail-error" role="alert">{actionError}</p>}
      <div className="detail-body">
        <div className="detail-preview">
          <iframe title={t('detail.preview')} src={`ds-demo://${id}/demo.html`} sandbox="allow-scripts" />
        </div>
        <div className="detail-side">
          <ReportCard markdown={data.reportMd} />
          <HistoryCard history={data.history} onRevise={revise} error={reviseError} />
        </div>
      </div>
    </div>
  )
}
