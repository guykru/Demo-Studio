// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App } from '../../src/renderer/App'
import type { DemoMeta, StudioApi } from '../../src/shared/types'

const ID = '11111111-2222-4333-8444-555555555555'
const meta: DemoMeta = {
  id: ID, title: 'GitHub für Einsteiger', vendor: 'GITHUB', language: 'de', audience: 'kunde', chapters: 7, steps: 30,
  createdAt: '2026-11-19T10:00:00Z', updatedAt: '2026-11-19T10:00:00Z', skillVersion: '1',
  tests: { validator: true, walk: true, inconsistent: 0 }
}
const REPORT = [
  '## Neuer als das Video', '', 'Copilot-Prompt beim Anlegen. Siehe [Doku](https://docs.github.com/x).', '',
  '## Vor dem Kundentermin prüfen', '', 'Preise in CHF: GitHub nennt nur USD.', '',
  '<script>window.__pwned = 1</script>', '', '[evil](javascript:alert(1))'
].join('\n')

function mockStudio(over: { get?: unknown; revise?: unknown } = {}) {
  const api = {
    library: {
      list: vi.fn().mockResolvedValue([meta]),
      get: vi.fn().mockResolvedValue(over.get ?? {
        ok: true, meta, reportMd: REPORT,
        history: [
          { at: '2026-11-19T10:00:00Z', kind: 'created', durationMs: 60000 },
          { at: '2026-11-20T10:00:00Z', kind: 'revised', text: 'Kapitel 3 kürzen', durationMs: 1000 }
        ]
      }),
      present: vi.fn().mockResolvedValue({ ok: true }),
      exportHtml: vi.fn().mockResolvedValue({ ok: true }),
      revise: vi.fn().mockResolvedValue(over.revise ?? { ok: true, job: {} })
    },
    jobs: { list: vi.fn().mockResolvedValue([]), onChanged: vi.fn(() => () => {}), onProgress: vi.fn(() => () => {}) },
    queue: { state: vi.fn().mockResolvedValue({ paused: false, reason: null }), onState: vi.fn(() => () => {}) },
    env: { check: vi.fn().mockResolvedValue({ claude: { path: '/bin/claude', loggedIn: true }, chromium: true, python: true, ffmpeg: true }) },
    settings: {
      get: vi.fn().mockResolvedValue({ language: 'de', libraryRoot: '/x' }),
      set: vi.fn().mockImplementation(async (p) => ({ language: 'de', libraryRoot: '/x', ...p }))
    },
    app: { openExternal: vi.fn().mockResolvedValue({ ok: true }) }
  }
  ;(window as unknown as { studio: unknown }).studio = api as unknown as StudioApi
  return api
}

const openDetail = async () => {
  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: /GitHub für Einsteiger/ }))
  await screen.findByRole('heading', { name: 'GitHub für Einsteiger' })
}

beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

describe('Detail view', () => {
  it('renders report sections', async () => {
    mockStudio()
    await openDetail()
    expect(screen.getByText('GITHUB')).toBeTruthy()
    expect(screen.getByText(/7 Kapitel · 30 Schritte · /)).toBeTruthy()
    expect(await screen.findByRole('heading', { name: 'Neuer als das Video' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Vor dem Kundentermin prüfen' })).toBeTruthy()
    expect(screen.getByText('Preise in CHF: GitHub nennt nur USD.')).toBeTruthy()
    const frame = document.querySelector('iframe')!
    expect(frame.getAttribute('src')).toBe(`ds-demo://${ID}/demo.html`)
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts')
    // raw HTML is not injected
    expect(document.querySelector('.report script')).toBeNull()
    expect(screen.getByText('Kapitel 3 kürzen', { exact: false })).toBeTruthy()
  })

  it('revise sends text and navigates to queue', async () => {
    const api = mockStudio()
    await openDetail()
    const send = screen.getByRole('button', { name: 'Senden' }) as HTMLButtonElement
    expect(send.disabled).toBe(true)
    fireEvent.change(screen.getByRole('textbox', { name: 'Nachbessern' }), { target: { value: '  Kapitel 3 kürzen ' } })
    expect(send.disabled).toBe(false)
    fireEvent.click(send)
    await waitFor(() => expect(api.library.revise).toHaveBeenCalledWith(ID, 'Kapitel 3 kürzen'))
    expect(await screen.findByText('Aus Video wird Demo.')).toBeTruthy()
  })

  it('shows the failure reason and stays when revise fails', async () => {
    mockStudio({ revise: { ok: false, reason: 'no_source' } })
    await openDetail()
    fireEvent.change(screen.getByRole('textbox', { name: 'Nachbessern' }), { target: { value: 'x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Senden' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/Quelle/)
    expect(screen.getByRole('heading', { name: 'GitHub für Einsteiger' })).toBeTruthy()
  })

  it('present and export call the bridge and show failures', async () => {
    const api = mockStudio()
    await openDetail()
    fireEvent.click(screen.getByRole('button', { name: 'Präsentieren' }))
    await waitFor(() => expect(api.library.present).toHaveBeenCalledWith(ID))
    api.library.exportHtml.mockResolvedValueOnce({ ok: false, reason: 'not_found' })
    fireEvent.click(screen.getByRole('button', { name: 'Als HTML exportieren' }))
    await waitFor(() => expect(api.library.exportHtml).toHaveBeenCalledWith(ID))
    expect(await screen.findByRole('alert')).toBeTruthy()
  })

  it('external links use openExternal', async () => {
    const api = mockStudio()
    await openDetail()
    const link = await screen.findByRole('link', { name: 'Doku' })
    const ev = fireEvent.click(link)
    expect(ev).toBe(false) // default prevented
    expect(api.app.openExternal).toHaveBeenCalledWith('https://docs.github.com/x')
    // javascript: links are neutralised
    expect(screen.queryByRole('link', { name: 'evil' })?.getAttribute('href') ?? '').not.toMatch(/^javascript:/i)
  })
})
