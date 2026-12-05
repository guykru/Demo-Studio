export interface RuntimePaths {
  claude: string
  electron: string
  python?: string
  ffmpeg?: string
  chromium?: string
  nodePath?: string
  browsersPath?: string
  /** Installed claude knows `--permission-prompts` (Claude Code v2.1.259+). Detected via `claude --help`. */
  permissionPrompts?: boolean
}
