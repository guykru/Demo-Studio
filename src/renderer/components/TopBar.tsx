import type { ClaudeStatus } from '../../shared/types'
import type { Key, Lang } from '../i18n'
import { useT } from '../i18n'
import { PillButton } from './PillButton'
import { Segmented } from './Segmented'

export type Tab = 'library' | 'queue'

export function TopBar(props: {
  tab: Tab | null
  queueCount: number
  lang: Lang
  onTab: (t: Tab) => void
  onNewDemo: () => void
  onLang: (l: Lang) => void
  onSetup: () => void
  /** Claude Code login status pushed by main; undefined until the first status arrives. */
  claude?: ClaudeStatus
}) {
  const t = useT()
  const claudeState = props.claude?.state ?? 'checking'
  return (
    <header className="topbar">
      <div className="brand">
        <div className="logo">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" aria-hidden="true">
            <polygon points="6 4 20 12 6 20 6 4" />
          </svg>
        </div>
        <span>{t('app.name')}</span>
      </div>
      <Segmented<Tab>
        value={props.tab as Tab}
        onChange={props.onTab}
        options={[
          { value: 'library', label: t('nav.library') },
          { value: 'queue', label: `${t('nav.queue')} · ${props.queueCount}` }
        ]}
      />
      <div className="topbar-right">
        <Segmented<Lang>
          small
          label={t('lang.switch')}
          value={props.lang}
          onChange={props.onLang}
          options={[{ value: 'de', label: 'DE' }, { value: 'en', label: 'EN' }]}
        />
        <button type="button" className="claude-status" data-testid="claude-status" data-state={claudeState}
          title={t('claude.status.hint')} onClick={props.onSetup}>
          <span className="dot" aria-hidden="true" />{t(`claude.status.${claudeState}` as Key)}
        </button>
        <button type="button" className="iconbtn" onClick={props.onSetup}><span aria-hidden="true">⚙ </span>{t('nav.setup')}</button>
        <PillButton onClick={props.onNewDemo}>{t('nav.newDemo')}</PillButton>
      </div>
    </header>
  )
}
