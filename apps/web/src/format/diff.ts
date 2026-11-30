/** Comparing two versions of a record's value, line by line (what changed, as a person reads it). */

export type DiffLine = { kind: 'same' | 'del' | 'add'; text: string }

/** A value written as lines: a plain value on one line, a list or object as indented JSON. */
export function linesOf(value: unknown): string[] {
  if (value === null || value === undefined) return ['none']
  if (typeof value === 'string') return [value === '' ? '(empty)' : value]
  if (typeof value === 'object') return JSON.stringify(value, null, 2).split('\n')
  return [String(value)]
}

/** Longest-common-subsequence diff of two lists of lines (lists here are a record's, so short). */
export function lineDiff(before: string[], after: string[]): DiffLine[] {
  const rows = before.length
  const cols = after.length
  // table[i][j]: length of the longest common run of before[i..] and after[j..]
  const table: number[][] = Array.from({ length: rows + 1 }, () =>
    new Array<number>(cols + 1).fill(0),
  )
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = cols - 1; j >= 0; j--) {
      table[i][j] =
        before[i] === after[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1])
    }
  }
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < rows && j < cols) {
    if (before[i] === after[j]) {
      out.push({ kind: 'same', text: before[i] })
      i++
      j++
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      out.push({ kind: 'del', text: before[i++] })
    } else {
      out.push({ kind: 'add', text: after[j++] })
    }
  }
  while (i < rows) out.push({ kind: 'del', text: before[i++] })
  while (j < cols) out.push({ kind: 'add', text: after[j++] })
  return out
}

/** The diff with long runs of unchanged lines folded away, keeping `context` lines around changes. */
export type Folded = DiffLine | { kind: 'fold'; count: number }

export function fold(lines: DiffLine[], context = 2): Folded[] {
  const near = new Array<boolean>(lines.length).fill(false)
  lines.forEach((line, index) => {
    if (line.kind === 'same') return
    for (
      let k = Math.max(0, index - context);
      k <= Math.min(lines.length - 1, index + context);
      k++
    )
      near[k] = true
  })
  const out: Folded[] = []
  let hidden = 0
  lines.forEach((line, index) => {
    if (near[index]) {
      if (hidden) out.push({ kind: 'fold', count: hidden })
      hidden = 0
      out.push(line)
    } else hidden++
  })
  if (hidden) out.push({ kind: 'fold', count: hidden })
  return out
}
