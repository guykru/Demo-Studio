import { spawn } from 'node:child_process'

export interface ExecOpts {
  env?: NodeJS.ProcessEnv
  cwd?: string
  timeoutMs?: number
  onLine?: (line: string) => void
}
export interface ExecResult { code: number | null; stdout?: string; timedOut?: boolean }
export type Exec = (cmd: string, args: string[], opts: ExecOpts) => Promise<ExecResult>

/** Default exec: shell:false, collects stdout, reports stdout/stderr lines. */
export const defaultExec: Exec = (cmd, args, opts) => new Promise(resolve => {
  let stdout = '', timedOut = false, done = false
  const finish = (r: ExecResult) => { if (!done) { done = true; clearTimeout(timer); resolve(r) } }
  let child
  try {
    child = spawn(cmd, args, { shell: false, env: opts.env, cwd: opts.cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
  } catch { return resolve({ code: null }) }
  const timer = opts.timeoutMs ? setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, opts.timeoutMs) : undefined
  const feed = (isOut: boolean) => {
    let buf = ''
    return (d: Buffer) => {
      const s = d.toString('utf8')
      if (isOut) stdout += s
      if (!opts.onLine) return
      buf += s
      const parts = buf.split(/\r\n|\r|\n/); buf = parts.pop() ?? ''
      for (const l of parts) if (l.trim()) opts.onLine(l)
    }
  }
  child.stdout.on('data', feed(true)); child.stderr.on('data', feed(false))
  child.on('error', () => finish({ code: null, stdout, timedOut }))
  child.on('close', code => finish({ code, stdout, timedOut }))
})
