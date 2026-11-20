/*
 * GhostWatch PH: fetching from DPWH in an administrator's own browser (ADR 0050).
 *
 * Loaded by the "GhostWatch: fetch from DPWH" bookmark on https://api.transparency.dpwh.gov.ph,
 * after the administrator has opened the page themselves (and passed any check DPWH showed). It:
 *   - reads DPWH's project list a page at a time, at most one request every 2 seconds;
 *   - sends each page's summaries to GhostWatch, which answers which projects are new or changed;
 *   - fetches those whole, one at a time at the same pace, and sends each to GhostWatch;
 *   - stops at the first answer that isn't DPWH's data (a check, a refusal, an error) and says so;
 *     nothing here tries to get past a check;
 *   - carries on from where it stopped when the bookmark is clicked again.
 * The fetch key (from the Import Project tab) is kept in this tab only.
 */
;(() => {
  const config = window.__gwFetch || {}
  const API = String(config.api || '').replace(/\/$/, '')
  const PAGE_SIZE = 100
  const PACE_MS = 2000
  const KEY = 'gw-fetch-key'

  if (location.origin !== 'https://api.transparency.dpwh.gov.ph' && !config.test) {
    alert(
      'Open https://api.transparency.dpwh.gov.ph/projects first, then click the bookmark there.',
    )
    return
  }
  if (window.__gwFetchPanel) {
    window.__gwFetchPanel.style.display = 'block'
    return
  }

  // --- The panel ------------------------------------------------------------------------------
  const panel = document.createElement('div')
  window.__gwFetchPanel = panel
  panel.setAttribute('role', 'region')
  panel.setAttribute('aria-label', 'GhostWatch fetch')
  panel.style.cssText = [
    'position:fixed',
    'right:16px',
    'bottom:16px',
    'z-index:2147483647',
    'width:340px',
    'padding:16px',
    'border-radius:18px',
    'background:#0f1d3b',
    'color:#f4f7ff',
    'border:2px solid #253c6a',
    'box-shadow:0 4px 0 #253c6a',
    'font:14px/1.45 system-ui,-apple-system,Segoe UI,sans-serif',
  ].join(';')
  panel.innerHTML = `
    <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">
      <strong style="font-size:15px">GhostWatch · fetching from DPWH</strong>
    </div>
    <div data-gw="counts" style="color:#aab4c8;font-size:13px"></div>
    <div style="height:8px;border-radius:99px;background:#253c6a;margin:10px 0;overflow:hidden">
      <div data-gw="bar" style="height:100%;width:0;background:#ffc93c;transition:width .3s"></div>
    </div>
    <div data-gw="doing" role="status" style="min-height:40px"></div>
    <div style="display:flex;gap:8px;margin-top:10px">
      <button data-gw="pause" type="button" style="flex:1"></button>
      <button data-gw="close" type="button">Hide</button>
    </div>`
  for (const b of panel.querySelectorAll('button')) {
    b.style.cssText =
      'padding:8px 12px;border-radius:12px;border:0;font:inherit;font-weight:700;cursor:pointer;' +
      'background:#ffc93c;color:#2a1f00'
  }
  panel.querySelector('[data-gw="close"]').style.background = '#253c6a'
  panel.querySelector('[data-gw="close"]').style.color = '#f4f7ff'
  document.body.appendChild(panel)
  const $ = (name) => panel.querySelector(`[data-gw="${name}"]`)
  const say = (text) => ($('doing').textContent = text)
  const n = (x) => Number(x || 0).toLocaleString('en-PH')

  let paused = false
  let stopped = false
  const pauseButton = $('pause')
  pauseButton.textContent = 'Pause'
  pauseButton.onclick = () => {
    paused = !paused
    pauseButton.textContent = paused ? 'Carry on' : 'Pause'
    if (paused) say('Paused. Carry on when you are ready.')
  }
  $('close').onclick = () => (panel.style.display = 'none')

  const counts = { page: 0, pages: 0, read: 0, fresh: 0, changed: 0, imported: 0 }
  const show = () => {
    $('counts').textContent =
      `Page ${n(counts.page)} of ${n(counts.pages) || '…'} · ${n(counts.read)} read · ` +
      `new ${n(counts.fresh)} · changed ${n(counts.changed)} · sent ${n(counts.imported)}`
    $('bar').style.width = counts.pages
      ? `${Math.min(100, (100 * counts.page) / counts.pages)}%`
      : '0'
  }

  // --- Asking politely --------------------------------------------------------------------------
  let last = 0
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const whilePaused = async () => {
    while (paused && !stopped) await sleep(300)
  }

  /** One request to DPWH, at least 2 seconds after the last: its data, or a reason to stop. */
  async function dpwh(path) {
    await whilePaused()
    const wait = last + PACE_MS - Date.now()
    if (wait > 0) await sleep(wait)
    last = Date.now()
    let response
    try {
      response = await fetch(path, {
        headers: { Accept: 'application/json' },
        credentials: 'same-origin',
      })
    } catch {
      return { stop: 'DPWH couldn’t be reached (the network).' }
    }
    const type = response.headers.get('content-type') || ''
    const text = await response.text()
    if (!response.ok || !type.includes('json')) {
      return {
        stop: `DPWH didn’t answer with data (${response.status}); it may be asking for a check.`,
      }
    }
    let envelope
    try {
      envelope = JSON.parse(text)
    } catch {
      return { stop: 'DPWH’s answer wasn’t readable.' }
    }
    if (!envelope || envelope.code !== 'SUCCESS') return { stop: 'DPWH answered without data.' }
    return { envelope, text }
  }

  // --- Talking to GhostWatch --------------------------------------------------------------------
  let key = sessionStorage.getItem(KEY)
  async function ghostwatch(path, body) {
    const response = await fetch(`${API}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', 'X-GhostWatch-Fetch-Key': key },
      body: body ? JSON.stringify(body) : undefined,
    })
    if (response.status === 401) {
      sessionStorage.removeItem(KEY)
      throw new Error(
        'The fetch key doesn’t work any more. Get a new one on the Import Project tab, then click the bookmark again.',
      )
    }
    if (!response.ok) {
      let detail = ''
      try {
        detail = (await response.json()).detail
      } catch {}
      throw new Error(
        typeof detail === 'string' && detail ? detail : `GhostWatch answered ${response.status}.`,
      )
    }
    return response.json()
  }

  async function stopWith(reason, page) {
    stopped = true
    pauseButton.disabled = true
    pauseButton.style.opacity = '0.5'
    say(page ? `${reason} Click the bookmark again to carry on from page ${n(page)}.` : reason)
    try {
      await ghostwatch('/dpwh/fetch/stop', { reason: reason.slice(0, 300) })
    } catch {}
  }

  // --- The fetch ----------------------------------------------------------------------------------
  async function run() {
    if (!key)
      key = (prompt('Paste the fetch key from GhostWatch’s Import Project tab:') || '').trim()
    if (!key) return stopWith('No fetch key given.')
    sessionStorage.setItem(KEY, key)
    let fetchState
    try {
      fetchState = await ghostwatch('/dpwh/fetch')
    } catch (error) {
      return stopWith(error.message)
    }
    // Carry on from the last page seen (seen again: anything not yet sent from it is fetched).
    let page = Math.max(1, fetchState.last_page || 1)
    Object.assign(counts, {
      page,
      pages: fetchState.total_pages || 0,
      read: fetchState.read,
      fresh: fetchState.new,
      changed: fetchState.changed,
      imported: fetchState.imported,
    })
    show()
    while (!stopped) {
      say(`Reading page ${n(page)} of the list…`)
      const listed = await dpwh(`/projects?page=${page}&limit=${PAGE_SIZE}`)
      if (listed.stop) return stopWith(listed.stop, page)
      const { data: summaries = [], pagination = {} } = listed.envelope.data || {}
      counts.page = page
      counts.pages = pagination.totalPages || counts.pages
      let answer
      try {
        answer = await ghostwatch('/dpwh/fetch/page', {
          page,
          total_pages: pagination.totalPages || 0,
          total_projects: pagination.totalCount || 0,
          projects: summaries,
        })
      } catch (error) {
        return stopWith(error.message, page)
      }
      counts.read += summaries.length
      counts.fresh += answer.new.length
      counts.changed += answer.changed.length
      show()
      const byId = new Map(summaries.map((s) => [String(s.contractId).toUpperCase(), s]))
      for (const [k, id] of answer.fetch.entries()) {
        if (stopped) return
        say(`Fetching ${id} whole (${k + 1} of ${answer.fetch.length} on this page)…`)
        const whole = await dpwh(`/projects/${encodeURIComponent(id)}`)
        if (whole.stop) return stopWith(whole.stop, page)
        try {
          await ghostwatch('/dpwh/fetch/record', { summary: byId.get(id), answer: whole.text })
          counts.imported += 1
          show()
        } catch (error) {
          say(`${id}: ${error.message} Going on with the next.`)
          await sleep(1500)
        }
      }
      if (!pagination.hasNext) {
        await stopWith('Done: the whole list has been read.')
        say(
          `Done: ${n(counts.read)} read, ${n(counts.fresh)} new and ${n(counts.changed)} changed sent to GhostWatch. You can close this tab.`,
        )
        return
      }
      page += 1
    }
  }

  run().catch((error) => stopWith(`Something went wrong: ${error.message}`))
})()
