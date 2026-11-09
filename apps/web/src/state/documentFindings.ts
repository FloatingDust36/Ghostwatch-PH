import { useEffect, useState } from 'react'
import { documentFindings, type DocumentFinding } from '../api/documents'

const ORDER = ['notice_of_award', 'contract_agreement', 'notice_to_proceed', 'advertisement']

/**
 * A project's published document findings, or null while loading (and when they can't be loaded).
 * Not fetched when `enabled` is false (the admin screen shows a draft's own).
 */
export function useDocumentFindings(project: string, enabled = true): DocumentFinding[] | null {
  const [loaded, setLoaded] = useState<{ project: string; findings: DocumentFinding[] } | null>(
    null,
  )
  useEffect(() => {
    if (!enabled) return
    let live = true
    documentFindings(project)
      .then((findings) => {
        if (!live) return
        findings.sort((a, b) => ORDER.indexOf(a.doc_type) - ORDER.indexOf(b.doc_type))
        setLoaded({ project, findings })
      })
      .catch(() => {}) // the section stays hidden; the rest of the card is unaffected
    return () => {
      live = false
    }
  }, [project, enabled])
  return loaded?.project === project ? loaded.findings : null
}
