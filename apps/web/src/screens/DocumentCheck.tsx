import type { DocumentFinding } from '../api/documents'
import { readerName } from '../format/readerName'
import { documentName } from '../format/redFlags'
import styles from './DocumentCheck.module.css'

const capital = (text: string) => text[0].toUpperCase() + text.slice(1)

function status(finding: DocumentFinding): string {
  if (finding.status === 'abstained') return 'Not read yet'
  if (finding.status === 'unreadable') return 'Couldn’t be read'
  const n = finding.red_flags.length
  return n === 0 ? 'Nothing to report' : n === 1 ? '1 thing to look at' : `${n} things to look at`
}

/** Each of DPWH's documents the AI read, with what an administrator accepted of what it found. */
export function DocumentCheck({ findings }: { findings: DocumentFinding[] }) {
  const readers = [...new Set(findings.map((f) => f.reader).filter(Boolean))]
  return (
    <div className={styles.check}>
      <ul className={styles.documents}>
        {findings.map((finding) => (
          <li key={finding.doc_type}>
            <div className={styles.head}>
              <a href={finding.url} target="_blank" rel="noopener noreferrer">
                {capital(documentName(finding.doc_type))}
              </a>
              <span className={styles.status} data-differs={finding.red_flags.length > 0}>
                {status(finding)}
              </span>
            </div>
            {finding.red_flags.length > 0 && (
              <ul className={styles.flags}>
                {finding.red_flags.map((note) => (
                  <li key={note.key}>
                    <strong>{note.title}</strong>
                    <span>{note.why}</span>
                    <small className={styles.by}>Page {note.page}</small>
                    {note.quote && <q>{note.quote}</q>}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      <p className={styles.note}>
        An AI ({readers.length ? readers.map(readerName).join(', ') : 'a free model'}) read DPWH’s
        public documents; a watcher accepted each finding shown. They warrant a closer look; they
        are not findings of wrongdoing. Open the document to see for yourself.
      </p>
    </div>
  )
}
