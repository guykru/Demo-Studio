import type { Stage } from '../../shared/types'
import { useT } from '../i18n'

const STAGES: Stage[] = ['video', 'facts', 'build', 'test', 'done']

export function BuildToast({ stage, detail }: { stage: Stage; detail?: string }) {
  const t = useT()
  const pct = ((STAGES.indexOf(stage) + 1) / STAGES.length) * 100
  return (
    <div className="toast" role="status">
      <div className="toast-row">
        <b>{t('toast.building')}</b>
        <span>{detail ?? t(`stage.${stage}`)}</span>
      </div>
      <div className="toast-track"><div className="toast-bar" style={{ width: `${pct}%` }} /></div>
    </div>
  )
}
