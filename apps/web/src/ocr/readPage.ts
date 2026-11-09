import { init, type initType } from 'esearch-ocr'
import * as ort from 'onnxruntime-web/webgpu'

/**
 * Reading a scanned page in the admin's browser (A17, ADR 0031): PaddleOCR's models (v6 small,
 * and its page-rotation model) run by ONNX Runtime inside the web page. Nothing is installed:
 * the models are files of the website (`public/ocr/`, fetched by `pnpm ocr-models`), loaded the
 * first time a scan is read and kept by the browser after that.
 */
const MODELS = '/ocr/models/'

let engine: Promise<initType> | undefined

/** The OCR models, loaded once per page visit. */
export function ocrEngine(): Promise<initType> {
  engine ??= (async () => {
    const dictionary = await fetch(`${MODELS}dic.txt`)
    if (!dictionary.ok) throw new Error('The text-reading files are missing from this site.')
    return init({
      ort: ort as unknown as Parameters<typeof init>[0]['ort'],
      ortOption: { executionProviders: ['webgpu', 'wasm'] },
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

/** A page picture's text, in reading order: one line of text per paragraph line. */
export async function readPage(image: HTMLImageElement | HTMLCanvasElement | ImageData) {
  const result = await (await ocrEngine()).ocr(image)
  return result.parragraphs.map((line) => line.text).join('\n')
}
