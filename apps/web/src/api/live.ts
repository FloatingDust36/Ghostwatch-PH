import { useEffect, useState } from 'react'
import { supabase } from './supabase'

/**
 * Pages that update by themselves (ADR 0049): the database announces a change on a Realtime
 * topic, and the page fetches again. Messages carry a report's number, status, or project, never
 * its text. The topics end with the schema the data is in (the test schema locally).
 */
const SCHEMA: string = import.meta.env.VITE_SUPABASE_SCHEMA ?? 'public'

export interface ReportChange {
  id: number
  /** The new status, or 'deleted'. */
  status: string
}

/**
 * A report arrived or changed (watchers only: a private topic, joined with the watcher's own
 * sign-in). Returns a function that stops listening.
 */
export function onReportChange(listener: (change: ReportChange) => void): () => void {
  const client = supabase()
  const channel = client.channel(`watchers:${SCHEMA}`, { config: { private: true } })
  let stopped = false
  void client.realtime.setAuth().then(() => {
    if (stopped) return
    channel
      .on('broadcast', { event: 'report' }, ({ payload }) => listener(payload as ReportChange))
      .subscribe()
  })
  return () => {
    stopped = true
    void client.removeChannel(channel)
  }
}

/** A report was published or taken down (anyone: a public topic). */
export function onPublishedChange(listener: () => void): () => void {
  const client = supabase()
  const channel = client
    .channel(`reports:${SCHEMA}`)
    .on('broadcast', { event: 'published' }, listener)
    .on('broadcast', { event: 'removed' }, listener)
    .subscribe()
  return () => {
    void client.removeChannel(channel)
  }
}

/** A number that goes up each time a report is published or taken down, for refetching. */
export function usePublishedVersion(): number {
  const [version, setVersion] = useState(0)
  useEffect(() => onPublishedChange(() => setVersion((v) => v + 1)), [])
  return version
}
