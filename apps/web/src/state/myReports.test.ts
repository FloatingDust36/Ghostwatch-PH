import { describe, expect, it } from 'vitest'
import { myReports, rememberReport } from './myReports'

function memory(): Storage {
  const items = new Map<string, string>()
  return {
    get length() {
      return items.size
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (i) => [...items.keys()][i] ?? null,
    removeItem: (key) => void items.delete(key),
    setItem: (key, value) => void items.set(key, value),
  }
}

describe('My reports, kept on this device', () => {
  it('remembers codes newest first, once each', () => {
    const storage = memory()
    expect(myReports(storage)).toEqual([])
    rememberReport('GW-7KQ4M-2XP9D', storage)
    rememberReport('GW-0A1B2-C3D4E', storage)
    rememberReport('GW-7KQ4M-2XP9D', storage)
    expect(myReports(storage).map((r) => r.code)).toEqual(['GW-7KQ4M-2XP9D', 'GW-0A1B2-C3D4E'])
  })

  it('shrugs off a damaged or foreign value', () => {
    const storage = memory()
    storage.setItem('gw-my-reports', '{not json')
    expect(myReports(storage)).toEqual([])
    storage.setItem('gw-my-reports', JSON.stringify([{ code: 1 }, { code: 'GW-7KQ4M-2XP9D' }]))
    expect(myReports(storage)).toEqual([])
  })
})
