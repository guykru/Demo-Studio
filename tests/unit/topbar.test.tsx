// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TopBar } from '../../src/renderer/components/TopBar'
import { LangContext } from '../../src/renderer/i18n'
import type { ClaudeLoginState } from '../../src/shared/types'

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
