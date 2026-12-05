// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App } from '../../src/renderer/App'
import { Onboarding } from '../../src/renderer/views/Onboarding'
import type { EnvStatus, StudioApi } from '../../src/shared/types'

const env = (o: { path?: string | null; loggedIn?: boolean | 'unknown'; cmdOnly?: boolean; chromium?: boolean } = {}): EnvStatus => ({
  claude: { path: o.path === undefined ? '/bin/claude' : o.path, loggedIn: o.loggedIn ?? true, ...(o.cmdOnly ? { cmdOnly: true } : {}) },
  chromium: o.chromium ?? true, python: true, ffmpeg: true
})

let statusCb: ((s: { state: string }) => void) | undefined
function mockStudio(status: EnvStatus | EnvStatus[]) {
  const seq = Array.isArray(status) ? [...status] : [status]
  const api = {
    env: {
      check: vi.fn(async () => (seq.length > 1 ? seq.shift()! : seq[0]!)),
      ensureChromium: vi.fn().mockResolvedValue({ ok: true }),
      status: vi.fn().mockResolvedValue({ state: 'checking' }),
      onStatus: vi.fn((cb: (s: { state: string }) => void) => { statusCb = cb; return () => {} }),
      openLogin: vi.fn().mockResolvedValue({ ok: true })
    },
    settings: {
      get: vi.fn().mockResolvedValue({ language: 'de', libraryRoot: '/home/u/Demos' }),
      pickLibraryRoot: vi.fn().mockResolvedValue({ ok: true, path: '/new/lib' })
    },
    app: { openExternal: vi.fn().mockResolvedValue({ ok: true }) }
  }
  ;(window as unknown as { studio: unknown }).studio = api as unknown as StudioApi
  return api
}

beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

describe('Onboarding', () => {
  it('shows install step when claude missing', async () => {
    const api = mockStudio([env({ path: null, loggedIn: 'unknown' }), env()])
    render(<Onboarding onFinish={() => {}} />)
    const link = await screen.findByRole('button', { name: 'Installationsseite öffnen' })
    fireEvent.click(link)
    expect(api.app.openExternal).toHaveBeenCalledWith('https://code.claude.com/docs/en/setup')
    expect((screen.getByRole('button', { name: 'Weiter' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Erneut prüfen' }))
    await waitFor(() => expect(api.env.check).toHaveBeenCalledTimes(2))
    await waitFor(() => expect((screen.getByRole('button', { name: 'Weiter' }) as HTMLButtonElement).disabled).toBe(false))
  })

  it('shows login step when loggedIn false', async () => {
    mockStudio(env({ loggedIn: false }))
    render(<Onboarding onFinish={() => {}} />)
    expect(await screen.findByText(/Terminal öffnen, `claude` eingeben und mit deinem Claude-Abo oder API-Schlüssel anmelden\. Demo Studio sieht deine Zugangsdaten nie\./)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Weiter' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('does not block on unknown login, only hints', async () => {
    mockStudio(env({ loggedIn: 'unknown' }))
    render(<Onboarding onFinish={() => {}} />)
    await screen.findByTestId('login-unknown')
    expect((screen.getByRole('button', { name: 'Weiter' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('hints when only claude.cmd was found', async () => {
    mockStudio(env({ path: null, loggedIn: 'unknown', cmdOnly: true }))
    render(<Onboarding onFinish={() => {}} />)
    expect(await screen.findByTestId('cmd-only')).toBeTruthy()
  })

  it('installs chromium with progress and retry on failure', async () => {
    const api = mockStudio([env({ chromium: false }), env({ chromium: true })])
    api.env.ensureChromium.mockResolvedValueOnce({ ok: false, reason: 'offline' })
    render(<Onboarding onFinish={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Browser-Komponente laden' }))
    expect(await screen.findByText(/offline/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    await waitFor(() => expect(api.env.ensureChromium).toHaveBeenCalledTimes(2))
    await waitFor(() => expect((screen.getByRole('button', { name: 'Weiter' }) as HTMLButtonElement).disabled).toBe(false))
  })

  it('finishes when all ok', async () => {
    const api = mockStudio(env())
    const onFinish = vi.fn()
    render(<Onboarding onFinish={onFinish} />)
    expect(await screen.findByText('/home/u/Demos')).toBeTruthy()
    expect(api.env.ensureChromium).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }))
    expect(onFinish).toHaveBeenCalledTimes(1)
  })

  it('picks a library location and notes restart', async () => {
    const api = mockStudio(env())
    render(<Onboarding onFinish={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Ordner ändern' }))
    expect(await screen.findByText('/new/lib')).toBeTruthy()
    expect(api.settings.pickLibraryRoot).toHaveBeenCalled()
    expect(screen.getByText(/nach einem Neustart/)).toBeTruthy()
  })
})

describe('Onboarding login step', () => {
  it('says login is possible after step 1 when claude is missing (not the install text twice)', async () => {
    mockStudio(env({ path: null, loggedIn: 'unknown' }))
    render(<Onboarding onFinish={() => {}} />)
    const step2 = await screen.findByRole('region', { name: 'Anmeldung' })
    await waitFor(() => expect(step2.textContent).toMatch(/Anmeldung ist möglich, sobald Claude Code installiert ist/))
    expect(step2.textContent).not.toMatch(/nicht installiert/)
    expect(screen.queryByRole('button', { name: 'Bei Claude anmelden' })).toBeNull()
  })
  it('offers "Bei Claude anmelden" when logged out; opens Claude Code\'s own login and shows the hint', async () => {
    const api = mockStudio(env({ loggedIn: false }))
    render(<Onboarding onFinish={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Bei Claude anmelden' }))
    await waitFor(() => expect(api.env.openLogin).toHaveBeenCalledTimes(1))
    expect(api.env.openLogin).toHaveBeenCalledWith()
    expect(await screen.findByText('Im Terminal öffnet sich Claude Code. Melde dich dort an und komm dann zurück – der Status aktualisiert sich automatisch.')).toBeTruthy()
    expect(screen.queryByRole('textbox')).toBeNull()
  })
  it('offers "Neu anmelden" when logged in', async () => {
    const api = mockStudio(env({ loggedIn: true }))
    render(<Onboarding onFinish={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Neu anmelden' }))
    await waitFor(() => expect(api.env.openLogin).toHaveBeenCalledTimes(1))
  })
  it('shows why the terminal could not be opened', async () => {
    const api = mockStudio(env({ loggedIn: false }))
    api.env.openLogin.mockResolvedValueOnce({ ok: false, reason: 'no_terminal' })
    render(<Onboarding onFinish={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Bei Claude anmelden' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toMatch(/Terminal/)
  })
  it('updates when main pushes a new login status (user logged in in the terminal)', async () => {
    mockStudio(env({ loggedIn: false }))
    render(<Onboarding onFinish={() => {}} />)
    await screen.findByRole('button', { name: 'Bei Claude anmelden' })
    expect((screen.getByRole('button', { name: 'Weiter' }) as HTMLButtonElement).disabled).toBe(true)
    act(() => statusCb!({ state: 'logged_in' }))
    expect(await screen.findByRole('button', { name: 'Neu anmelden' })).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Weiter' }) as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('App integration', () => {
  const withApp = (status: EnvStatus) => {
    const api = mockStudio(status) as Record<string, unknown>
    Object.assign(api, {
      library: { list: vi.fn().mockResolvedValue([]) },
      jobs: { list: vi.fn().mockResolvedValue([]), onChanged: vi.fn(() => () => {}), onProgress: vi.fn(() => () => {}) }
    })
  }
  it('opens onboarding at start when something is missing, then goes to the library', async () => {
    withApp(env({ chromium: false }))
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Einrichtung.' })).toBeTruthy()
  })
  it('stays on the library when all ok, setup reachable from the top bar', async () => {
    withApp(env())
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: /Einrichtung/ }))
    expect(await screen.findByRole('heading', { name: 'Einrichtung.' })).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: 'Weiter' }))
    expect(await screen.findByRole('heading', { name: 'Deine Demos.' })).toBeTruthy()
  })
  it('shows the pushed Claude status in the top bar from the start; the pill opens the setup', async () => {
    withApp(env())
    render(<App />)
    await waitFor(() => expect(screen.getByTestId('claude-status').getAttribute('data-state')).toBe('checking'))
    act(() => statusCb!({ state: 'logged_out' }))
    expect(screen.getByTestId('claude-status').textContent).toContain('Claude: nicht angemeldet')
    fireEvent.click(screen.getByTestId('claude-status'))
    expect(await screen.findByRole('heading', { name: 'Einrichtung.' })).toBeTruthy()
  })
})
