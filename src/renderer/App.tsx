import { useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ClaudeStatus, EnvStatus, Job, Stage, UpdateStatus } from '../shared/types'
import { BuildToast } from './components/BuildToast'
import { TopBar } from './components/TopBar'
import { detectLanguage, LangContext, translate, type Lang } from './i18n'
import { Detail } from './views/Detail'
import { Library } from './views/Library'
import { envBlocks, Onboarding } from './views/Onboarding'
import { Queue } from './views/Queue'

export type View = { kind: 'onboarding' } | { kind: 'library' } | { kind: 'queue' } | { kind: 'detail'; id: string }

const useLang = (): Lang => useContext(LangContext)

const FINISHED = new Set(['done', 'failed', 'cancelled'])

export function App() {
  // A file dropped outside the drop zone must never navigate the window to it.
  useEffect(() => {
    const stop = (e: Event) => e.preventDefault()
    document.addEventListener('dragover', stop)
    document.addEventListener('drop', stop)
    return () => { document.removeEventListener('dragover', stop); document.removeEventListener('drop', stop) }
  }, [])
  const [lang, setLang] = useState<Lang>(() => detectLanguage(navigator.language))
  const [view, setView] = useState<View>({ kind: 'library' })
  const [focusSignal, setFocusSignal] = useState(0)
  const [jobs, setJobs] = useState<Job[]>([])
  const [progress, setProgress] = useState<{ id: string; stage: Stage; detail?: string } | null>(null)

  const [envAtStart, setEnvAtStart] = useState<EnvStatus | undefined>()
  const [claude, setClaude] = useState<ClaudeStatus | undefined>()

  // Login status from main, visible from the start (top bar); main pushes every change.
  useEffect(() => {
    let pushed = false // a pushed status is newer than the initial reply
    const off = window.studio.env.onStatus?.((s) => { pushed = true; setClaude(s) })
    void window.studio.env.status?.().then((s) => { if (!pushed) setClaude(s) }).catch(() => {})
    return () => { off?.() }
  }, [])

  // App update: main checks a little after start and pushes what it finds.
  const [update, setUpdate] = useState<UpdateStatus | undefined>()
  const [updateNote, setUpdateNote] = useState<string | null>(null)
  useEffect(() => {
    let pushed = false
    const off = window.studio.update?.onStatus((s) => { pushed = true; setUpdate(s) })
    void window.studio.update?.status().then((s) => { if (!pushed) setUpdate(s) }).catch(() => {})
    return () => { off?.() }
  }, [])
  const runUpdate = useCallback(async () => {
    setUpdateNote(null)
    const u = window.studio.update
    if (!u) return
    // No installer for this computer in the release: show the release page instead.
    if (update?.downloadable === false && update.pageUrl) { void window.studio.app.openExternal(update.pageUrl); return }
    const r = await u.install().catch(() => ({ ok: false as const, reason: 'download_failed' }))
    if (!r.ok && r.reason === 'busy') setUpdateNote('update.busy')
  }, [update])

  // Startup check runs in the background (the login probe can take a while); the library shows meanwhile.
  useEffect(() => {
    let alive = true
    void window.studio.env.check().then((e) => {
      if (!alive || !envBlocks(e)) return
      setEnvAtStart(e)
      setView((v) => (v.kind === 'library' ? { kind: 'onboarding' } : v))
    }).catch(() => {})
    return () => { alive = false }
  }, [])

  useEffect(() => {
    void window.studio.settings.get().then((s) => setLang(s.language))
    void window.studio.jobs.list().then(setJobs)
    const offJobs = window.studio.jobs.onChanged(setJobs)
    const offProg = window.studio.jobs.onProgress(setProgress)
    return () => { offJobs(); offProg() }
  }, [])

  const changeLang = useCallback((l: Lang) => {
    setLang(l)
    void window.studio.settings.set({ language: l })
  }, [])

  const unfinished = useMemo(() => jobs.filter((j) => !FINISHED.has(j.state)).length, [jobs])
  const running = jobs.find((j) => j.state === 'running')
  const stage: Stage | undefined = running ? (progress?.id === running.id ? progress.stage : running.stage) : undefined
  const go = (v: View) => setView(v)
  const newDemo = () => { setView({ kind: 'queue' }); setFocusSignal((n) => n + 1) }

  return (
    <LangContext.Provider value={lang}>
      <div className="app">
        <TopBar
          tab={view.kind === 'queue' ? 'queue' : view.kind === 'library' ? 'library' : null}
          queueCount={unfinished}
          lang={lang}
          onTab={(t) => go({ kind: t })}
          onNewDemo={newDemo}
          onLang={changeLang}
          onSetup={() => { setEnvAtStart(undefined); go({ kind: 'onboarding' }) }}
          claude={claude}
          update={update}
          onUpdate={() => { void runUpdate() }}
        />
        {updateNote && <p className="update-note" role="status">{translate(lang, updateNote as Parameters<typeof translate>[1])}</p>}
        {update?.state === 'ready' && <p className="update-note" role="status">{translate(lang, 'update.readyHint')}</p>}
        {view.kind === 'onboarding' ? <Onboarding initial={envAtStart} onFinish={() => { setEnvAtStart(undefined); go({ kind: 'library' }) }} />
          : view.kind === 'library' ? <Library onOpen={(id) => go({ kind: 'detail', id })} onNewDemo={newDemo} />
          : view.kind === 'queue' ? <Queue jobs={jobs} uiLang={lang} focusSignal={focusSignal} />
          : <Detail id={view.id} onBack={() => go({ kind: 'library' })} onRevised={() => go({ kind: 'queue' })} />}
        {running && stage && <BuildToast stage={stage} detail={progress?.id === running.id ? progress.detail : running.detail} />}
      </div>
    </LangContext.Provider>
  )
}
