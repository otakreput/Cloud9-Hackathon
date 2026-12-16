import { expect, test, vi } from 'vitest'
import { decodeGrid, encodeGrid, normalise, projectGrid, projectPoint } from './grid'
import { loadIndex, loadMap, sliceKey } from './data'

test('decodes exactly 4096 bytes in row-major order', () => {
  const bytes = Uint8Array.from({ length: 4096 }, (_, i) => i % 256)
  expect(decodeGrid(encodeGrid(bytes))).toEqual(bytes)
  expect(() => decodeGrid('AA==')).toThrow(/64/)
})

test('normalises, retaining 5% and cutting off smaller cells', () => {
  expect(normalise([4, 5, 100])).toEqual(new Float32Array([0, 0.05, 1]))
  expect(normalise([0, 0])).toEqual(new Float32Array(2))
})

test('projects north-up cell centres into swapped minimap axes', () => {
  const projection = {
    bounds: { min_x: 0, max_x: 64, min_y: 0, max_y: 64 },
    xScalarToAdd: 0, yScalarToAdd: 1, xMultiplier: 1/64, yMultiplier: -1/64,
  }
  const { u, v } = projectPoint(20, 18, projection)
  expect([u * 1024, v * 1024]).toEqual([288, 704])
  const grid = Array.from({ length: 64 }, () => Array(64).fill(0))
  grid[4][7] = 0.1
  expect(projectGrid(grid, projection)[56 * 64 + 59]).toBe(255)
  expect(projectGrid(grid, null)[4 * 64 + 7]).toBe(255)
})

test('builds the circuit and season key', () => {
  expect(sliceKey('gc', '2025')).toBe('gc_2025')
  expect(sliceKey('all', 'all')).toBe('all_all')
})

test('shares concurrent fetches, loads maps on demand and allows retries', async () => {
  const fetcher = vi.fn().mockRejectedValueOnce(new Error('offline'))
    .mockImplementation(() => Promise.resolve(Response.json({})))
  vi.stubGlobal('fetch', fetcher)
  try {
    await expect(loadIndex()).rejects.toThrow('offline')
    await Promise.all([loadIndex(), loadIndex()])
    expect(fetcher).toHaveBeenCalledTimes(2)
    await Promise.all([loadMap('ascent'), loadMap('ascent'), loadMap('bind')])
    expect(fetcher).toHaveBeenCalledTimes(4)
  } finally {
    vi.unstubAllGlobals()
  }
})
