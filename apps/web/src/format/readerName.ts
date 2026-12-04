/** "gpt-oss-120b" from "groq/openai/gpt-oss-120b". */
export function readerName(reader: string | null): string {
  return reader ? (reader.split('/').at(-1) ?? reader).replace(/:free$/, '') : 'a free AI model'
}
