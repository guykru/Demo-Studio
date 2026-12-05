// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { JobCard } from '../../src/renderer/components/JobCard'
import { StageBar } from '../../src/renderer/components/StageBar'
import { LangContext } from '../../src/renderer/i18n'
import type { Job } from '../../src/shared/types'

afterEach(cleanup)
const T = (s: number) => new Date(Date.UTC(2026, 11, 5, 10) + s * 1000).toISOString()

describe('StageBar timing', () => {
  it('shows the time of each entered stage under its segment; the open stage counts up to now', () => {
    render(<StageBar stage="facts" times={{ video: { start: T(0), end: T(192) }, facts: { start: T(192) } }} now={Date.parse(T(200))} />)
    expect(screen.getByTestId('stage-time-video').textContent).toBe('3:12')
    expect(screen.getByTestId('stage-time-facts').textContent).toBe('0:08')
    expect(screen.queryByTestId('stage-time-build')).toBeNull()
  })
  it('no times: no durations (older jobs)', () => {
    render(<StageBar stage="build" />)
    expect(screen.queryByTestId(/stage-time-/)).toBeNull()
  })
  it('JobCard keeps the durations after the job ended (frozen at endedAt) with an en tooltip', () => {
    const job: Job = {
      id: 'j', state: 'done', createdAt: T(0), startedAt: T(0), endedAt: T(1500), stage: 'done',
      input: { source: { kind: 'url', url: 'https://youtu.be/x' }, language: 'en', audience: 'kunde' },
      stageTimes: {
        video: { start: T(10), end: T(200) }, facts: { start: T(200), end: T(500) },
        build: { start: T(500), end: T(1300) }, test: { start: T(1300), end: T(1490) }, done: { start: T(1490), end: T(1500) },
      },
    }
    render(<LangContext.Provider value="en"><JobCard job={job} onCancel={() => {}} onRetry={() => {}} /></LangContext.Provider>)
    expect(['video', 'facts', 'build', 'test', 'done'].map(s => screen.getByTestId(`stage-time-${s}`).textContent))
      .toEqual(['3:10', '5:00', '13:20', '3:10', '0:10'])
    expect(screen.getByTestId('stage-time-build').getAttribute('title')).toBe('Time in this stage')
  })
})
