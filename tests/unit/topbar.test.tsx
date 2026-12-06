// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TopBar } from '../../src/renderer/components/TopBar'
import { LangContext } from '../../src/renderer/i18n'
import type { ClaudeLoginState, UpdateStatus } from '../../src/shared/types'

afterEach(cleanup)

function bar(state: ClaudeLoginState | undefined, lang: 'de' | 'en' = 'de') {
  const onSetup = vi.fn()
  render(
    <LangContext.Provider value={lang}>
      <TopBar tab="library" queueCount={0} lang={lang} onTab={() => {}} onNewDemo={() => {}} onLang={() => {}} onSetup={onSetup}
        claude={state ? { state } : undefined} />
    </LangContext.Provider>
  )
  return { onSetup }
}

describe('TopBar Claude status pill', () => {
  it.each([
    ['logged_in', 'Claude: angemeldet'],
    ['logged_out', 'Claude: nicht angemeldet'],
    ['checking', 'Claude: wird geprüft…'],
    ['unknown', 'Claude: Status unbekannt'],
    ['missing', 'Claude Code fehlt'],
  ] as const)('%s shows "%s"', (state, text) => {
    bar(state)
    const pill = screen.getByTestId('claude-status')
    expect(pill.textContent).toContain(text)
    expect(pill.getAttribute('data-state')).toBe(state)
  })
  it('shows checking before the first status arrives', () => {
    bar(undefined)
    expect(screen.getByTestId('claude-status').getAttribute('data-state')).toBe('checking')
  })
  it('is English in the English UI', () => {
    bar('logged_out', 'en')
    expect(screen.getByTestId('claude-status').textContent).toContain('Claude: not signed in')
  })
  it('opens the setup on click', () => {
    const { onSetup } = bar('logged_out')
    fireEvent.click(screen.getByTestId('claude-status'))
    expect(onSetup).toHaveBeenCalledTimes(1)
  })
})

describe('TopBar update button', () => {
  const withUpdate = (update?: UpdateStatus) => {
    const onUpdate = vi.fn()
    render(
      <LangContext.Provider value="de">
        <TopBar tab="library" queueCount={0} lang="de" onTab={() => {}} onNewDemo={() => {}} onLang={() => {}} onSetup={() => {}}
          update={update} onUpdate={onUpdate} />
      </LangContext.Provider>
    )
    return onUpdate
  }
  it('is hidden without a newer version and after a failed check', () => {
    withUpdate({ state: 'none', current: '0.1.0' })
    expect(screen.queryByTestId('update-button')).toBeNull()
    cleanup()
    withUpdate({ state: 'error', error: 'check_failed', current: '0.1.0' })
    expect(screen.queryByTestId('update-button')).toBeNull()
  })
  it('offers the new version and starts the update on click', () => {
    const onUpdate = withUpdate({ state: 'available', current: '0.1.0', latest: '0.2.0', downloadable: true })
    const b = screen.getByTestId('update-button')
    expect(b.textContent).toBe('Update auf 0.2.0')
    fireEvent.click(b)
    expect(onUpdate).toHaveBeenCalledTimes(1)
  })
  it('shows the download progress and cannot be clicked meanwhile', () => {
    withUpdate({ state: 'downloading', current: '0.1.0', latest: '0.2.0', progress: 42 })
    const b = screen.getByTestId('update-button') as HTMLButtonElement
    expect(b.textContent).toBe('Update lädt … 42 %')
    expect(b.disabled).toBe(true)
  })
})
