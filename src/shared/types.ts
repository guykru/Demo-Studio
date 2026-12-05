export type Audience = 'kunde' | 'intern' | 'schulung'

export type JobState =
  | 'waiting' | 'running' | 'done' | 'failed'
  | 'needs_login' | 'paused_limit' | 'interrupted' | 'cancelled'

export type Stage = 'video' | 'facts' | 'build' | 'test' | 'done'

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
}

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
