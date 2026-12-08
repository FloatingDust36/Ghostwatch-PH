import { useEffect, useSyncExternalStore } from 'react'
import { StaffError, type RunNext, type StaffApi } from '../api/staff'
import { documentName } from '../format/redFlags'

/**
 * An administrator's open Projects page runs the queued projects (A17, ADR 0031): it takes the
 * next run, follows the API's steps until it is done, and reads scanned pages with OCR in the
 * browser. Nothing runs anywhere else: with no administrator's page open, runs wait.
 */
export interface RunnerStatus {
  /** What the page is doing, in plain words; null while idle. */
  doing: string | null
  contractId: string | null
  /** The last problem, if any (the page carries on after it). */
  problem: string | null
}

const IDLE_WAIT_MS = 4000
const RETRY_WAIT_MS = 10_000

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms))

/** A page picture as something the OCR can read. */
async function pictureOf(blob: Blob): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
  bitmap.close()
  return canvas
}

const PHOTO_PACE_MS = 1000 // between photos from DPWH's file server
const PHOTO_SIDE = 1280

/** One of DPWH's photos, loaded by this page and sent on as a smaller JPEG (base64). */
async function sitePhoto(url: string): Promise<string> {
  const response = await fetch(url, { referrerPolicy: 'no-referrer' })
  if (!response.ok) throw new Error(`The photo didn’t load (${response.status}).`)
  const bitmap = await createImageBitmap(await response.blob())
  const scale = Math.min(1, PHOTO_SIDE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return canvas.toDataURL('image/jpeg', 0.85).split(',')[1]
}

/*
 * One loop per page, shared by whatever shows its status. It keeps going when the Projects area
 * is shown again (React mounts it twice in development) or the sign-in is refreshed, so a run it
 * has taken is never dropped halfway (another page would only take it over after 90 seconds).
 */
let users = 0
let looping = false
let latestApi: StaffApi | null = null
let current: RunnerStatus = { doing: null, contractId: null, problem: null }
const listeners = new Set<() => void>()

function show(change: Partial<RunnerStatus>) {
  current = { ...current, ...change }
  for (const listener of listeners) listener()
}

/** The steps of one run, each with the newest sign-in, while the page still wants to run. */
async function drive(runId: number, contractId: string) {
  show({ doing: 'starting the run', contractId })
  let step: RunNext = await latestApi!.nextStep(runId)
  while (users > 0 && step.step !== 'done' && step.step !== 'stopped') {
    const api = latestApi!
    if (step.step === 'record') {
      show({ doing: 'checking the record', contractId })
      step = await api.runRecord(runId)
    } else if (step.step === 'review') {
      show({ doing: 'the AI is reviewing the whole record', contractId })
      step = await api.runReview(runId)
    } else if (step.step === 'photos') {
      const pictures: string[] = []
      for (const [k, photo] of step.photos.entries()) {
        show({ doing: `loading photo ${k + 1} of ${step.photos.length}`, contractId })
        pictures.push(await sitePhoto(photo.url))
        await sleep(PHOTO_PACE_MS)
      }
      show({ doing: 'the AI is looking at the photos', contractId })
      step = await api.runPhotos(runId, pictures)
    } else if (step.step === 'document') {
      show({ doing: `fetching the ${documentName(step.doc_type)}`, contractId })
      step = await api.runDocument(runId, step.doc_type)
    } else if (step.step === 'read_pages') {
      const { readPage } = await import('../ocr/readPage')
      const pages: Awaited<ReturnType<typeof readPage>>[] = []
      // The pages the API asks for, by their places in the document (from 0): a long document is
      // read at its start and end, and then at the pages the AI asked to see.
      for (const [n, k] of step.pages.entries()) {
        show({
          doing: `reading the ${documentName(step.doc_type)}, page ${k + 1} (${n + 1} of ${step.pages.length})`,
          contractId,
        })
        pages.push(await readPage(await pictureOf(await api.runPage(runId, step.doc_type, k))))
      }
      show({ doing: `asking the AI about the ${documentName(step.doc_type)}`, contractId })
      step = await api.runText(
        runId,
        step.doc_type,
        pages.map((p) => p.text),
        pages.map((p) => p.lines),
      )
    } else {
      show({ doing: 'preparing the card', contractId })
      step = await api.runFinish(runId)
    }
  }
}

async function loop() {
  looping = true
  while (users > 0 && latestApi) {
    try {
      const { run } = await latestApi.takeRun()
      if (!run) {
        show({ doing: null, contractId: null })
        await sleep(IDLE_WAIT_MS)
        continue
      }
      await drive(run.run_id, run.contract_id)
      show({ doing: null, contractId: null, problem: null })
    } catch (error) {
      show({
        doing: null,
        contractId: null,
        problem:
          error instanceof StaffError
            ? error.message
            : 'Reading a document failed in this browser. The run will be tried again.',
      })
      await sleep(RETRY_WAIT_MS)
    }
  }
  looping = false
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useRunner(api: StaffApi, enabled: boolean): RunnerStatus {
  useEffect(() => {
    if (enabled) latestApi = api
  }, [api, enabled])

  useEffect(() => {
    if (!enabled) return
    users++
    if (!looping) void loop()
    return () => {
      users--
    }
  }, [enabled])

  return useSyncExternalStore(subscribe, () => current)
}
