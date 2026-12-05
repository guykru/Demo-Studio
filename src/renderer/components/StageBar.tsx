import type { Stage } from '../../shared/types'
import { useT } from '../i18n'

export const STAGES: Stage[] = ['video', 'facts', 'build', 'test', 'done']

export function StageBar({ stage, finished }: { stage?: Stage; finished?: boolean }) {
  const t = useT()
  const idx = finished ? STAGES.length : stage ? STAGES.indexOf(stage) : -1
  return (
    <ol className="stagebar" aria-label={t('queue.stages')}>
      {STAGES.map((s, i) => (
        <li key={s} className={i < idx ? 'done' : i === idx ? 'active' : ''} aria-current={i === idx ? 'step' : undefined}>
          {t(`stage.${s}`)}
        </li>
      ))}
    </ol>
  )
}
