import type { MapSlice, Phase, Scenario, Side, Stat } from './types'
import { count, credit, percent, phaseName, sideName } from './view'

export interface ExportInfo {
  map: string
  side: Side
  phase: Phase
  opponent: string
  source: string
  slice: MapSlice
  scenario: Scenario
  minN: number
  sample: boolean
  simulation: boolean
  filters: string
  result?: { expected_ops: number; p_at_least_one_op: number }
}

const muted = '#ACB6C6'
const warn = '#E8C26A'
const red = '#F0454B'
const ink = '#E8EAEE'

// Use the rendered heatmap for both formats, even when the live simulator is active.
function drawView(view: ExportInfo, title: string) {
  const map = document.querySelector<HTMLCanvasElement>('#scout-map')
  if (!map?.dataset.rendered) throw new Error('Wait for the map to load before exporting.')
  const { side, phase, scenario, slice, minN, result } = view
  const page = document.createElement('canvas')
  page.width = 2520
  page.height = 1782
  const ctx = page.getContext('2d')!
  ctx.scale(2, 2)
  function box(x: number, y: number, w: number, h: number, color: string | CanvasGradient) {
    ctx.fillStyle = color
    ctx.fillRect(x, y, w, h)
  }
  function text(value: string, x: number, y: number, width: number, size = 18, color = ink, bold = false) {
    ctx.fillStyle = color
    ctx.font = `${bold ? 700 : 500} ${size}px ${size >= 24 ? '"Barlow Condensed"' : 'Barlow'}, sans-serif`
    ctx.fillText(value, x, y, width)
  }
  function sampleLabel({ n, est }: { n: number; est?: boolean }) {
    return [`n=${count(n)}`, est && 'est.', n < minN && 'low sample'].filter(Boolean).join(' · ')
  }
  function stat(label: string, value: string, sample: Stat | Scenario, y: number) {
    box(702, y + 15, 490, 1, '#303745')
    text(label, 702, y, 210)
    text(value, 924, y, 84, 27, ink, true)
    text(sampleLabel(sample), 1020, y, 175, 16, sample.n < minN ? warn : muted)
  }

  box(0, 0, 1260, 891, '#13161C')
  box(0, 0, 1260, 68, '#1A1E26')
  ctx.save()
  ctx.translate(50, 34)
  ctx.rotate(Math.PI / 4)
  box(-9, -9, 18, 18, red)
  ctx.restore()
  text('Operator Scout', 77, 43, 162, 26, ink, true)
  text(title, 250, 41, 285, 19, muted)
  ctx.textAlign = 'right'
  text(view.filters, 1220, 41, 650, 18, muted)
  ctx.textAlign = 'left'

  const mode = view.simulation ? 'Simulation' : phaseName[phase]
  text(view.map, 40, 133, 256, 48, ink, true)
  text(`${sideName[side]}  /  ${mode}`, 315, 129, 320, 26, ink, true)
  text(`Opponent   ${view.opponent}`, 40, 167, 595, 20)
  if (view.source !== view.opponent) text(view.source, 40, 196, 590, 17, muted)
  ctx.drawImage(map, 58, 207, 558, 558)
  const gradient = ctx.createLinearGradient(90, 0, 271, 0)
  const colors = ['#6B1D6E', '#C8405C', '#F2913A', '#FDE68A']
  colors.forEach((c, i) => gradient.addColorStop(i / 3, c))
  text('Low', 40, 796, 41, 17, muted)
  box(90, 785, 181, 9, gradient)
  text('High', 284, 796, 45, 17, muted)
  const unit = view.simulation ? 'Draws' : 'Op kills'
  text(unit + '  ' + sampleLabel(scenario), 350, 796, 285, 18, scenario.n < minN ? warn : ink, true)

  box(672, 100, 548, 715, '#1A1E26')
  const impact = slice.op_impact[side]
  const metric = (label: string, data: Stat, y: number) =>
    stat(label, data.n ? percent(data.value) : '—', data, y)
  text(result ? 'Round simulation' : 'League win rates', 702, 149, 475, 32, ink, true)
  if (result) {
    stat('Expected Ops', result.expected_ops.toFixed(2), scenario, 202)
    stat('At least one Op', percent(result.p_at_least_one_op), scenario, 253)
  } else {
    metric(`${sideName[side]} rounds`, slice.round_win[side], 202)
    metric('Operator duels', impact.duel_win, 253)
  }
  metric('Full-buy wins with Op', impact.round_with_op, 304)
  metric('Full-buy wins without Op', impact.round_without_op, 355)

  const advice = slice.counter_op[side][phase].slice(0, 3)
  const pooled = advice.length > 0 && advice.every(item => item.casts !== undefined)
  function evidence(item: typeof advice[number], y: number) {
    function rate(label: string, s: Stat, x: number) {
      const value = s.n ? percent(s.value) : '—'
      text(`${label} ${value}  ${sampleLabel(s)}`, x, y, 225, 16, s.n < minN ? warn : muted)
    }
    rate('With', item.win_with, 722)
    rate('Without', item.win_without, 964)
  }

  text(`Counter-Op  /  ${phaseName[phase]}`, 702, 430, 475, 32, ink, true)
  if (!advice.length) text('No advice for this scenario yet.', 702, 485, 475, 18, muted)
  advice.forEach((item, i) => {
    const y = 479 + (pooled ? 78 : 108) * i
    box(702, y - 19, 3, 55, red)
    text(item.advice, 722, y, 466, 21, ink, true)
    if (pooled && item.casts !== undefined) {
      text('Casts across all matches  ' + sampleLabel({ n: item.casts }), 722, y + 27, 466, 16, item.casts < minN ? warn : muted)
    } else {
      evidence(item, y + 28)
    }
  })
  // The sample pools all utility across abilities.
  if (pooled) {
    text('Round wins vs an Op, all utility', 722, 735, 465, 20, ink, true)
    evidence(advice[0], 765)
  }

  box(40, 835, 1180, 1, '#303745')
  text(credit, 40, 869, 802, 15, muted)
  if (view.sample) text('Sample data, positions not aligned', 900, 869, 321, 17, warn, true)
  return page
}

// A single A4 image page. Use byte offsets so binary JPEG data cannot shift the PDF index.
function pdf(jpeg: Blob, { width, height }: HTMLCanvasElement) {
  const draw = 'q 842 0 0 595 0 0 cm /View Do Q\n'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /XObject << /View 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${draw.length} >>\nstream\n${draw}endstream`,
    new Blob([`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.size} >>\nstream\n`, jpeg, '\nendstream']),
  ]
  const parts = [new Blob(['%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'])]
  let offset = parts[0].size
  const xref = ['xref', `0 ${objects.length + 1}`, '0000000000 65535 f ']
  objects.forEach((body, index) => {
    xref.push(`${String(offset).padStart(10, '0')} 00000 n `)
    const part = new Blob([`${index + 1} 0 obj\n`, body, '\nendobj\n'])
    parts.push(part)
    offset += part.size
  })
  const trailer = `\ntrailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`
  return new Blob([...parts, xref.join('\n'), trailer], { type: 'application/pdf' })
}

async function inlineFile(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(3500) })
  if (!response.ok) throw new Error('An export asset is unavailable.')
  const blob = await response.blob()
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

// SVG images cannot request external resources. Embed only the fonts this view loaded.
async function embeddedFonts(url: string) {
  const css = await (await fetch(url, { signal: AbortSignal.timeout(2500) })).text()
  const faces = css.match(/@font-face\s*\{[^}]+\}/g) ?? []
  const rules = await Promise.all(faces.map(async face => {
    const src = face.match(/url\(['"]?(https:\/\/fonts\.gstatic\.com\/[^'")]+)/)?.[1]
    if (!src || (!face.includes('U+0000-00FF') && !performance.getEntriesByName(src).length)) return ''
    return face.replace(src, await inlineFile(src))
  }))
  return rules.join('\n')
}

async function snapshot() {
  const root = document.getElementById('root')!
  if (!root.querySelector('#scout-map[data-rendered]')) throw new Error('Wait for the map to load.')
  const clone = root.cloneNode(true) as HTMLElement
  const width = window.innerWidth
  const height = window.innerHeight
  const css = Array.from(document.styleSheets, async sheet => {
    if (sheet.href?.startsWith('https://fonts.googleapis.com/')) return embeddedFonts(sheet.href).catch(() => '')
    if (!sheet.href) return sheet.ownerNode?.textContent
    if (new URL(sheet.href).origin !== location.origin) return ''
    return (await fetch(sheet.href, { signal: AbortSignal.timeout(3500) })).text()
  })

  // Scroll offsets, form state and canvas pixels are not serialised by cloneNode.
  const copies = clone.querySelectorAll<HTMLElement>('*')
  root.querySelectorAll<HTMLElement>('*').forEach((el, i) => {
    const copy = copies[i]
    if (el.scrollTop || el.scrollLeft) {
      for (const child of Array.from(copy.children)) {
        if (!(child instanceof HTMLElement)) continue
        const pinned = child.classList.contains('panel-heading') && window.innerWidth > 1000
        const scroll = pinned ? Math.min(el.scrollTop, 18) : el.scrollTop
        child.style.translate = `${-el.scrollLeft}px ${-scroll}px`
      }
      const header = copy.querySelector<HTMLElement>(':scope > table > thead')
      if (header) header.style.translate = `0 ${el.scrollTop}px`
    }
    if (el instanceof HTMLCanvasElement) {
      const pixels = document.createElement('canvas')
      pixels.width = el.clientWidth
      pixels.height = el.clientHeight
      pixels.getContext('2d')!.drawImage(el, 0, 0, pixels.width, pixels.height)
      copy.style.background = `url(${pixels.toDataURL()}) center / cover`
    }
    if (el instanceof HTMLInputElement) {
      copy.setAttribute('value', el.value)
      copy.toggleAttribute('checked', el.checked)
    }
  })
  clone.style.translate = `${-window.scrollX}px ${-window.scrollY}px`
  clone.querySelectorAll('[data-no-export], .downloads').forEach(el => el.remove())
  const images = Array.from(clone.querySelectorAll('img'), async img => { img.src = await inlineFile(img.src) })
  const tabs = Array.from(clone.querySelectorAll<HTMLElement>('.rail-track button'), async tab => {
    const src = tab.style.backgroundImage.match(/url\("([^"]+)"\)/)?.[1]
    if (src) tab.style.backgroundImage = `url(${await inlineFile(src)})`
  })
  const body = document.createElement('body')
  const style = document.createElement('style')
  body.style.background = 'var(--bg)'
  body.append(style, clone)
  const [rules] = await Promise.all([Promise.all(css), ...images, ...tabs])
  style.textContent = rules.join('\n') + '\n* { scrollbar-width: none !important; }'
  const html = new XMLSerializer().serializeToString(body)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%">${html}</foreignObject></svg>`
  const image = new Image()
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(image, 0, 0)
  if (!ctx.getImageData(0, 0, 1, 1).data[3]) throw new Error('Snapshot unsupported.')
  return canvas
}

export async function exportView(format: 'png' | 'pdf', info: ExportInfo) {
  const report = format === 'pdf'
  const page = report ? drawView(info, 'Scout report') : await snapshot().catch(() => drawView(info, 'Map view'))
  const image = await new Promise<Blob>((resolve, reject) => {
    page.toBlob(file => file ? resolve(file) : reject(new Error('Could not export the map.')),
      report ? 'image/jpeg' : 'image/png', 0.95)
  })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(report ? pdf(image, page) : image)
  const mode = info.simulation ? 'simulation' : info.phase
  link.download = `${report ? 'scout-report' : 'operator-scout'}-${info.map.toLowerCase()}-${info.side}-${mode}.${format}`
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30_000)
}
