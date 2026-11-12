import { createClient, type SupabaseClient } from '@supabase/supabase-js'

/**
 * Supabase in the browser, with the publishable key: watcher sign-in (Auth) and reading the public
 * feed (published copies only; row-level security refuses everything else).
 */
let client: SupabaseClient | null = null

export function supabase(): SupabaseClient {
  client ??= createClient(
    import.meta.env.VITE_SUPABASE_URL ?? '',
    import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '',
    // An invite or reset link lands on /watchers with the session in the address; read it from there.
    {
      auth: { persistSession: true, detectSessionInUrl: true, flowType: 'implicit' },
      // Locally, the feed can read the test schema the local API writes to (VITE_SUPABASE_SCHEMA).
      db: { schema: import.meta.env.VITE_SUPABASE_SCHEMA ?? 'public' },
    },
  )
  return client
}

/** Whether this page was opened from an invite (or reset) link: time to set a password. Read once,
 * before Supabase clears the address. */
export const arrivedFor: 'invite' | 'recovery' | null =
  typeof window === 'undefined'
    ? null
    : ((window.location.hash.match(/type=(invite|recovery)/)?.[1] as 'invite' | 'recovery') ?? null)
export const arrivedToSetPassword = arrivedFor !== null
