import { use } from 'react'
import { LibraryContext } from '@/components/media'
import { isOnline } from '@/media/kind'
import type { ImportReport as Report } from '@/model/types'

const n = (x: number) => x.toLocaleString('en')

export function ImportReport({ report, locked }: { report: Report; locked?: boolean }) {
  const library = use(LibraryContext)
  const online = report.media.filter(isOnline).length
  const found = report.media.filter((f) => library.find(f)).length
  const missing = report.media.filter((f) => !isOnline(f) && !library.find(f))
  const counts: [string, number][] = [
    ['People', report.people],
    ['Families', report.families],
    ['Events', report.events],
    ['Places', report.places],
    ['Sources', report.sources],
  ]
  return (
    <div className="space-y-5 text-sm">
      <dl className="grid grid-cols-5 gap-2">
        {counts.map(([label, value]) => (
          <div key={label}>
            <dd className="font-serif text-2xl leading-tight tabular-nums">{n(value)}</dd>
            <dt className="text-xs text-muted-foreground">{label}</dt>
          </div>
        ))}
      </dl>
      {report.media.length > 0 && (
        <div>
          <p className="font-medium">
            {n(report.media.length)}{' '}
            {report.media.length === 1 ? 'photo or document' : 'photos and documents'}
          </p>
          <p className="text-muted-foreground">
            {locked
              ? 'Reconnect the folder to see them.'
              : [
                  found && `${n(found)} here`,
                  online && `${n(online)} online`,
                  missing.length && `${n(missing.length)} not found`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
          </p>
          {!locked && missing.length > 0 && (
            <p className="truncate text-xs text-muted-foreground" dir="auto">
              Not found, for example: {missing.slice(0, 3).join(' | ')}
            </p>
          )}
        </div>
      )}
      {report.warnings.length > 0 && (
        <details>
          <summary className="cursor-pointer font-medium">
            {n(report.warnings.reduce((s, w) => s + w.count, 0))} things to check
          </summary>
          <ul className="mt-2 space-y-2">
            {report.warnings.map((w) => (
              <li key={w.label}>
                {w.label}: {n(w.count)}
                {w.examples.length > 0 && (
                  <span className="block truncate text-xs text-muted-foreground" dir="auto">
                    For example: {w.examples.slice(0, 3).join(' | ')}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {report.notShown.length > 0 && (
        <details>
          <summary className="cursor-pointer font-medium">In your file, but not shown yet</summary>
          <ul className="mt-2 columns-2 text-muted-foreground">
            {report.notShown.slice(0, 30).map((s) => (
              <li key={s.label}>
                {s.label}: {n(s.count)}
              </li>
            ))}
          </ul>
          {report.notShown.length > 30 && (
            <p className="mt-1 text-muted-foreground">And {report.notShown.length - 30} more kinds.</p>
          )}
        </details>
      )}
      <p className="text-xs text-muted-foreground">
        {[
          report.version && `GEDCOM ${report.version}`,
          report.software && `from ${report.software}`,
          report.encoding,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
    </div>
  )
}
