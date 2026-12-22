import type { Grid, Projection } from './types'

export const size = 64

export function decodeGrid(encoded: Grid) {
  const raw = atob(encoded)
  if (raw.length !== size * size) throw new Error('Expected a 64×64 grid')
  return Uint8Array.from(raw, character => character.charCodeAt(0))
}

export function encodeGrid(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
}

export function normalise(values: ArrayLike<number>, cutoff = 0.05) {
  const max = Math.max(0, ...Array.from(values))
  return Float32Array.from(values, value => max && value >= cutoff * max ? value / max : 0)
}

export interface DangerZone { u: number; v: number; share: number }

// Pick up to `count` separated peaks from a 64x64 byte grid. `share` is the part of
// the total grid mass within four cells of the peak. Peaks are at least ten cells apart.
export function findDangerZones(grid: Uint8Array, count = 3): DangerZone[] {
  const left = Float64Array.from(grid)
  const total = left.reduce((sum, value) => sum + value, 0)
  const zones: DangerZone[] = []
  while (total > 0 && zones.length < count) {
    let peak = 0, at = 0
    left.forEach((value, i) => { if (value > peak) { peak = value; at = i } })
    if (peak < 0.2 * 255) break
    const x = at % size, y = Math.floor(at / size)
    let near = 0
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) {
      const distance = Math.hypot(c - x, r - y)
      if (distance <= 4) near += grid[r * size + c]
      if (distance < 10) left[r * size + c] = 0
    }
    zones.push({ u: (x + 0.5) / size, v: (y + 0.5) / size, share: Math.min(1, near / total) })
  }
  return zones
}

export function projectPoint(x: number, y: number, projection: Projection) {
  const { xMultiplier, yMultiplier, xScalarToAdd, yScalarToAdd } = projection
  return { u: y * xMultiplier + xScalarToAdd, v: x * yMultiplier + yScalarToAdd }
}

// The saved files are already in minimap space. Only transform API rasters.
export function projectGrid(grid: number[][], projection: Projection | null, cutoff = 0.05) {
  if (grid.length !== size || grid.some(row => row.length !== size || !row.every(Number.isFinite))) {
    throw new Error('Invalid simulation grid')
  }
  const values = new Float64Array(size * size)
  grid.forEach((row, r) => row.forEach((value, c) => {
    if (!projection) {
      values[r * size + c] = value
      return
    }
    const { min_x, max_x, min_y, max_y } = projection.bounds
    const x = min_x + (c + 0.5) * (max_x - min_x) / size
    const y = max_y - (r + 0.5) * (max_y - min_y) / size
    const { u, v } = projectPoint(x, y, projection)
    if (u >= 0 && u < 1 && v >= 0 && v < 1) {
      values[Math.floor(v * size) * size + Math.floor(u * size)] += value
    }
  }))
  return Uint8Array.from(normalise(values, cutoff), value => Math.round(value * 255))
}
