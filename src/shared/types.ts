export type Audience = 'kunde' | 'intern' | 'schulung'

export type JobState =
  | 'waiting' | 'running' | 'done' | 'failed'
  | 'needs_login' | 'paused_limit' | 'interrupted' | 'cancelled'

export type Stage = 'video' | 'facts' | 'build' | 'test' | 'done'

/**
 * When each stage started and ended (ISO times), from the skill's status.json as main saw it.
 * `prevMs`: time from earlier visits when a stage is re-entered (e.g. build again after a failed test).
 */
export type StageTimes = Partial<Record<Stage, { start: string; end?: string; prevMs?: number }>>

export interface JobInput {
  source: { kind: 'url'; url: string } | { kind: 'file'; path: string }
  language: string
  audience: Audience
  note?: string
  reviseDemoId?: string
  reviseText?: string
}

export interface Job {
  id: string
  input: JobInput
  state: JobState
  stage?: Stage
  detail?: string
  createdAt: string
  startedAt?: string
  endedAt?: string
  error?: string
  sessionId?: string
  demoId?: string
  /** Per-stage start/end times; kept after the job ends. */
  stageTimes?: StageTimes
  /** Revise only: id of the job whose working directory the revise runs in (Claude Code keeps sessions per directory). */
  workdirOf?: string
  /** Cleared from the history: kept on file (a later revise needs its folder and session) but no longer shown. */
  archived?: boolean
}

/** Why the queue does not start the next job. `other` covers a pause without a known reason. */
export type PauseReason = 'login' | 'limit' | 'no_claude' | 'quit' | 'other'
export interface QueueState { paused: boolean; reason: PauseReason | null }

export interface DemoMeta {
  id: string
  title: string
  vendor: string
  language: string
  audience: Audience
  chapters: number
  steps: number
  sourceUrl?: string
  createdAt: string
  updatedAt: string
  skillVersion: string
  tests: { validator: boolean; walk: boolean; inconsistent: number }
  sessionId?: string
}

export interface EnvStatus {
  claude: { path: string | null; version?: string; loggedIn: boolean | 'unknown'; cmdOnly?: boolean }
  chromium: boolean
  python: boolean
  ffmpeg: boolean
}

/** Claude Code login as main last saw it; pushed to the renderer on every change. */
export type ClaudeLoginState = 'checking' | 'logged_in' | 'logged_out' | 'unknown' | 'missing'
export interface ClaudeStatus { state: ClaudeLoginState }

/**
 * App update as main last saw it. `available`: a newer release exists (`downloadable` false = no installer for
 * this platform, open `pageUrl` instead). `ready`: the installer was downloaded and opened (`file`).
 */
export interface UpdateStatus {
  state: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'error'
  current: string
  latest?: string
  pageUrl?: string
  downloadable?: boolean
  /** Download progress in percent. */
  progress?: number
  file?: string
  error?: 'check_failed' | 'download_failed' | 'verify_failed'
  detail?: string
}

export interface Settings { language: 'de' | 'en'; libraryRoot: string }

export interface HistoryEntry {
  at: string; kind: 'created' | 'revised'; text?: string; durationMs: number
  /** Time spent per stage (ms), when the job recorded stage times. */
  stageMs?: Partial<Record<Stage, number>>
}

export type Result<T = object> = ({ ok: true } & T) | { ok: false; reason: string }

export type Unsubscribe = () => void

export interface StudioApi {
  env: {
    /** `full`: real login probe (explicit re-check). Default: the quick status check. */
    check(full?: boolean): Promise<EnvStatus>
    ensureChromium(): Promise<Result>
    /** Current Claude Code login status as known by main. */
    status(): Promise<ClaudeStatus>
    /** Pushed whenever the login status changes (startup probe, focus re-check, pre-flight, build auth error). */
    onStatus(cb: (s: ClaudeStatus) => void): Unsubscribe
    /** Opens the OS terminal running Claude Code's own login. Takes no input; credentials never touch the app. */
    openLogin(): Promise<Result>
  }
  jobs: {
    list(): Promise<Job[]>
    add(input: JobInput): Promise<Result<{ job: Job }>>
    cancel(id: string): Promise<Result>
    retry(id: string): Promise<Result>
    /** Clears the history: every job that is neither waiting nor running disappears from the list. Demos stay in the library. */
    clearFinished(): Promise<Result<{ removed: number }>>
    onChanged(cb: (jobs: Job[]) => void): Unsubscribe
    onProgress(cb: (p: { id: string; stage: Stage; detail?: string }) => void): Unsubscribe
  }
  queue: {
    state(): Promise<QueueState>
    onState(cb: (s: QueueState) => void): Unsubscribe
  }
  library: {
    list(): Promise<DemoMeta[]>
    get(id: string): Promise<Result<{ meta: DemoMeta; reportMd: string; history: HistoryEntry[] }>>
    exportHtml(id: string): Promise<Result<{ path?: string }>>
    present(id: string): Promise<Result>
    revise(id: string, text: string): Promise<Result<{ job: Job }>>
    openFolder(id: string): Promise<Result>
  }
  settings: {
    get(): Promise<Settings>
    set(s: Partial<Settings>): Promise<Settings>
    /** Opens a folder picker and saves the choice as libraryRoot (applies after restart). `cancelled` when dismissed. */
    pickLibraryRoot(): Promise<Result<{ path: string }>>
  }
  files: { pathFor(file: File): string }
  metrics: { summary(): Promise<{ demos: number; medianMinutes: number }> }
  update: {
    status(): Promise<UpdateStatus>
    /** Asks GitHub for the latest release now. */
    check(): Promise<UpdateStatus>
    /** Downloads the installer of the found release and opens it. `busy` while a demo is being built. */
    install(): Promise<Result>
    onStatus(cb: (s: UpdateStatus) => void): Unsubscribe
  }
  app: {
    onError(cb: (e: { code: string; message: string }) => void): Unsubscribe
    /** Opens an http(s) URL in the default browser; anything else yields `bad_url`. */
    openExternal(url: string): Promise<Result>
  }
}
