// Fake `claude` for tests. Env: FAKE_FIXTURE, FAKE_STATUS (json), FAKE_WRITE_OUTPUT=1|result-only|none,
// FAKE_SLEEP_MS, FAKE_IGNORE_SIGINT=1, FAKE_CHILD_PID_FILE, FAKE_ARGS_FILE, FAKE_STATUS_DELAY_MS,
// FAKE_STATUS_SEQ (json array of statuses, each held FAKE_STATUS_DELAY_MS), FAKE_ARGS_LOG (one json line per call), FAKE_RESUME_NOT_FOUND=1 (fail like claude when --resume is given)
import { appendFileSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { spawn } from 'node:child_process'
const e = process.env
if (e.FAKE_ARGS_FILE) writeFileSync(e.FAKE_ARGS_FILE, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), env: e }))
if (e.FAKE_ARGS_LOG) appendFileSync(e.FAKE_ARGS_LOG, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }) + '\n')
if (e.FAKE_RESUME_NOT_FOUND && process.argv.includes('--resume')) {
  process.stderr.write(`No conversation found with session ID: ${process.argv[process.argv.indexOf('--resume') + 1]}\n`)
  process.exit(1)
}
if (e.FAKE_IGNORE_SIGINT) process.on('SIGINT', () => {})
if (e.FAKE_CHILD_PID_FILE) {
  const c = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' }) // no `sleep` on Windows
  writeFileSync(e.FAKE_CHILD_PID_FILE, String(c.pid))
}
if (e.FAKE_GRANDCHILD_PID_FILE) {
  const c = spawn(process.execPath, ['-e', "process.on('SIGINT',()=>{});setInterval(()=>{},1000)"], { stdio: 'ignore' })
  writeFileSync(e.FAKE_GRANDCHILD_PID_FILE, String(c.pid))
}
const sleep = ms => new Promise(r => setTimeout(r, ms))
const lines = e.FAKE_FIXTURE ? readFileSync(e.FAKE_FIXTURE, 'utf8').split('\n').filter(Boolean) : []
if (lines[0]) process.stdout.write(lines[0] + '\n')
if (e.FAKE_STATUS) writeFileSync('status.json', e.FAKE_STATUS)
if (e.FAKE_STATUS_DELAY_MS) await sleep(Number(e.FAKE_STATUS_DELAY_MS))
if (e.FAKE_STATUS_SEQ) {
  for (const st of JSON.parse(e.FAKE_STATUS_SEQ)) { writeFileSync('status.json', JSON.stringify(st)); await sleep(Number(e.FAKE_STATUS_DELAY_MS) || 300) }
}
if (e.FAKE_WRITE_OUTPUT && e.FAKE_WRITE_OUTPUT !== 'none') {
  mkdirSync('output', { recursive: true })
  writeFileSync('output/demo.html', '<html>demo</html>')
  writeFileSync('output/report.md', '# Bericht')
  writeFileSync('output/result.json', JSON.stringify({ title: 'T', vendor: 'V', chapters: 2, steps: 5,
    tests: { validator: true, walk: true, inconsistent: e.FAKE_WRITE_OUTPUT === 'bad' ? 1 : 0 } }))
}
for (const l of lines.slice(1)) process.stdout.write(l + '\n')
if (e.FAKE_SLEEP_MS) await sleep(Number(e.FAKE_SLEEP_MS))
process.exit(Number(e.FAKE_EXIT ?? 0))
