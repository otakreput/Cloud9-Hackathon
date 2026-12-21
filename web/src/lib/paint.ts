import { decodeGrid, normalise, size } from './grid'
import type { Layer, Scenario } from './types'

const colours = [[107, 29, 110], [200, 64, 92], [242, 145, 58], [253, 230, 138]]
const utilColours = [[14, 90, 115], [34, 184, 207], [153, 233, 242]]

function raster(values: Float32Array, mode: 'op' | 'rays' | 'utility') {
  const tile = document.createElement('canvas')
  tile.width = tile.height = size
  const ctx = tile.getContext('2d')!
  const pixels = ctx.createImageData(size, size)
  const ramp = mode === 'utility' ? utilColours : colours
  values.forEach((value, i) => {
    if (!value) return
    if (mode === 'rays') {
      pixels.data.set([255, 241, 204, 120 * value], i * 4)
    } else {
      const position = Math.pow(value, 0.72) * (ramp.length - 1)
      const first = Math.min(Math.floor(position), ramp.length - 2)
      const rgb = ramp[first].map((base, j) => base + (ramp[first + 1][j] - base) * (position - first))
      pixels.data.set([...rgb, 255 * Math.min(1, value * (mode === 'utility' ? 3.2 : 4))], i * 4)
    }
  })
  ctx.putImageData(pixels, 0, 0)
  return tile
}

// Infer the strongest direction of the aggregate sightline field around each peak.
// These are density traces, not individual events.
function traceSightlines(ctx: CanvasRenderingContext2D, field: Float32Array, scenario: Scenario) {
  const width = ctx.canvas.width
  for (const spot of scenario.hotspots) {
    const x = spot.u * size, y = spot.v * size
    let peak = 0, endX = x, endY = y
    for (let a = 0; a < 2 * Math.PI; a += Math.PI / 60) {
      let score = 0
      for (let d = 1; d < 19; d++) {
        const u = x + Math.cos(a) * d, v = y + Math.sin(a) * d
        if (u < 0 || u >= size || v < 0 || v >= size) break
        const weight = field[Math.floor(v) * size + Math.floor(u)]
        score += weight - 0.08
        if (d >= 7 && weight && score > peak) {
          peak = score
          endX = u
          endY = v
        }
      }
    }
    if (!peak) continue
    const gradient = ctx.createLinearGradient(x, y, endX, endY)
    gradient.addColorStop(0, '#fff1cc')
    gradient.addColorStop(0.68, '#fff1ccbe')
    gradient.addColorStop(1, '#fff1cc22')
    ctx.strokeStyle = gradient
    ctx.lineWidth = 1.6 * size / (width / 2)
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(endX, endY)
    ctx.stroke()
  }
}

export function paintMap(canvas: HTMLCanvasElement, image: HTMLImageElement, scenario: Scenario, low: boolean, small: boolean, layer: Layer = 'op') {
  const ctx = canvas.getContext('2d')!
  const width = canvas.width
  ctx.clearRect(0, 0, width, width)
  ctx.save()
  ctx.globalAlpha = small ? 0.78 : 0.91
  ctx.filter = 'saturate(0.6)'
  ctx.drawImage(image, 0, 0, width, width)
  ctx.filter = 'none'
  ctx.imageSmoothingQuality = 'high'
  const showUtil = (layer === 'utility' || layer === 'both') && !!scenario.utility
  const showOp = layer === 'op' || layer === 'both' || !scenario.utility
  if (showUtil && scenario.utility) {
    ctx.globalAlpha = layer === 'both' ? 0.65 : 0.92
    ctx.drawImage(raster(normalise(decodeGrid(scenario.utility)), 'utility'), 0, 0, width, width)
  }
  if (showOp) {
    ctx.globalAlpha = low ? 0.5 : 1
    ctx.drawImage(raster(normalise(decodeGrid(scenario.position)), 'op'), 0, 0, width, width)
    if (!small) {
      const sight = normalise(decodeGrid(scenario.sightline))
      ctx.drawImage(raster(sight, 'rays'), 0, 0, width, width)
      ctx.scale(width / size, width / size)
      traceSightlines(ctx, sight, scenario)
    }
  }
  ctx.restore()
}
