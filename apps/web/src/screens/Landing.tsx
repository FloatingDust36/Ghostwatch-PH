import { Link } from '@tanstack/react-router'
import { Suspense, use, useEffect, useState } from 'react'
import { latestReports, photoUrl, type PublishedReport } from '../api/feed'
import { usePublishedVersion } from '../api/live'
import { ButtonIcon } from '../components/ButtonIcon'
import { HoverReveal } from '../components/HoverReveal'
import { Kicker } from '../components/Kicker'
import { Logo } from '../components/Logo'
import { PageBar } from '../components/PageBar'
import { Reveal } from '../components/Reveal'
import page from '../components/Page.module.css'
import { loadPublicData, type Project, type PublicData } from '../data'
import { pesoExact, statusText } from '../format/record'
import { shortDate } from '../format/timeline'
import { homeFacts, LIT_RECORD, pesoBillions } from '../state/home'
import { useTheme } from '../theme/useTheme'
import styles from './Landing.module.css'
import { Busy } from '../components/Busy'

const number = new Intl.NumberFormat('en-PH')

// The one fixed outside claim on the page (ADR 0039), with its source.
const CONTEXT_SOURCE =
  'https://gulfnews.com/world/asia/philippines/philippines-flood-control-scam-by-the-numbers-421-of-8000-are-ghost-projects-1.500300111'

/**
 * The home page (ADR 0039, ADR 0044, design.md "Home page"): the deck's night watch, Filipino first.
 * The question, over a building seen through Ghost's magnifying glass; what the records say; what people see
 * (the newest published citizen reports); the evidence at night; how it works; what a red flag is
 * and isn't; the call to watch over it together, with the ways to take part; the footer. Every
 * number is counted from the data. Nothing here accuses anyone: a red flag is a reason to look.
 */
export function Landing() {
  const { theme, toggle } = useTheme()
  return (
    <div className={page.page}>
      <HoverReveal />
      <PageBar theme={theme} onToggleTheme={toggle}>
        <Link to="/become-a-watcher" className={`${page.secondary} ${styles.barButton}`}>
          <ButtonIcon name="watcher" />
          <span className={styles.barMore}>Become a </span>Watcher
        </Link>
        <Link to="/map" className={`${page.secondary} ${styles.barButton}`}>
          <ButtonIcon name="map" />
          <span className={styles.barMore}>Open the </span>Map
        </Link>
      </PageBar>

      <main>
        <section className={styles.hero} aria-labelledby="question">
          <div className={styles.say}>
            <Kicker fil="Bawat piso, kita ng bayan" eng="Every peso, in plain sight" />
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
              <Link to="/map" className={`${page.primary} ${styles.big}`}>
                <ButtonIcon name="map" />
                Explore the Map
              </Link>
              <Link to="/report" className={`${page.secondary} ${styles.big}`}>
                <ButtonIcon name="report" />
                Report a Project
              </Link>
            </div>
          </div>
        </section>

        <section className={styles.problem} aria-labelledby="context">
          <div className={styles.beam} aria-hidden="true" />
          <div className={styles.problemInner}>
            <Reveal>
              <span className={styles.figure} aria-hidden="true">
                421
              </span>
            </Reveal>
            <div className={styles.problemText}>
              <Reveal delay={250}>
                <blockquote id="context" className={styles.context}>
                  In 2025, the public works department said at least <b>421 of the 8,000</b>{' '}
                  flood-control works it inspected were “ghost projects.”
                  <cite>
                    Gulf News, 9 October 2025 · <a href={CONTEXT_SOURCE}>read the report</a>
                  </cite>
                </blockquote>
              </Reveal>
              <Reveal delay={550}>
                <p className={styles.nightNote}>
                  GhostWatch can’t stand on the riverbank. It can read every record, and point to
                  where a closer look is needed.
                </p>
              </Reveal>
            </div>
          </div>
        </section>

        <Suspense
          fallback={
            <p className={styles.loading} role="status">
              <Busy>Counting the projects…</Busy>
            </p>
          }
        >
          <TheRecordsOpened />
          <WhatTheRecordsSay />
          <Suspense fallback={null}>
            <LitRecord />
          </Suspense>
          <LatestReports />
        </Suspense>

        <section className={styles.how} aria-labelledby="how">
          <div className={styles.inner}>
            <Kicker fil="Paano ito gumagana" eng="How It Works" />
            <Reveal>
              <h2 id="how">From a public record to a reason to look</h2>
            </Reveal>
            <Reveal delay={150}>
              <ol className={styles.flow}>
                <li className={styles.step}>
                  <span className={styles.number} aria-hidden>
                    01
                  </span>
                  <span className={styles.icon} aria-hidden>
                    <svg viewBox="0 0 24 24">
                      <ellipse cx="12" cy="5.5" rx="7.5" ry="2.8" />
                      <path d="M4.5 5.5v6.5c0 1.6 3.4 2.8 7.5 2.8s7.5-1.2 7.5-2.8V5.5" />
                      <path d="M4.5 12v6.5c0 1.6 3.4 2.8 7.5 2.8s7.5-1.2 7.5-2.8V12" />
                    </svg>
                  </span>
                  <h3>The Records</h3>
                  <p>
                    Every project DPWH has published: where it is, who won it, how much, and when.
                    The same open data anyone can download.
                  </p>
                  <div className={styles.links}>
                    <Link to="/map" className={styles.go}>
                      Open the Map <Arrow />
                    </Link>
                  </div>
                </li>
                <li className={styles.step}>
                  <span className={styles.number} aria-hidden>
                    02
                  </span>
                  <span className={styles.icon} data-tone="red" aria-hidden>
                    <svg viewBox="0 0 24 24">
                      <path d="M5 21V4" />
                      <path d="M5 4h11l-2 4 2 4H5" />
                    </svg>
                  </span>
                  <h3>The Red Flags</h3>
                  <p>
                    Simple checks on each record: coordinates in another province than its labels,
                    no location at all, a zero budget, dates in an impossible order. Each one shown
                    with the numbers behind it.
                  </p>
                  <div className={styles.links}>
                    <Link to="/map" search={{ view: 'table' }} className={styles.go}>
                      Every Project, in a Table <Arrow />
                    </Link>
                  </div>
                </li>
                <li className={styles.step}>
                  <span className={styles.number} aria-hidden>
                    03
                  </span>
                  <span className={styles.icon} aria-hidden>
                    <svg viewBox="0 0 24 24">
                      <circle cx="9" cy="8" r="3.2" />
                      <path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" />
                      <circle cx="17" cy="9" r="2.4" />
                      <path d="M15.5 14.3c3 .1 5.5 2.4 5.5 5.7" />
                    </svg>
                  </span>
                  <h3>People</h3>
                  <p>
                    Anyone can report what they see on the ground, without an account, and follow it
                    with a tracking code. Reviewers remove names, faces, and plate numbers before
                    anything is published.
                  </p>
                  <div className={styles.links}>
                    <Link to="/map" search={{ view: 'reports' }} className={styles.go}>
                      Read the Reports <Arrow />
                    </Link>
                    <Link to="/track" className={styles.go}>
                      Track Yours <Arrow />
                    </Link>
                  </div>
                </li>
              </ol>
            </Reveal>
          </div>
        </section>

        <section className={styles.flag} aria-labelledby="flag">
          <div className={styles.inner}>
            <Kicker fil="Ano ang red flag" eng="What a Red Flag Is, and Isn’t" />
            <Reveal>
              <h2 id="flag">A reason to look, never a verdict</h2>
            </Reveal>
            <Reveal delay={150}>
              <div className={styles.verdict}>
                <div className={styles.side} data-side="is">
                  <span className={styles.badge} aria-hidden>
                    <svg viewBox="0 0 24 24">
                      <path d="M5 12.5l4.5 4.5L19 7.5" />
                    </svg>
                  </span>
                  <p className={styles.sideLabel}>
                    <span lang="fil">Ito ay</span> · It is
                  </p>
                  <h3>A gap or a contradiction in a public record</h3>
                  <p>
                    Such as a project marked finished whose record doesn’t say where it is. It says
                    where a closer look is warranted.
                  </p>
                </div>
                <div className={styles.side} data-side="isnt">
                  <span className={styles.badge} aria-hidden>
                    <svg viewBox="0 0 24 24">
                      <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
                    </svg>
                  </span>
                  <p className={styles.sideLabel}>
                    <span lang="fil">Hindi ito</span> · It isn’t
                  </p>
                  <h3>Proof of fraud, or a judgment about anyone</h3>
                  <p>
                    Not about any person or company. Many red flags have ordinary explanations, such
                    as a typing error in the record.
                  </p>
                </div>
              </div>
            </Reveal>
            <Reveal delay={300}>
              <p className={styles.example}>
                <strong>For example:</strong> one school in project 17DE0045 is pinned 54 km out at
                sea. Change one digit of its latitude, 19 to 13, and it lands on the school. A red
                flag is where a closer look starts.
              </p>
            </Reveal>
          </div>
        </section>

        <section className={styles.call} aria-labelledby="watch">
          <div className={styles.beam} aria-hidden="true" />
          <div className={styles.callInner}>
            <Reveal>
              <h2 id="watch">
                <span lang="fil">
                  Bantayan <em>natin.</em>
                </span>
                <small>Let’s watch over it, together.</small>
              </h2>
              <p className={styles.callLead}>
                If what you see on the ground doesn’t match the record, tell us. No account, no name
                needed.
              </p>
            </Reveal>
            <Reveal delay={250}>
              <ul className={styles.ways}>
                <li className={styles.way}>
                  <h3>Find Your Place</h3>
                  <p>See the projects in your city or municipality, and what their records say.</p>
                  <Link to="/map" className={styles.wayButton}>
                    <ButtonIcon name="map" />
                    Explore the Map
                  </Link>
                </li>
                <li className={styles.way} data-main>
                  <h3>Report What You See</h3>
                  <p>
                    A road that stops halfway, a site with nothing on it. Add a photo if you can.
                  </p>
                  <Link to="/report" className={styles.wayButton}>
                    <ButtonIcon name="report" />
                    Report a Project
                  </Link>
                </li>
                <li className={styles.way}>
                  <h3>Read What Others See</h3>
                  <p>Citizen reports, each one checked by a reviewer before it was published.</p>
                  <Link to="/map" search={{ view: 'reports' }} className={styles.wayButton}>
                    <ButtonIcon name="reports" />
                    Read Citizen Reports
                  </Link>
                </li>
              </ul>
              <div className={styles.join}>
                <p>
                  <strong>Want to do more?</strong> Watchers check each report before it is
                  published.
                </p>
                <Link to="/become-a-watcher" className={styles.joinButton}>
                  <ButtonIcon name="watcher" />
                  Become a Watcher
                </Link>
              </div>
            </Reveal>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  )
}

/** The arrow at the end of a link that goes somewhere. */
function Arrow() {
  return (
    <svg className={styles.arrow} viewBox="0 0 24 24" aria-hidden>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  )
}

/**
 * What GhostWatch PH is, and why it is needed: DPWH opened its records, but raw data one project at
 * a time can't be read as a whole, so GhostWatch PH reads all of it. With the next step to take.
 */
function TheRecordsOpened() {
  const facts = homeFacts(use(loadPublicData()))
  return (
    <section className={styles.opened} aria-labelledby="opened">
      <div className={styles.openedInner}>
        <Reveal>
          <p className={page.kicker}>Open Data, Hard to Read</p>
          <h2 id="opened">DPWH opened its records. Reading them is the hard part.</h2>
        </Reveal>
        <Reveal delay={150}>
          <p className={styles.openedBody}>
            They come as raw data, one project at a time, with nothing to sort, filter, or compare,
            so no one can see the whole picture. GhostWatch PH reads all{' '}
            <mark>{number.format(facts.projects)}</mark> projects and shows every one on a map and
            in a table, with the gaps and contradictions in each record marked.
          </p>
          <div className={styles.openedCtas}>
            <Link to="/map" className={`${page.primary} ${styles.big}`}>
              <ButtonIcon name="map" />
              Explore the Map
            </Link>
            <Link
              to="/map"
              search={{ view: 'table' }}
              className={`${page.secondary} ${styles.big}`}
            >
              <ButtonIcon name="table" />
              Every Project, in a Table
            </Link>
          </div>
        </Reveal>
      </div>
    </section>
  )
}

/** A peso amount in large type with its unit ("bilyon") small beside it, so it stays on one line. */
function Money({ text }: { text: string }) {
  const cut = text.lastIndexOf(' ')
  return (
    <>
      {text.slice(0, cut)} <small>{text.slice(cut + 1)}</small>
    </>
  )
}

/** What the records say, Filipino first, counted from the data, in large type. */
function WhatTheRecordsSay() {
  const facts = homeFacts(use(loadPublicData()))
  return (
    <section className={styles.records} aria-label="What the records say">
      <div className={styles.inner}>
        <Reveal>
          <Kicker fil="Ang sinasabi ng mga record" eng="What the Records Say" />
          <h2>From all {number.format(facts.projects)} DPWH projects</h2>
        </Reveal>
        <div className={styles.plates}>
          <Reveal className={styles.plateReveal}>
            <article className={styles.plate}>
              <strong>{number.format(facts.completedNoLocation.count)}</strong>
              <p className={styles.fil} lang="fil">
                proyektong “tapos na” pero walang lokasyon sa record
              </p>
              <p className={styles.eng}>
                projects marked completed whose record says nothing about where they are, worth{' '}
                {pesoBillions(facts.completedNoLocation.pesos, 'en')}
              </p>
            </article>
          </Reveal>
          <Reveal delay={180} className={styles.plateReveal}>
            <article className={styles.plate}>
              <strong>
                <Money text={pesoBillions(facts.floodNoLocation.pesos, 'fil')} />
              </strong>
              <p className={styles.fil} lang="fil">
                sa flood control lang
              </p>
              <p className={styles.eng}>
                {number.format(facts.floodNoLocation.count)} of those are flood-control projects
              </p>
            </article>
          </Reveal>
          <Reveal delay={360} className={styles.plateReveal}>
            <article className={styles.plate}>
              <strong>{number.format(facts.flagged)}</strong>
              <p className={styles.fil} lang="fil">
                proyektong may red flag sa record
              </p>
              <p className={styles.eng}>
                projects with at least one red flag: a gap or contradiction worth a closer look
              </p>
            </article>
          </Reveal>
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
  // Fetched again whenever a report is published or taken down.
  const published = usePublishedVersion()
  useEffect(() => {
    let cancelled = false
    latestReports(LATEST)
      .then((list) => !cancelled && setReports(list))
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [published])
  if (reports.length === 0) return null
  return (
    <section className={styles.seen} aria-labelledby="seen">
      <div className={styles.inner}>
        <div className={styles.seenHead}>
          <div>
            <Kicker fil="Ang nakikita ng mga tao" eng="What People See" />
            <h2 id="seen">The Newest Citizen Reports</h2>
            <p className={styles.sub}>Each one checked by a reviewer before it was published.</p>
          </div>
          <Link to="/map" search={{ view: 'reports' }} className={page.secondary}>
            <ButtonIcon name="reports" />
            All Citizen Reports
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
                {report.contract_id && (
                  <p className={styles.seenMeta}>
                    <Link to="/map" search={{ project: report.contract_id }}>
                      Project {report.contract_id}
                    </Link>
                  </p>
                )}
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

/**
 * One real record, lit in its own dark scene: shown only while its record still gives no location.
 */
function LitRecord() {
  const project = use(litProject(use(loadPublicData())))
  if (!project || project.sites.some((s) => s.latitude != null)) return null
  const parts = project.sites.length
  return (
    <section className={styles.evidence} aria-label="One of those records">
      <div className={styles.beam} aria-hidden="true" />
      <div className={styles.evidenceInner}>
        <Reveal>
          <p className={styles.evidenceLead}>
            Here is one of them, <em>as DPWH published it.</em>
          </p>
        </Reveal>
        <Reveal delay={250}>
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
              It may well exist. The record should still say where, so anyone can check. That gap is
              the red flag; it is not a finding of wrongdoing.{' '}
              <Link to="/map" search={{ project: project.contract_id }}>
                Open Its Record
              </Link>
            </p>
          </article>
        </Reveal>
      </div>
    </section>
  )
}

/**
 * The end of the page: who this is, where to go, and what a red flag is not. The data's sources and
 * licenses are in the map's About panel and on each project's card.
 */
function Footer() {
  return (
    <footer className={styles.footer}>
      <div className={styles.footerInner}>
        <div className={styles.footerBrand}>
          <p className={styles.footerName}>
            <Logo size={44} />
            GhostWatch PH
          </p>
          <p>Every DPWH project record, where anyone can check it.</p>
        </div>
        <nav aria-labelledby="footer-explore">
          <h2 id="footer-explore">Explore</h2>
          <ul>
            <li>
              <Link to="/map">The Map</Link>
            </li>
            <li>
              <Link to="/map" search={{ view: 'table' }}>
                The Projects Table
              </Link>
            </li>
            <li>
              <Link to="/map" search={{ view: 'reports' }}>
                Citizen Reports
              </Link>
            </li>
          </ul>
        </nav>
        <nav aria-labelledby="footer-part">
          <h2 id="footer-part">Take Part</h2>
          <ul>
            <li>
              <Link to="/report">Send a Report</Link>
            </li>
            <li>
              <Link to="/track">Track a Report</Link>
            </li>
            <li>
              <Link to="/become-a-watcher">Become a Watcher</Link>
            </li>
          </ul>
        </nav>
      </div>
      <p className={styles.fine}>
        Red flags show where a closer look is warranted. They are not findings of wrongdoing.
      </p>
    </footer>
  )
}
