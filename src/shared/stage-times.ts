import type { Stage, StageTimes } from './types'

const STAGE_ORDER: Stage[] = ['video', 'facts', 'build', 'test', 'done']

const ms = (iso: string): number => Date.parse(iso)

/**
 * Returns new stage times after a status change to `stage` at `at` (ISO time).
 * Same stage again (e.g. only the detail changed): unchanged. A new stage closes the open one and
 * opens itself. Re-entering a stage (build → test → build for a fix) keeps the earlier span in
 * `prevMs`, so durations are the real time spent in that stage.
 */
export function advanceStageTimes(times: StageTimes | undefined, stage: Stage, at: string): StageTimes {
  const cur = times ?? {}
  const open = STAGE_ORDER.find(s => cur[s] && !cur[s]!.end)
  if (open === stage) return cur
  const next: StageTimes = { ...cur }
  if (open) next[open] = { ...cur[open]!, end: at }
  const prev = cur[stage]
  next[stage] = prev?.end
    ? { start: at, prevMs: (prev.prevMs ?? 0) + Math.max(0, ms(prev.end) - ms(prev.start)) }
    : { start: at }
  return next
}

/** Closes the open stage at `at` (job finished, failed or cancelled). Unchanged when nothing is open. */
export function closeStageTimes(times: StageTimes | undefined, at: string): StageTimes | undefined {
  if (!times) return times
  const open = STAGE_ORDER.find(s => times[s] && !times[s]!.end)
  if (!open) return times
  return { ...times, [open]: { ...times[open]!, end: at } }
}

/** Milliseconds spent in `stage`; an open stage counts up to `now` (epoch ms). Undefined when never entered. */
export function stageDuration(times: StageTimes | undefined, stage: Stage, now: number): number | undefined {
  const t = times?.[stage]
  if (!t) return undefined
  const start = ms(t.start)
  const end = t.end ? ms(t.end) : now
  if (Number.isNaN(start) || Number.isNaN(end)) return undefined
  return (t.prevMs ?? 0) + Math.max(0, end - start)
}

/** Duration per entered stage in ms; open stages count up to `now`. */
export function stageDurations(times: StageTimes | undefined, now: number): Partial<Record<Stage, number>> {
  const out: Partial<Record<Stage, number>> = {}
  for (const s of STAGE_ORDER) {
    const d = stageDuration(times, s, now)
    if (d !== undefined) out[s] = d
  }
  return out
}
