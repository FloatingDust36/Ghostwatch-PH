import type { DocumentFinding } from '../api/documents'
import { explainDocumentFlag, readerName } from '../format/documentFlags'
import { documentName } from '../format/redFlags'
import styles from './DocumentCheck.module.css'

const capital = (text: string) => text[0].toUpperCase() + text.slice(1)

function status(finding: DocumentFinding): string {
  if (finding.status === 'abstained') return 'Not read yet'
  if (finding.status === 'unreadable') return 'Couldn’t be read'
  const n = finding.red_flags.length
  return n === 0 ? 'Agrees with the record' : n === 1 ? '1 difference' : `${n} differences`
}

/** Each read document: whether it agrees with the record, and where it doesn't, the passage. */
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
              <span
                className={styles.status}
                data-differs={finding.status === 'read' && finding.red_flags.length > 0}
              >
                {status(finding)}
              </span>
            </div>
            {finding.status === 'read' && finding.red_flags.length > 0 && (
              <ul className={styles.flags}>
                {finding.red_flags.map((flag, k) => {
                  const text = explainDocumentFlag(flag, finding.doc_type)
                  return (
                    <li key={`${flag.code}-${k}`}>
                      <strong>{text.title}</strong>
                      <span>{text.detail}</span>
                      {flag.by === 'ai' && (
                        <small className={styles.by}>Noticed by the AI model on reading</small>
                      )}
                      {flag.quote && <q>{flag.quote}</q>}
                    </li>
                  )
                })}
              </ul>
            )}
          </li>
        ))}
      </ul>
      <p className={styles.note}>
        Read from DPWH’s public documents by{' '}
        {readers.length ? readers.map(readerName).join(', ') : 'a free AI model'}, then compared
        with the record by fixed rules; differences only reading can find are noticed by the model
        itself, each with its passage. A difference can be a typing error in either place: open the
        document to see for yourself.
      </p>
    </div>
  )
}
