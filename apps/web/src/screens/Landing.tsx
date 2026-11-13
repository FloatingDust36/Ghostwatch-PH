import { Link } from '@tanstack/react-router'
import { Suspense, use, useEffect, useState } from 'react'
import { latestReports, photoUrl, type PublishedReport } from '../api/feed'
import { CountryOfSites } from '../components/CountryOfSites'
import { PageBar } from '../components/PageBar'
import page from '../components/Page.module.css'
import { loadPublicData, type Project, type PublicData } from '../data'
import { pesoExact, statusText } from '../format/record'
import { shortDate } from '../format/timeline'
import { homeFacts, LIT_RECORD, pesoBillions } from '../state/home'
import { useTheme } from '../theme/useTheme'
import styles from './Landing.module.css'

const number = new Intl.NumberFormat('en-PH')

// The one fixed outside claim on the page (ADR 0039), with its source.
const CONTEXT_SOURCE =
  'https://gulfnews.com/world/asia/philippines/philippines-flood-control-scam-by-the-numbers-421-of-8000-are-ghost-projects-1.500300111'

/**
 * The home page (ADR 0039, design.md "Home page"): loud and civic, Filipino first. The question,
 * beside the country drawn from the records; what the records say; what people see (the newest
 * published citizen reports); the evidence at night; how it
 * works; what a red flag is and isn't; the call to watch over it together; the sources. Every
 * number is counted from the data. Nothing here accuses anyone: a red flag is a reason to look.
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

      <main>
        <section className={styles.hero} aria-labelledby="question">
          <div className={styles.say}>
            <h1 id="question" lang="fil">
              Nasaan ang <span className={styles.mark}>proyekto?</span>
            </h1>
            <p className={styles.english}>Where is the project?</p>
            <p className={styles.lead}>
              Every peso in a public works contract was meant to become a road, a bridge, a flood
              wall. GhostWatch PH reads every DPWH project record so anyone can ask where it went,
              and see where the records don’t add up.
            </p>
            <div className={styles.ctas}>
              <Link to="/map" className={page.primary}>
                Explore the map
              </Link>
              <Link to="/report" className={page.secondary}>
                Report a project
              </Link>
            </div>
            <p className={styles.also}>
              Or{' '}
              <Link to="/map" search={{ view: 'table' }}>
                browse as a table
              </Link>
              : every project, sortable and searchable.
            </p>
          </div>
          <figure className={styles.country}>
            <Suspense fallback={<div className={styles.countryWaiting} />}>
              <Country theme={theme} />
            </Suspense>
            <figcaption className={styles.legend}>
              <span>
                <i className={styles.site} /> every project site on record
              </span>
              <span>
                <i className={styles.flagged} /> a red flag in its record
              </span>
            </figcaption>
          </figure>
        </section>

        <Suspense fallback={<p className={styles.loading}>Counting the projects…</p>}>
          <WhatTheRecordsSay />
          <LatestReports />
        </Suspense>

        <section className={styles.night} aria-labelledby="context">
          <div className={styles.beam} aria-hidden="true" />
          <div className={styles.inner}>
            <blockquote id="context" className={styles.context}>
              In 2025, the public works department said at least <b>421 of the 8,000</b>{' '}
              flood-control works it inspected were “ghost projects.”
              <cite>
                Gulf News, 9 October 2025 · <a href={CONTEXT_SOURCE}>read the report</a>
              </cite>
            </blockquote>
            <p className={styles.nightNote}>
              GhostWatch can’t stand on the riverbank. It can read every record, and point to where
              a closer look is needed.
            </p>
            <Suspense fallback={null}>
              <LitRecord />
            </Suspense>
          </div>
        </section>

        <div className={styles.inner}>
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
                  location at all, a zero budget, dates in an impossible order. Each one is shown
                  with the numbers behind it.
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
                  A gap or a contradiction in a public record, such as a project marked finished
                  whose record doesn’t say where it is. It says where a closer look is warranted.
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
        </div>

        <section className={styles.call} aria-labelledby="watch">
          <div className={styles.callInner}>
            <h2 id="watch">
              <span lang="fil">
                Bantayan <em>natin.</em>
              </span>
              <small>Let’s watch over it, together.</small>
            </h2>
            <div>
              <p>
                Look up the projects near you. If what you see on the ground doesn’t match the
                record, tell us. No account, no name needed.
              </p>
              <div className={styles.ctas}>
                <Link to="/report" className={styles.onBlue}>
                  Report a project
                </Link>
                <Link to="/map" search={{ view: 'reports' }} className={styles.onBlueLine}>
                  Read citizen reports
                </Link>
              </div>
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

function Country({ theme }: { theme: string }) {
  const { sites, projects } = use(loadPublicData())
  return (
    <CountryOfSites
      sites={sites}
      projects={projects}
      theme={theme}
      label="The Philippines drawn from DPWH's records: every project site as a point, the sites of projects with a red flag in gold."
    />
  )
}

/** The placards: what the records say, Filipino first, counted from the data. */
function WhatTheRecordsSay() {
  const facts = homeFacts(use(loadPublicData()))
  return (
    <section className={styles.records} aria-label="What the records say">
      <div className={styles.inner}>
        <h2>
          <span lang="fil">Ang sinasabi ng mga record</span>
          <small>
            What the records say, from all {number.format(facts.projects)} DPWH projects
          </small>
        </h2>
        <div className={styles.placards}>
          <article className={styles.placard}>
            <strong>{number.format(facts.completedNoLocation.count)}</strong>
            <p className={styles.fil} lang="fil">
              proyektong “tapos na” pero walang lokasyon sa record
            </p>
            <p className={styles.eng}>
              projects marked completed whose record says nothing about where they are, worth{' '}
              {pesoBillions(facts.completedNoLocation.pesos, 'en')}
            </p>
          </article>
          <article className={styles.placard}>
            <strong>{pesoBillions(facts.floodNoLocation.pesos, 'fil')}</strong>
            <p className={styles.fil} lang="fil">
              sa flood control lang
            </p>
            <p className={styles.eng}>
              {number.format(facts.floodNoLocation.count)} of those are flood-control projects
            </p>
          </article>
          <article className={styles.placard}>
            <strong>{number.format(facts.flagged)}</strong>
            <p className={styles.fil} lang="fil">
              proyektong may red flag sa record
            </p>
            <p className={styles.eng}>
              projects with at least one red flag: a gap or contradiction worth a closer look
            </p>
          </article>
        </div>
      </div>
    </section>
  )
}

/** How many of the newest published reports the home page shows. */
const LATEST = 3

/**
 * What people see: the newest published citizen reports, beside what the records say. Shown only
 * once there are some; the page reads the same without it.
 */
function LatestReports() {
  const [reports, setReports] = useState<PublishedReport[]>([])
  useEffect(() => {
    let cancelled = false
    latestReports(LATEST)
      .then((list) => !cancelled && setReports(list))
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])
  if (reports.length === 0) return null
  return (
    <section className={styles.seen} aria-labelledby="seen">
      <div className={styles.inner}>
        <div className={styles.seenHead}>
          <h2 id="seen">
            <span lang="fil">Ang nakikita ng mga tao</span>
            <small>
              What people see on the ground: the newest citizen reports, each checked by a reviewer
              before it was published
            </small>
          </h2>
          <Link to="/map" search={{ view: 'reports' }} className={page.secondary}>
            All citizen reports
          </Link>
        </div>
        <ol className={styles.seenList} aria-label="Newest citizen reports">
          {reports.map((report) => (
            <li key={report.report_id} className={styles.seenItem}>
              {report.photo_paths[0] && (
                <img
                  src={photoUrl(report.photo_paths[0])}
                  alt="A photo with this report"
                  loading="lazy"
                />
              )}
              <div className={styles.seenText}>
                <p className={styles.seenMeta}>
                  {report.place_name ?? 'Place not named'} ·{' '}
                  {shortDate(report.published_at.slice(0, 10))}
                </p>
                <p className={styles.seenBody}>{report.body}</p>
                <p className={styles.seenMeta}>
                  {report.contract_id && (
                    <>
                      <Link to="/map" search={{ project: report.contract_id }}>
                        Project {report.contract_id}
                      </Link>{' '}
                      ·{' '}
                    </>
                  )}
                  One citizen’s account, not a finding
                </p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}

let lit: Promise<Project | null> | null = null
function litProject(data: PublicData): Promise<Project | null> {
  lit ??= data
    .indexOf(LIT_RECORD)
    .then((i) => (i === undefined ? null : data.project(i)))
    .catch(() => null)
  return lit
}

/** One real record, lit: shown only while its record still gives no location. */
function LitRecord() {
  const project = use(litProject(use(loadPublicData())))
  if (!project || project.sites.some((s) => s.latitude != null)) return null
  const parts = project.sites.length
  return (
    <article className={styles.record} aria-label="A real record">
      <small>
        A real record · {project.contract_id} · {project.category}
      </small>
      <h3>{project.description}</h3>
      <dl>
        <dt>Contract</dt>
        <dd>{pesoExact(project.award_amount ?? project.budget)}</dd>
        <dt>Status</dt>
        <dd>
          {statusText(project.status, project.progress)}
          {project.progress != null &&
            project.status === 'Completed' &&
            ` · ${Math.round(project.progress)}%`}
        </dd>
        <dt>Location in the record</dt>
        <dd>
          <span className={styles.lit}>
            {parts === 0
              ? 'none: no parts listed'
              : parts === 1
                ? 'none: no coordinates'
                : `none: no coordinates for any of its ${parts} parts`}
          </span>
        </dd>
      </dl>
      <p>
        It may well exist. The record should still say where, so anyone can check. That gap is the
        red flag; it is not a finding of wrongdoing.{' '}
        <Link to="/map" search={{ project: project.contract_id }}>
          Open its record
        </Link>
      </p>
    </article>
  )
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
