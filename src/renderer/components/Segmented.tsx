export interface SegmentOption<V extends string> { value: V; label: string }

export function Segmented<V extends string>(props: {
  options: SegmentOption<V>[]
  value: V
  onChange: (v: V) => void
  small?: boolean
  label?: string
}) {
  return (
    <div className={`segmented${props.small ? ' small' : ''}`} role="group" aria-label={props.label}>
      {props.options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === props.value} onClick={() => props.onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}
