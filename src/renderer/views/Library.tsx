import { useEffect, useMemo, useState } from 'react'
import type { DemoMeta } from '../../shared/types'
import { DemoCard } from '../components/DemoCard'
import { PillButton } from '../components/PillButton'
import { useT } from '../i18n'

export function Library({ onOpen, onNewDemo }: { onOpen: (id: string) => void; onNewDemo: () => void }) {
  const t = useT()
  const [demos, setDemos] = useState<DemoMeta[] | null>(null)
  const [q, setQ] = useState('')

  useEffect(() => {
    let alive = true
    const load = () => { void window.studio.library.list().then((d) => { if (alive) setDemos(d) }) }
    load()
    // A finished job adds a demo: reload whenever the queue changes.
    const off = window.studio.jobs.onChanged(load)
    return () => { alive = false; off() }
  }, [])

  const shown = useMemo(() => {
    const n = q.trim().toLowerCase()
    return (demos ?? []).filter((d) => !n || d.title.toLowerCase().includes(n) || d.vendor.toLowerCase().includes(n))
  }, [demos, q])

  return (
    <div className="page">
      <div className="hero">
        <h1>{t('library.title')}</h1>
        <p>{t('library.subtitle')}</p>
        <input
          type="search"
          className="search"
          aria-label={t('library.search')}
          placeholder={t('library.search')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      {demos && demos.length === 0 ? (
        <div className="empty">
          <span>{t('library.empty')}</span>
          <PillButton large onClick={onNewDemo}>{t('nav.newDemo')}</PillButton>
        </div>
      ) : demos && shown.length === 0 ? (
        <div className="empty"><span>{t('library.noMatch')}</span></div>
      ) : (
        <div className="grid">{shown.map((d) => <DemoCard key={d.id} demo={d} onOpen={onOpen} />)}</div>
      )}
    </div>
  )
}
