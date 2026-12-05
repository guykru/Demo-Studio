# Demo Studio Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A desktop app for macOS and Windows that turns a product video link or file into a tested click-through demo by driving the user's own Claude Code with the demo-from-video skill, and keeps the results in a library to present, export and revise.

**Architecture:** Electron app. The main process owns a file-based library, a one-at-a-time job queue and a runner that spawns the user's installed, unmodified `claude` CLI in print mode with stream-json output, inside a per-job working folder that carries the skill under `.claude/skills/`. The skill gets a "desktop mode" that reads videos through a visible Playwright Chromium window and writes a `status.json` the app reads for progress. The renderer (React) shows Bibliothek, Warteschlange and Demo-Detail over a typed preload bridge.

**Tech Stack:** Electron 3x + electron-vite, TypeScript (strict), React 19, Vitest, Playwright (`_electron` for e2e and Chromium for video reading), electron-builder (dmg, nsis), ffmpeg-static, python-build-standalone 3.12 with Pillow, GitHub Actions (macOS + Windows runners).

**Spec:** Claude Doc "Demo Studio – Design", https://claude.ai/artifact/9fD5afHAaUxRWvUSx8jkHT (approved 05.12.2026). Mockups: https://claude.ai/artifact/KcyKJk9tNSNHRjLUc9DB21 (artboard "Gewählt – Mischung").

## Global Constraints

- The app never shows a Claude.ai login, never reads, stores or passes Claude credentials or tokens. Login happens only inside Claude Code (`claude` run by the user in a terminal).
- Spawn the installed `claude` binary unmodified. Never use `--bare` (bare mode ignores the subscription login). Never bundle Claude Code.
- No "Claude" or "Anthropic" in the app name, icon or logo. Plain-text "verwendet Claude Code" is allowed on the onboarding screen.
- App name: "Demo Studio" (working title), neutral look. Visual language per mockup: background `#F5F5F7`, text `#1D1D1F`, secondary `#6E6E73`, accent `#0071E3`, cards white radius 22 px with soft shadow, pill buttons (radius 980 px), system font stack `-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif`.
- UI languages: German (default) and English. Demos keep any language.
- One build at a time; further jobs wait.
- Skill comes from the private repo `guykru/demo-from-video`, packed in at app build time. The app never contacts GitHub at runtime. Skill updates ship with new app versions.
- Skill rules are not configurable: fictitious data, official vendor sources only, no third-party logos, visible disclaimer.
- A demo counts as "fertig" only if the skill reports validator success, walk-through test ok and 0 inconsistent steps.
- Read videos without signing in to the video site; no downloading of YouTube videos.
- First release unsigned (macOS dmg, Windows nsis) for Guy's team.
- Success metric data: count of demos built per local user and duration link → fertig, stored locally.

## Review Focus

1. **Claude Code not logged in, or login expires mid-run** → the job ends as `needs_login`, the queue pauses, the UI says "In Claude Code anmelden: Terminal öffnen, `claude` eingeben, `/login`", and "Erneut versuchen" restarts the job. (Task 5 test `maps authentication_failed to needs_login`.)
2. **Usage limit reached during a run** (`rate_limit`) → job `paused_limit`, queue pauses, message with retry; no half demo appears in the library. (Task 5 test `maps rate_limit to paused_limit`.)
3. **App quit or crash during a run** → no orphaned `claude` process after quit; on next start the job shows `abgebrochen` with "Erneut versuchen". (Task 3 test `marks running job interrupted on load`, Task 5 test `kill terminates process tree`.)
4. **User folder with spaces and umlauts on Windows** (`C:\Users\Jürg Müller\…`) → spawn, skill paths and export work. (Task 5 test `builds args for path with spaces and umlauts`.)
5. **Bad input**: non-video URL, private or removed video, a file that is not a video → rejected before queueing where possible (Task 2 `validateSource`), otherwise the job fails with the skill's reason shown in German, not a stack trace.

---

## File Structure

```
demo-studio/                       new private repo guykru/demo-studio
  package.json  electron.vite.config.ts  electron-builder.yml  tsconfig*.json
  scripts/pack-skill.mjs           copies a checkout of guykru/demo-from-video into resources/skill
  resources/skill/                 (generated, git-ignored)
  src/shared/types.ts              Job, Demo, Progress, Settings, IPC contract
  src/shared/i18n/{de,en}.json
  src/main/index.ts                app lifecycle, windows
  src/main/paths.ts                library, jobs, runtime folders
  src/main/library/store.ts        LibraryStore
  src/main/queue/queue.ts          JobQueue
  src/main/queue/source.ts         validateSource
  src/main/env/check.ts            checkEnvironment
  src/main/env/runtime.ts          bundled python/ffmpeg/chromium locations, first-run install
  src/main/runner/args.ts          buildClaudeArgs
  src/main/runner/stream.ts        parseStreamLine, mapResult
  src/main/runner/runner.ts        ClaudeRunner
  src/main/runner/workdir.ts       prepareWorkdir
  src/main/metrics.ts              Metrics
  src/main/ipc.ts                  registers handlers
  src/preload/index.ts             window.studio bridge
  src/renderer/…                   React app (App, views, components, styles)
  tests/unit/…  tests/e2e/…  tests/fixtures/stream/*.jsonl
skill repo guykru/demo-from-video (changes in Task 4):
  scripts/desktop/read_video.mjs   scripts/desktop/status.mjs   references/DESKTOP.md   SKILL.md (new section)
```

---

### Task 1: Repo scaffold and skill packing

**Files:**
- Create: repo `guykru/demo-studio` (private), `package.json`, `electron.vite.config.ts`, `tsconfig.json`, `electron-builder.yml`, `scripts/pack-skill.mjs`, `src/main/index.ts`, `src/renderer/main.tsx`, `.github/workflows/ci.yml`
- Test: `tests/unit/pack-skill.test.ts`

**Interfaces:**
- Produces: `npm run dev`, `npm test` (Vitest), `npm run e2e` (Playwright `_electron`), `npm run dist:mac`, `npm run dist:win`; `packSkill(srcDir: string, outDir: string): Promise<{version: string}>` reading `version` from the skill's `SKILL.md` front matter or git short SHA.

- [ ] **Step 1:** Create the private repo with `gh api user/repos -f name=demo-studio -F private=true`, scaffold electron-vite React-TS, add Vitest and Playwright.
- [ ] **Step 2: Failing test** `packSkill copies SKILL.md, references, scripts, assets and writes skill-version.txt; excludes .git and working/`.
- [ ] **Step 3:** Implement `scripts/pack-skill.mjs` (`SKILL_SRC` env var, default `../demo-from-video`), wired as `prebuild`.
- [ ] **Step 4:** `npm test` → PASS; `npm run dev` opens an empty window.
- [ ] **Step 5:** CI workflow: on push run `npm ci && npm test` on `macos-latest` and `windows-latest`; checkout of the skill repo via a deploy key secret `SKILL_DEPLOY_KEY`.
- [ ] **Step 6:** Commit `chore: scaffold Demo Studio`.

### Task 2: Shared types, source validation

**Files:**
- Create: `src/shared/types.ts`, `src/main/queue/source.ts`
- Test: `tests/unit/source.test.ts`

**Interfaces:**
- Produces:
  - `type Audience = 'kunde' | 'intern' | 'schulung'`
  - `type JobState = 'waiting' | 'running' | 'done' | 'failed' | 'needs_login' | 'paused_limit' | 'interrupted' | 'cancelled'`
  - `type Stage = 'video' | 'facts' | 'build' | 'test' | 'done'`
  - `interface JobInput { source: {kind:'url', url:string} | {kind:'file', path:string}; language: string; audience: Audience; note?: string; reviseDemoId?: string; reviseText?: string }`
  - `interface Job { id: string; input: JobInput; state: JobState; stage?: Stage; detail?: string; createdAt: string; startedAt?: string; endedAt?: string; error?: string; sessionId?: string; demoId?: string }`
  - `interface DemoMeta { id: string; title: string; vendor: string; language: string; audience: Audience; chapters: number; steps: number; sourceUrl?: string; createdAt: string; updatedAt: string; skillVersion: string; tests: {validator: boolean; walk: boolean; inconsistent: number}; sessionId?: string }`
  - `validateSource(input: string): {ok: true, source: JobInput['source']} | {ok: false, reason: 'not_url' | 'not_video_file' | 'unsupported_host'}`

- [ ] **Step 1: Failing tests:** youtube.com/watch, youtu.be, vimeo.com/123 and any other https URL → ok; `ftp://x`, `hello` → `not_url`; `.mp4 .mov .m4v .webm .mkv` file → ok; `.pdf` → `not_video_file`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS. **Step 5:** Commit.

### Task 3: Library store and job queue

**Files:**
- Create: `src/main/paths.ts`, `src/main/library/store.ts`, `src/main/queue/queue.ts`
- Test: `tests/unit/store.test.ts`, `tests/unit/queue.test.ts`

**Interfaces:**
- Consumes: Task 2 types.
- Produces:
  - Folder layout under `libraryRoot` (default `<Documents>/Demo Studio`, setting `libraryRoot`): `<demoId>/demo.html`, `report.md`, `meta.json`, `history.json` (`{at, kind:'created'|'revised', text?, durationMs}[]`).
  - `class LibraryStore { constructor(root: string); list(): Promise<DemoMeta[]>; get(id): Promise<{meta, reportMd, history}>; importFromWorkdir(workdir: string, job: Job): Promise<DemoMeta>; exportHtml(id, targetPath): Promise<void> }`
  - `class JobQueue extends EventEmitter { constructor(file: string); load(): Promise<void>; add(input: JobInput): Job; cancel(id): void; retry(id): void; next(): Job | undefined; update(id, patch: Partial<Job>): void; list(): Job[]; paused: boolean }` emitting `'changed'`. Persists to `jobs.json` after each change.

- [ ] **Step 1: Failing tests:** `list sorts newest first`; `importFromWorkdir copies output/*.html as demo.html and report.md, writes meta.json`; `importFromWorkdir rejects when tests not all ok`; `queue persists and reloads`; `marks running job interrupted on load`; `next returns oldest waiting job only when none running and not paused`; `cancel of waiting job sets cancelled`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement; ids via `crypto.randomUUID()`; writes atomic (write tmp + rename). **Step 4:** PASS. **Step 5:** Commit.

### Task 4: Skill desktop mode (in guykru/demo-from-video)

**Files:**
- Create: `scripts/desktop/read_video.mjs`, `scripts/desktop/status.mjs`, `references/DESKTOP.md`
- Modify: `SKILL.md` (new section "Desktop mode (Demo Studio)" pointing to `references/DESKTOP.md`)
- Test: `scripts/desktop/status.test.mjs` (node:test)

**Interfaces:**
- Produces:
  - Env contract set by the app: `DEMO_STUDIO=1`, `DS_WORKDIR`, `DS_PYTHON`, `DS_FFMPEG`, `DS_CHROMIUM`, `DS_NODE` (Electron binary with `ELECTRON_RUN_AS_NODE=1`).
  - `node scripts/desktop/status.mjs <stage> "<detail>"` writes `$DS_WORKDIR/status.json` `{stage, detail, at}`; stages `video|facts|build|test|done`.
  - `node scripts/desktop/read_video.mjs <url> --out working/video` opens a **visible** Chromium (`headless:false`), declines cookies with the least-permissive option, injects `browser_transcript.js` / `browser_generic.js`, writes `transcript.json`, `meta.json`, and on `--frames 12,95,…` PNG frames. When ads or a consent wall block for > 60 s it writes `status.json` detail `"Bitte im Videofenster Werbung überspringen"` and keeps waiting up to 10 min, then exits 3.
  - At the end the skill writes `output/report.md` (the final message bullets) and `output/result.json` `{title, vendor, chapters, steps, tests:{validator, walk, inconsistent}}`.
- `DESKTOP.md` says: in desktop mode use these scripts instead of the built-in browser tools, never sign in, write status at each workflow step, deliver to `output/` only (no artifact publish).

- [ ] **Step 1: Failing test** `status writes json with stage and detail and rejects unknown stage`.
- [ ] **Step 2:** FAIL → implement → PASS.
- [ ] **Step 3:** Manual run in a desktop shell on one YouTube video (e.g. the GitHub beginner video used on 19.11.2026): transcript has > 50 lines, 3 frames saved.
- [ ] **Step 4:** Commit to the skill repo on a branch `desktop-mode`, open a PR.

### Task 5: Claude runner

**Files:**
- Create: `src/main/runner/args.ts`, `stream.ts`, `workdir.ts`, `runner.ts`
- Test: `tests/unit/runner-args.test.ts`, `tests/unit/stream.test.ts`, `tests/unit/runner.test.ts`, fixtures `tests/fixtures/stream/{ok,auth-fail,rate-limit,error}.jsonl`

**Interfaces:**
- Consumes: Task 3 `JobQueue`, `LibraryStore`; Task 4 env contract.
- Produces:
  - `prepareWorkdir(job: Job, skillDir: string, jobsRoot: string): Promise<string>` → `<jobsRoot>/<job.id>/` with `.claude/skills/demo-from-video` (copy), `.claude/settings.json` (`permissions.denyInsteadOfPrompting: true`), input video file copied if `kind:'file'`; for revisions also `output/` copied from the library demo.
  - `buildClaudeArgs(job: Job): string[]` → `['-p', prompt, '--output-format','stream-json','--verbose','--permission-mode','acceptEdits','--permission-prompts','none','--allowedTools', ALLOWED]` plus `--resume <sessionId>` for revisions when known. `ALLOWED = 'Read,Edit,Write,Glob,Grep,WebFetch,WebSearch,Bash(node *),Bash(python *),Bash(python3 *),Bash(ffmpeg *),Bash(ls *),Bash(mkdir *),Bash(cp *)'`. Prompt starts with `/demo-from-video` then the link or `video file: <name>`, `Sprache: <language>`, `Zielgruppe: <audience>`, `Notiz: <note>`, and for revisions `Überarbeite die Demo in output/: <reviseText>`.
  - `parseStreamLine(line: string): {type:'init', sessionId} | {type:'retry', error: string} | {type:'result', ok: boolean, text: string, costUsd?: number} | null`
  - `mapResult(events): 'done' | 'failed' | 'needs_login' | 'paused_limit'` — `authentication_failed`/`oauth_org_not_allowed` → `needs_login`; `rate_limit` after `max_retries` or a result text matching the usage-limit message → `paused_limit`.
  - `class ClaudeRunner extends EventEmitter { start(job): void; cancel(): void }` emitting `'progress' (jobId, stage, detail)`, `'finished' (jobId, state, error?)`. Spawns `claude` (resolved by Task 6) with `cwd` = workdir, env from Task 4, `shell:false`; polls `status.json` every 2 s; on finish reads `output/result.json` and calls `LibraryStore.importFromWorkdir`. `cancel()` sends SIGINT, then tree-kill after 10 s.

- [ ] **Step 1: Failing tests:** `builds args for path with spaces and umlauts` (args are an array, no shell quoting); `adds --resume for revision with sessionId`; `parses init, retry and result lines from fixtures`; `maps authentication_failed to needs_login`; `maps rate_limit to paused_limit`; `runner emits progress from status.json` (fake `claude` = node script replaying a fixture and writing status.json); `kill terminates process tree`; `result without output/result.json → failed with reason "Keine Demo erzeugt"`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement (tree-kill via `taskkill /T /F` on Windows, `process.kill(-pid)` with `detached:true` on macOS). **Step 4:** PASS. **Step 5:** Commit.

### Task 6: Environment check and bundled runtime

**Files:**
- Create: `src/main/env/check.ts`, `src/main/env/runtime.ts`
- Modify: `electron-builder.yml` (extraResources: `resources/skill`, `resources/python-<platform>`, ffmpeg-static binary)
- Test: `tests/unit/env.test.ts`

**Interfaces:**
- Produces:
  - `findClaude(): Promise<string | null>` — PATH lookup plus `~/.local/bin/claude`, `~/.claude/local/claude`, `%USERPROFILE%\.local\bin\claude.exe`.
  - `checkEnvironment(): Promise<{claude: {path: string|null, version?: string, loggedIn: boolean|'unknown'}, chromium: boolean, python: boolean, ffmpeg: boolean}>` — `loggedIn` from a probe `claude -p "Antworte nur mit OK" --output-format json --max-turns 1`: `is_error` with an auth error → false.
  - `ensureChromium(onProgress): Promise<string>` — installs Playwright Chromium into `<userData>/browsers` on first start (`PLAYWRIGHT_BROWSERS_PATH`).

- [ ] **Step 1: Failing tests** with a fake `claude` on a temp PATH: `reports missing claude`; `reports version`; `loggedIn false on auth error json`; `loggedIn true on ok json`.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit.

### Task 7: IPC bridge and main wiring

**Files:**
- Create: `src/main/ipc.ts`, `src/preload/index.ts`, `src/main/metrics.ts`
- Modify: `src/main/index.ts`
- Test: `tests/unit/metrics.test.ts`, `tests/e2e/smoke.spec.ts`

**Interfaces:**
- Produces `window.studio`:
  `env.check()`, `env.ensureChromium()`, `jobs.list()`, `jobs.add(input)`, `jobs.cancel(id)`, `jobs.retry(id)`, `jobs.onChanged(cb)`, `jobs.onProgress(cb)`, `library.list()`, `library.get(id)`, `library.exportHtml(id)` (opens save dialog, default name `<title>.html`), `library.present(id)` (new fullscreen BrowserWindow loading `demo.html`, `contextIsolation`, no node), `library.revise(id, text)`, `library.openFolder(id)`, `settings.get()/set()`, `metrics.summary()`.
  - `Metrics.record(job)`, `Metrics.summary(): {demos: number, medianMinutes: number}` stored in `<userData>/metrics.json`.
- Main loop: queue `'changed'` → if not paused and runner idle → `runner.start(queue.next())`. On `before-quit` → `runner.cancel()` and wait up to 10 s.

- [ ] **Step 1: Failing tests:** `metrics median of durations`; e2e `app starts and shows Bibliothek heading`.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit.

### Task 8: Design tokens, shell and Bibliothek view

**Files:**
- Create: `src/renderer/styles/tokens.css`, `src/renderer/App.tsx`, `src/renderer/components/{TopBar,Segmented,PillButton,DemoCard,BuildToast}.tsx`, `src/renderer/views/Library.tsx`, `src/renderer/i18n.ts`, `src/shared/i18n/{de,en}.json`
- Test: `tests/unit/library-view.test.tsx` (Testing Library), `tests/e2e/library.spec.ts`

**Interfaces:**
- Consumes: Task 7 bridge.
- Layout as mockup artboard "Gewählt – Mischung": top bar (logo mark, "Demo Studio", segmented Bibliothek | Warteschlange · n, pill "Neue Demo"), hero "Deine Demos." / "Aus Produktvideos gebaut, an offiziellen Quellen geprüft.", search, card grid (`minmax(260px,1fr)`), BuildToast bottom right while a job runs. Empty library shows "Noch keine Demos. Füge einen Videolink ein." with a "Neue Demo" pill.
- `t(key)` from `i18n.ts`; language from settings, default from OS locale (`de*` → de, else en).

- [ ] **Step 1: Failing tests:** `filters cards by search text in title and vendor`; `shows empty state`; `switches to English`; e2e `card click opens detail`.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit.

### Task 9: Warteschlange view

**Files:**
- Create: `src/renderer/views/Queue.tsx`, `src/renderer/components/{SourceInput,JobCard,StageBar}.tsx`
- Test: `tests/unit/queue-view.test.tsx`

**Interfaces:**
- Hero "Aus Video wird Demo." / "Link einfügen oder Datei hierher ziehen. Der Bau startet sofort."; URL field + drop zone (calls `validateSource` via bridge), Sprache (Deutsch, English, Français, Italiano), Zielgruppe (Kunde, Intern, Schulung), Notiz, pill "Demo bauen". JobCard: title or URL, options, StageBar with 5 stages (Video gelesen, Fakten geprüft, Bauen, Testen, Fertig), `detail` line, elapsed time, buttons by state: running → "Abbrechen"; failed/interrupted/needs_login/paused_limit → "Erneut versuchen" + message from i18n `state.<state>`.

- [ ] **Step 1: Failing tests:** `rejects pdf drop with message`; `disables Demo bauen for empty input`; `shows login hint for needs_login`; `stage bar marks build active`.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit.

### Task 10: Demo-Detail with report and Nachbessern

**Files:**
- Create: `src/renderer/views/Detail.tsx`, `src/renderer/components/{ReportCard,HistoryCard}.tsx`
- Test: `tests/unit/detail-view.test.tsx`

**Interfaces:**
- Back link "‹ Bibliothek", vendor, title, meta line, pills "Präsentieren", "Als HTML exportieren", preview (iframe of `demo.html` with `sandbox="allow-scripts"`), ReportCard renders `report.md` (markdown, links open in the default browser via `shell.openExternal`, http/https only), HistoryCard lists `history.json` and the "Nachbessern" field → `library.revise(id, text)` → switches to Warteschlange.

- [ ] **Step 1: Failing tests:** `renders report sections`; `revise sends text and navigates to queue`; `external links use openExternal`.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit.

### Task 11: First start onboarding

**Files:**
- Create: `src/renderer/views/Onboarding.tsx`
- Test: `tests/unit/onboarding.test.tsx`

**Interfaces:**
- Steps: (1) Claude Code gefunden? else link to the official install page and "Erneut prüfen"; (2) angemeldet? else text "Terminal öffnen, `claude` eingeben und mit deinem Claude-Abo oder API-Schlüssel anmelden. Demo Studio sieht deine Zugangsdaten nie."; (3) Browser-Komponente laden (progress from `ensureChromium`); (4) Speicherort der Bibliothek. Shown when any check fails; reachable later from settings.

- [ ] **Step 1: Failing tests:** `shows install step when claude missing`; `shows login step when loggedIn false`; `finishes when all ok`.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit.

### Task 12: Packaging and first team release

**Files:**
- Modify: `electron-builder.yml`, `.github/workflows/ci.yml` (add `release` job on tag `v*`)
- Create: `docs/INSTALL.de.md` (unsigned app: macOS right-click → Öffnen; Windows SmartScreen → Weitere Informationen → Trotzdem ausführen)

- [ ] **Step 1:** `npm run dist:mac` on macOS runner → `Demo Studio-<ver>-arm64.dmg` and x64; `npm run dist:win` → `Demo Studio Setup <ver>.exe`.
- [ ] **Step 2:** E2E on both runners: `tests/e2e/smoke.spec.ts` against the packaged app.
- [ ] **Step 3:** Manual end-to-end on Guy's Mac: one YouTube link → demo in Bibliothek, Präsentieren, Export, one Nachbessern run. Record durations.
- [ ] **Step 4:** Tag `v0.1.0`, draft GitHub release (private), commit.

---

## Self-review notes

- Spec coverage: input options (T9), sofort bauen + one at a time (T3/T7), Fortschritt (T4/T5/T9), Bibliothek + Suche (T8), Präsentieren/Export (T7/T10), Nachbessern (T5/T10), Claude-Konto via Claude Code (T5/T6/T11), DE/EN (T8), privates Repo eingepackt (T1), unsigniert (T12), Erfolgsmass (T7 Metrics), sichtbares Videofenster (T4), Regeln fest (T4 unchanged skill rules, T5 fixed prompt).
- Open for the builder: exact Electron/React minor versions; card thumbnails (first frame screenshot of demo.html via offscreen BrowserWindow, or a colour from the vendor name).
