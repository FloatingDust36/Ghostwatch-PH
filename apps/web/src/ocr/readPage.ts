import { init, type initType } from 'esearch-ocr'
import { onPage, type PageLine } from './positions'

/**
 * Reading a scanned page in the admin's browser (A17, ADR 0031): PaddleOCR's models (v6 small,
 * and its page-rotation model) run by ONNX Runtime inside the web page. Nothing is installed:
 * the models are files of the website (`public/ocr/`, fetched by `pnpm ocr-models`), loaded the
 * first time a scan is read and kept by the browser after that.
 *
 * On the graphics chip (WebGPU) where the browser supports it through JSPI (recent Chrome and
 * Edge), about 5–6 s a page; otherwise on the processor (WebAssembly), slower. Each engine file
 * stays under the site host's 25 MiB a file (ADR 0032); the other WebGPU build doesn't.
 */
const MODELS = '/ocr/models/'

let engine: Promise<initType> | undefined

/** Whether this browser can run the graphics-chip engine. */
function graphicsChip(): boolean {
  const wasm = WebAssembly as unknown as { Suspending?: unknown }
  return typeof wasm.Suspending === 'function' && 'gpu' in navigator
}

/** The OCR models, loaded once per page visit. */
export function ocrEngine(): Promise<initType> {
  engine ??= (async () => {
    const dictionary = await fetch(`${MODELS}dic.txt`)
    if (!dictionary.ok) throw new Error('The text-reading files are missing from this site.')
    const gpu = graphicsChip()
    const ort = gpu ? await import('onnxruntime-web/jspi') : await import('onnxruntime-web/wasm')
    return init({
      ort: ort as unknown as Parameters<typeof init>[0]['ort'],
      ortOption: gpu ? { executionProviders: ['webgpu', 'wasm'] } : undefined,
      det: { input: `${MODELS}det.onnx` },
      rec: { input: `${MODELS}rec.onnx`, decodeDic: await dictionary.text() },
      docCls: { input: `${MODELS}doc_cls.onnx` },
    })
  })().catch((error: unknown) => {
    engine = undefined // try again next time
    throw error
  })
  return engine
}

/** A page picture's text, in reading order (one line of text per paragraph), and each line read,
 *  in the same order, with where it is on the page: a finding's passage is marked there. */
export async function readPage(
  image: HTMLCanvasElement,
): Promise<{ text: string; lines: PageLine[] }> {
  const result = await (await ocrEngine()).ocr(image)
  const lines = result.columns
    .flatMap((column) => column.parragraphs.flatMap((paragraph) => paragraph.src))
    .map((line) => ({ text: line.text, box: onPage(line.box, image, result.docDir) }))
  return { text: result.parragraphs.map((line) => line.text).join('\n'), lines }
}
