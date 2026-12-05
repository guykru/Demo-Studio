import type { DemoMeta } from '../../shared/types'
import { useT } from '../i18n'

const PALETTE = ['#3A3A3C', '#8E5BC2', '#C4683F', '#2E6FD8', '#2F8F6B', '#B0476B']
export const cardColor = (vendor: string): string => {
  let h = 0
  for (const c of vendor) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return PALETTE[h % PALETTE.length]
}

export function DemoCard({ demo, onOpen }: { demo: DemoMeta; onOpen: (id: string) => void }) {
  const t = useT()
  const date = new Date(demo.createdAt).toLocaleDateString(demo.language === 'en' ? 'en-GB' : 'de-DE')
  return (
    <button type="button" className="card" onClick={() => onOpen(demo.id)}>
      <div className="card-visual" style={{ background: cardColor(demo.vendor) }} aria-hidden="true">
        <div><span style={{ width: '70%' }} /><span /></div>
      </div>
      <div className="card-body">
        <span className="card-vendor">{demo.vendor}</span>
        <span className="card-title">{demo.title}</span>
        <span className="card-meta">
          {demo.chapters} {t('card.chapters')} · {demo.steps} {t('card.steps')} · {date}
        </span>
      </div>
    </button>
  )
}
