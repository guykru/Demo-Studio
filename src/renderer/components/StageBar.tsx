import type { Stage, StageTimes } from '../../shared/types'
import { stageDuration } from '../../shared/stage-times'
import { useT } from '../i18n'

export const STAGES: Stage[] = ['video', 'facts', 'build', 'test', 'done']

/** m:ss (minutes keep counting past 59). */
export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(s / 60)
  return `${m}:${String(s % 60).padStart(2, '0')}`
}

/**
 * Progress segments. With `times`, each entered stage shows how long it took (the open stage counts
 * up to `now`), also after the job has ended.
 */
export function StageBar({ stage, finished, times, now }: { stage?: Stage; finished?: boolean; times?: StageTimes; now?: number }) {
  const t = useT()
  const idx = finished ? STAGES.length : stage ? STAGES.indexOf(stage) : -1
  const at = now ?? Date.now()
  return (
    <ol className="stagebar" aria-label={t('queue.stages')}>
      {STAGES.map((s, i) => {
        const d = stageDuration(times, s, at)
        return (
          <li key={s} className={i < idx ? 'done' : i === idx ? 'active' : ''} aria-current={i === idx ? 'step' : undefined}>
            {t(`stage.${s}`)}
            {d !== undefined && (
              <span className="stagebar-time" data-testid={`stage-time-${s}`} title={t('queue.stageTime')}>
                {formatElapsed(d)}
              </span>
            )}
          </li>
        )
      })}
    </ol>
  )
}
