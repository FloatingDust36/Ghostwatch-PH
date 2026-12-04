import { useEffect, useState } from 'react'
import { publishedComments, type Comment, type CommentTarget } from '../api/comments'
import { publishedReports, type PublishedReport } from '../api/feed'
import { usePublishedVersion } from '../api/live'
import { processingReports, type ProcessingReport } from '../api/processing'
import type { PublicData } from '../data'

/** Everything the feed shows: both kinds of report, their comments, and the projects' places. */
export interface Feed {
  reports: PublishedReport[]
  found: ProcessingReport[]
  /** Comments by what they are under, oldest first. */
  comments: Map<CommentTarget, Comment[]>
  /** A project's position in the map's data, by contract ID. */
  index: Map<string, number>
  descriptions: readonly string[]
}

async function load(data: PublicData, project?: string): Promise<Feed> {
  const [reports, found, ids, descriptions] = await Promise.all([
    publishedReports(project),
    processingReports(project),
    data.ids(),
    data.descriptions(),
  ])
  const targets: CommentTarget[] = [
    ...reports.map((r) => `report:${r.report_id}` as const),
    ...found.map((p) => `project:${p.contract_id}` as const),
  ]
  const comments = new Map<CommentTarget, Comment[]>()
  // Comments are extra: the posts show without them.
  for (const comment of await publishedComments(targets).catch(() => [])) {
    comments.set(comment.target, [...(comments.get(comment.target) ?? []), comment])
  }
  return { reports, found, comments, descriptions, index: new Map(ids.map((id, i) => [id, i])) }
}

/** The feed, of every project or of one, fetched again when a report is published or taken down. */
export function useFeed(data: PublicData, project?: string) {
  const [loaded, setLoaded] = useState<{ of?: string; feed: Feed } | null>(null)
  const [failed, setFailed] = useState(false)
  const published = usePublishedVersion()
  useEffect(() => {
    let cancelled = false
    load(data, project)
      .then((feed) => {
        if (cancelled) return
        setLoaded({ of: project, feed })
        setFailed(false)
      })
      .catch(() => !cancelled && setFailed(true))
    return () => {
      cancelled = true
    }
  }, [data, project, published])
  return {
    feed: loaded && loaded.of === project ? loaded.feed : null,
    problem: failed ? 'The reports couldn’t be loaded. Please try again.' : null,
  }
}
