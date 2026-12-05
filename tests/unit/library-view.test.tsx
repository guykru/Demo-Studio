// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App } from '../../src/renderer/App'
import type { DemoMeta, StudioApi } from '../../src/shared/types'

const demo = (o: Partial<DemoMeta>): DemoMeta => ({
  id: 'a', title: 'T', vendor: 'V', language: 'de', audience: 'kunde', chapters: 7, steps: 30,
  createdAt: '2026-11-19T10:00:00Z', updatedAt: '2026-11-19T10:00:00Z', skillVersion: '1',
  tests: { validator: true, walk: true, inconsistent: 0 }, ...o
})

function mockStudio(demos: DemoMeta[], language: 'de' | 'en' = 'de'): void {
  const api = {
    library: { list: vi.fn().mockResolvedValue(demos) },
    jobs: { list: vi.fn().mockResolvedValue([]), onChanged: vi.fn(() => () => {}), onProgress: vi.fn(() => () => {}) },
    env: { check: vi.fn().mockResolvedValue({ claude: { path: '/bin/claude', loggedIn: true }, chromium: true, python: true, ffmpeg: true }) },
    settings: {
      get: vi.fn().mockResolvedValue({ language, libraryRoot: '/x' }),
      set: vi.fn().mockImplementation(async (p) => ({ language, libraryRoot: '/x', ...p }))
    }
  }
  ;(window as unknown as { studio: unknown }).studio = api as unknown as StudioApi
}

beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

describe('Library view', () => {
  it('filters cards by search text in title and vendor', async () => {
    mockStudio([
      demo({ id: '1', title: 'GitHub für Einsteiger', vendor: 'GITHUB' }),
      demo({ id: '2', title: 'AZ-900 Cloud-Grundlagen', vendor: 'MICROSOFT' }),
      demo({ id: '3', title: 'Autoscale', vendor: 'Citrix' })
    ])
    render(<App />)
    await screen.findByText('GitHub für Einsteiger')
    const search = screen.getByRole('searchbox', { name: 'Demos durchsuchen' })
    fireEvent.change(search, { target: { value: 'cloud' } })
    expect(screen.queryByText('GitHub für Einsteiger')).toBeNull()
    expect(screen.getByText('AZ-900 Cloud-Grundlagen')).toBeTruthy()
    fireEvent.change(search, { target: { value: 'citrix' } })
    expect(screen.getByText('Autoscale')).toBeTruthy()
    expect(screen.queryByText('AZ-900 Cloud-Grundlagen')).toBeNull()
  })

  it('shows empty state', async () => {
    mockStudio([])
    render(<App />)
    expect(await screen.findByText('Noch keine Demos. Füge einen Videolink ein.')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Neue Demo' }).length).toBeGreaterThanOrEqual(2)
  })

  it('switches to English', async () => {
    mockStudio([demo({ id: '1', title: 'X' })])
    render(<App />)
    await screen.findByText('Deine Demos.')
    fireEvent.click(screen.getByRole('button', { name: 'EN' }))
    await waitFor(() => expect(screen.getByText('Your demos.')).toBeTruthy())
    expect(screen.getByRole('button', { name: 'New demo' })).toBeTruthy()
    expect(window.studio.settings.set).toHaveBeenCalledWith({ language: 'en' })
  })
})
