import { useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { DemoMeta, Job, Stage } from '../shared/types'
import { BuildToast } from './components/BuildToast'
import { TopBar } from './components/TopBar'
import { detectLanguage, LangContext, translate, type Lang } from './i18n'
import { Library } from './views/Library'
import { Queue } from './views/Queue'

export type View = { kind: 'library' } | { kind: 'queue' } | { kind: 'detail'; id: string }

const useLang = (): Lang => useContext(LangContext)

const FINISHED = new Set(['done', 'failed', 'cancelled'])

// Placeholder: Task 10 replaces Detail.
function Detail({ id, onBack }: { id: string; onBack: () => void }) {
  const lang = useLang()
  const [meta, setMeta] = useState<DemoMeta | null>(null)
  useEffect(() => { void window.studio.library.get(id).then((r) => { if (r.ok) setMeta(r.meta) }) }, [id])
  return (
    <div className="placeholder">
      <button className="linkbtn" onClick={onBack}>{translate(lang, 'nav.back')}</button>
      <h1>{meta?.title ?? ''}</h1>
      <p>{translate(lang, 'detail.placeholder')}</p>
    </div>
  )
}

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
        />
        {view.kind === 'library' ? <Library onOpen={(id) => go({ kind: 'detail', id })} onNewDemo={newDemo} />
          : view.kind === 'queue' ? <Queue jobs={jobs} uiLang={lang} focusSignal={focusSignal} />
          : <Detail id={view.id} onBack={() => go({ kind: 'library' })} />}
        {running && stage && <BuildToast stage={stage} detail={progress?.id === running.id ? progress.detail : running.detail} />}
      </div>
    </LangContext.Provider>
  )
}
