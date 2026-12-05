import { describe, it, expect } from 'vitest'
import { advanceStageTimes, closeStageTimes, stageDuration, stageDurations } from '../../src/shared/stage-times'

const T = (s: number) => new Date(Date.UTC(2026, 0, 1) + s * 1000).toISOString()
const at = (s: number) => Date.parse(T(s))

describe('stage times', () => {
  it('opens the first stage, closes it when the next one starts', () => {
    let t = advanceStageTimes(undefined, 'video', T(0))
    expect(t).toEqual({ video: { start: T(0) } })
    t = advanceStageTimes(t, 'facts', T(192))
    expect(t).toEqual({ video: { start: T(0), end: T(192) }, facts: { start: T(192) } })
    expect(stageDuration(t, 'video', at(999))).toBe(192_000)
    expect(stageDuration(t, 'facts', at(200))).toBe(8_000) // open: counts up to now
    expect(stageDuration(t, 'build', at(200))).toBeUndefined()
  })
  it('same stage again (detail change) changes nothing', () => {
    const t = advanceStageTimes(undefined, 'build', T(0))
    expect(advanceStageTimes(t, 'build', T(50))).toBe(t)
  })
  it('re-entering a stage keeps the earlier time', () => {
    let t = advanceStageTimes(undefined, 'build', T(0))
    t = advanceStageTimes(t, 'test', T(100))
    t = advanceStageTimes(t, 'build', T(160)) // fix after a failed test
    t = advanceStageTimes(t, 'test', T(200))
    t = closeStageTimes(t, T(230))!
    expect(stageDurations(t, at(999))).toEqual({ build: 140_000, test: 90_000 })
  })
  it('closeStageTimes closes only the open stage and is a no-op without one', () => {
    expect(closeStageTimes(undefined, T(1))).toBeUndefined()
    const t = closeStageTimes(advanceStageTimes(undefined, 'done', T(5)), T(9))!
    expect(t.done).toEqual({ start: T(5), end: T(9) })
    expect(closeStageTimes(t, T(20))).toBe(t)
  })
  it('ignores unparsable times', () => {
    expect(stageDuration({ video: { start: 'x' } }, 'video', at(1))).toBeUndefined()
  })
})
