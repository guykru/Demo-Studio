import Markdown from 'react-markdown'
import { useT } from '../i18n'

/** Renders report.md. react-markdown ignores raw HTML and drops unsafe URL schemes by default. */
export function ReportCard({ markdown }: { markdown: string }) {
  const t = useT()
  if (!markdown.trim()) return null
  return (
    <section className="detail-card report" aria-label={t('detail.report')}>
      <Markdown
        components={{
          a: ({ href, children }) => {
            const external = typeof href === 'string' && /^https?:\/\//i.test(href)
            return (
              <a
                href={external ? href : undefined}
                onClick={(e) => {
                  e.preventDefault()
                  if (external) void window.studio.app.openExternal(href)
                }}
              >{children}</a>
            )
          }
        }}
      >{markdown}</Markdown>
    </section>
  )
}
