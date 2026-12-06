// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App } from '../../src/renderer/App'
import type { Job, StudioApi } from '../../src/shared/types'

const job = (o: Partial<Job>): Job => ({
  id: 'j1', input: { source: { kind: 'url', url: 'https://youtu.be/abc' }, language: 'de', audience: 'kunde' },
  state: 'waiting', createdAt: '2026-12-05T10:00:00Z', ...o
})

function mockStudio(jobs: Job[] = [], pathFor: (f: File) => string = (f) => `/x/${f.name}`, pause: { paused: boolean; reason: string | null } = { paused: false, reason: null }) {
  const api = {
    library: { list: vi.fn().mockResolvedValue([]) },
    jobs: {
      list: vi.fn().mockResolvedValue(jobs),
      add: vi.fn().mockResolvedValue({ ok: true, job: job({}) }),
      cancel: vi.fn().mockResolvedValue({ ok: true }),
      retry: vi.fn().mockResolvedValue({ ok: true }),
      clearFinished: vi.fn().mockResolvedValue({ ok: true, removed: 1 }),
      onChanged: vi.fn(() => () => {}),
      onProgress: vi.fn(() => () => {})
    },
    queue: {
      state: vi.fn().mockResolvedValue(pause),
      onState: vi.fn(() => () => {})
    },
    files: { pathFor: vi.fn(pathFor) },
    env: { check: vi.fn().mockResolvedValue({ claude: { path: '/bin/claude', loggedIn: true }, chromium: true, python: true, ffmpeg: true }) },
    settings: {
      get: vi.fn().mockResolvedValue({ language: 'de', libraryRoot: '/x' }),
      set: vi.fn().mockImplementation(async (p) => ({ language: 'de', libraryRoot: '/x', ...p }))
    }
  }
  ;(window as unknown as { studio: unknown }).studio = api as unknown as StudioApi
  return api
}

const openQueue = async () => {
  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: /^Warteschlange/ }))
}

beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

describe('Queue view', () => {
  it('rejects pdf drop with message', async () => {
    const api = mockStudio()
    await openQueue()
    const zone = await screen.findByTestId('drop-zone')
    const file = new File(['x'], 'a.pdf', { type: 'application/pdf' })
    fireEvent.drop(zone, { dataTransfer: { files: [file] } })
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toMatch(/kein Video/)
    expect((screen.getByRole('button', { name: 'Demo bauen' }) as HTMLButtonElement).disabled).toBe(true)
    expect(api.jobs.add).not.toHaveBeenCalled()
  })

  it('disables Demo bauen for empty input', async () => {
    mockStudio()
    await openQueue()
    const btn = (await screen.findByRole('button', { name: 'Demo bauen' })) as HTMLButtonElement
    expect(btn.disabled).toBe(true)
    fireEvent.change(screen.getByRole('textbox', { name: 'Videolink' }), { target: { value: 'youtube.com/watch?v=abc' } })
    expect(btn.disabled).toBe(false)
    fireEvent.click(btn)
    await waitFor(() => expect(window.studio.jobs.add).toHaveBeenCalledWith(
      expect.objectContaining({ source: { kind: 'url', url: 'https://youtube.com/watch?v=abc' }, language: 'de', audience: 'kunde' })
    ))
  })

  it('shows login hint for needs_login', async () => {
    const api = mockStudio([job({ state: 'needs_login' })])
    await openQueue()
    expect(await screen.findByText(/Terminal.*claude/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(api.jobs.retry).toHaveBeenCalledWith('j1')
  })

  it('shows a paused banner with the reason and re-checks on "Erneut prüfen"', async () => {
    const api = mockStudio([job({ state: 'waiting' })], undefined, { paused: true, reason: 'login' })
    await openQueue()
    const banner = await screen.findByRole('status')
    expect(banner.textContent).toMatch(/Warteschlange pausiert/)
    expect(banner.textContent).toMatch(/nicht angemeldet/)
    api.env.check.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Erneut prüfen' }))
    await waitFor(() => expect(api.env.check).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(api.queue.state).toHaveBeenCalledTimes(2))
  })
  it('a login pause offers Claude Code\'s own login from the banner', async () => {
    const api = mockStudio([job({ state: 'waiting' })], undefined, { paused: true, reason: 'login' })
    const openLogin = vi.fn().mockResolvedValue({ ok: true })
    Object.assign(api.env, { openLogin })
    await openQueue()
    fireEvent.click(await screen.findByRole('button', { name: 'Bei Claude anmelden' }))
    await waitFor(() => expect(openLogin).toHaveBeenCalledWith())
    expect(await screen.findByText(/Im Terminal öffnet sich Claude Code/)).toBeTruthy()
  })
  it('no login button for a usage-limit pause', async () => {
    mockStudio([], undefined, { paused: true, reason: 'limit' })
    await openQueue()
    await screen.findByRole('status')
    expect(screen.queryByRole('button', { name: 'Bei Claude anmelden' })).toBeNull()
  })
  it('shows the usage-limit reason and no banner when not paused', async () => {
    mockStudio([], undefined, { paused: true, reason: 'limit' })
    await openQueue()
    expect((await screen.findByRole('status')).textContent).toMatch(/Nutzungslimit/)
    cleanup()
    mockStudio()
    await openQueue()
    await screen.findByRole('button', { name: 'Demo bauen' })
    expect(screen.queryByRole('status')).toBeNull()
  })
  it('stage bar marks build active', async () => {
    const api = mockStudio([job({ state: 'running', stage: 'build', detail: 'Kapitel 3', startedAt: '2026-12-05T10:00:00Z' })])
    await openQueue()
    const active = await screen.findByRole('listitem', { current: 'step' })
    expect(active.textContent).toBe('Bauen')
    expect(screen.getAllByRole('listitem')).toHaveLength(5)
    expect(document.querySelector('.jobcard-detail')?.textContent).toBe('Kapitel 3')
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
    expect(api.jobs.cancel).toHaveBeenCalledWith('j1')
  })
})

describe('document-level drop guard', () => {
  it('prevents default for dragover and drop outside the drop zone', async () => {
    mockStudio()
    await openQueue()
    for (const type of ['dragover', 'drop']) {
      const ev = new Event(type, { bubbles: true, cancelable: true })
      document.body.dispatchEvent(ev)
      expect(ev.defaultPrevented).toBe(true)
    }
  })
  it('offers "Verlauf löschen" only when there are ended jobs', async () => {
    const api = mockStudio([job({ id: 'a', state: 'failed', error: 'x' }), job({ id: 'b' })])
    await openQueue()
    fireEvent.click(await screen.findByRole('button', { name: 'Verlauf löschen' }))
    expect(api.jobs.clearFinished).toHaveBeenCalledTimes(1)
    cleanup()
    mockStudio([job({ id: 'b' })])
    await openQueue()
    await screen.findByText('https://youtu.be/abc')
    expect(screen.queryByRole('button', { name: 'Verlauf löschen' })).toBeNull()
  })
})
