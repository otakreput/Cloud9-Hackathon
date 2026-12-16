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

export function normalise(values: ArrayLike<number>) {
  const max = Math.max(0, ...Array.from(values))
  return Float32Array.from(values, value => max && value >= 0.05 * max ? value / max : 0)
}

export function projectPoint(x: number, y: number, projection: Projection) {
  const { xMultiplier, yMultiplier, xScalarToAdd, yScalarToAdd } = projection
  return { u: y * xMultiplier + xScalarToAdd, v: x * yMultiplier + yScalarToAdd }
}

// The saved files are already in minimap space. Only transform API rasters.
export function projectGrid(grid: number[][], projection: Projection | null) {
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
  return Uint8Array.from(normalise(values), value => Math.round(value * 255))
}
