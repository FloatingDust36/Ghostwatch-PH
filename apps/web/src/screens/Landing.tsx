import { Link } from '@tanstack/react-router'
import { Suspense, use } from 'react'
import { PageBar } from '../components/PageBar'
import page from '../components/Page.module.css'
import { loadPublicData, type PublicData } from '../data'
import { pesoShort } from '../format/record'
import { useTheme } from '../theme/useTheme'
import styles from './Landing.module.css'

const number = new Intl.NumberFormat('en-PH')

/**
 * The home page: what GhostWatch PH is, what a red flag means and doesn't, the real numbers, and
 * where the data comes from. The map and the table are one click away; nobody needs an account.
 */
export function Landing() {
  const { theme, toggle } = useTheme()
  return (
    <div className={page.page}>
      <PageBar theme={theme} onToggleTheme={toggle}>
        <Link to="/map" className={page.secondary}>
          Open the map
        </Link>
      </PageBar>

      <main className={styles.main}>
        <section className={styles.hero}>
          <h1>See which public works projects warrant a closer look.</h1>
          <p className={styles.lead}>
            GhostWatch PH reads the public records of every DPWH infrastructure project and points
            out where those records leave gaps or contradict themselves. It never accuses anyone: a
            red flag is a reason to look, not a finding of wrongdoing.
          </p>
          <div className={styles.ctas}>
            <Link to="/map" className={page.primary}>
              Explore the map
            </Link>
            <Link to="/map" search={{ view: 'table' }} className={page.secondary}>
              Browse as a table
            </Link>
            <Link to="/report" className={page.secondary}>
              Report a project
            </Link>
            <Link to="/map" search={{ view: 'reports' }} className={page.secondary}>
              Read citizen reports
            </Link>
          </div>
        </section>

        <Suspense fallback={<p className={styles.loading}>Counting the projects…</p>}>
          <Numbers />
        </Suspense>

        <section className={styles.section} aria-labelledby="how">
          <h2 id="how">How it works</h2>
          <ol className={styles.steps}>
            <li className={styles.step}>
              <h3>The records</h3>
              <p>
                Every project DPWH has published: where it is, who won it, how much, and when. The
                same open data anyone can download.
              </p>
            </li>
            <li className={styles.step}>
              <h3>The red flags</h3>
              <p>
                Simple checks on each record: coordinates in another province than its labels, no
                location at all, a zero budget, dates in an impossible order. Each one is shown with
                the numbers behind it.
              </p>
            </li>
            <li className={styles.step}>
              <h3>People</h3>
              <p>
                Anyone can report what they see on the ground, without an account, and follow it
                with a tracking code. Reviewers remove names, faces, and plate numbers before
                anything is published.{' '}
                <Link to="/map" search={{ view: 'reports' }}>
                  Read the reports
                </Link>{' '}
                · <Link to="/track">Track yours</Link>
              </p>
            </li>
          </ol>
        </section>

        <section className={styles.section} aria-labelledby="flag">
          <h2 id="flag">What a red flag is, and isn’t</h2>
          <div className={styles.pair}>
            <div className={styles.fact}>
              <h3>It is</h3>
              <p>
                A gap or a contradiction in a public record, such as a project labelled Capiz whose
                coordinates are in Cotabato. It says where a closer look is warranted.
              </p>
            </div>
            <div className={styles.fact}>
              <h3>It isn’t</h3>
              <p>
                Proof of fraud, or a judgment about any person or company. Many red flags have
                ordinary explanations, such as a typing error in the record.
              </p>
            </div>
          </div>
        </section>
      </main>

      <Suspense fallback={null}>
        <Sources />
      </Suspense>
    </div>
  )
}

/** The real counts, from the same data the map uses (loading it here makes the map open fast). */
function Numbers() {
  const data = use(loadPublicData())
  const { projects, manifest } = data
  return (
    <section className={styles.numbers} aria-label="The data in numbers">
      <Figure value={number.format(projects.count)} label="DPWH projects" />
      <Figure value={pesoShort(totalAward(data))} label="in contracts" />
      <Figure value={number.format(flagged(data))} label="with at least one red flag" />
      <Figure
        value={number.format(manifest.counts.unmapped)}
        label="with no map point in their record"
      />
    </section>
  )
}

function Figure({ value, label }: { value: string; label: string }) {
  return (
    <p className={styles.figure}>
      <strong>{value}</strong>
      <span>{label}</span>
    </p>
  )
}

function totalAward({ projects }: PublicData): number {
  let sum = 0
  for (const award of projects.award) if (!Number.isNaN(award)) sum += award
  return sum
}

function flagged({ projects }: PublicData): number {
  let count = 0
  for (const bits of projects.redFlags) if (bits) count++
  return count
}

/** Where the data comes from, with each license and retrieval date (required attribution). */
function Sources() {
  const { manifest } = use(loadPublicData())
  return (
    <footer className={styles.footer}>
      <h2>Sources</h2>
      <ul>
        {manifest.sources.map((source) => (
          <li key={source.name}>
            {source.url ? <a href={source.url}>{source.name}</a> : source.name}
            {source.license && ` · ${source.license}`} · retrieved{' '}
            {source.retrieved_at.slice(0, 10)}
          </li>
        ))}
      </ul>
      <p>Red flags show where a closer look is warranted. They are not findings of wrongdoing.</p>
      <p>
        <Link to="/watchers">Watcher sign-in</Link>
      </p>
    </footer>
  )
}
