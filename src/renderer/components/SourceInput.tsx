import { forwardRef, useState, type DragEvent } from 'react'
import { useT } from '../i18n'

export const SourceInput = forwardRef<HTMLInputElement, {
  value: string
  error?: string
  onChange: (v: string) => void
  onFile: (file: File) => void
  onBlur: () => void
}>(function SourceInput({ value, error, onChange, onFile, onBlur }, ref) {
  const t = useT()
  const [over, setOver] = useState(false)
  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    const f = e.dataTransfer?.files?.[0]
    if (f) onFile(f)
  }
  return (
    <div className="source">
      <div
        className={`dropzone${over ? ' over' : ''}${error ? ' invalid' : ''}`}
        data-testid="drop-zone"
        onDragOver={(e) => { e.preventDefault(); setOver(true) }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
      >
        <input
          ref={ref}
          type="text"
          className="source-input"
          aria-label={t('queue.url')}
          aria-invalid={error ? true : undefined}
          placeholder={t('queue.urlPlaceholder')}
          value={value}
          spellCheck={false}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
        />
        <span className="dropzone-hint">{t('queue.drop')}</span>
      </div>
      {error && <p className="source-error" role="alert">{error}</p>}
    </div>
  )
})
