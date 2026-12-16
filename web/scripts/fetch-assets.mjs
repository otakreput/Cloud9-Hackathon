import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { chromium } from '@playwright/test'

const repo = resolve(import.meta.dirname, '../..')
const localMaps = resolve(repo, '../VALO data/viz/maps')
const assets = join(repo, 'web/public/assets')
const summary = JSON.parse(await readFile(join(repo, 'outputs/stage3_scouting_summary.json'), 'utf8'))
const mapIds = Object.keys(summary.agent_pick_rates_by_map)
const id = name => name.toLowerCase().replace(/[^a-z0-9]/g, '')

async function request(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(25_000) })
  if (!response.ok) throw new Error(`${response.status} for ${url}`)
  return response
}

async function catalog(kind) {
  const response = await request(`https://valorant-api.com/v1/${kind}`)
  return (await response.json()).data
}

async function image(url) {
  if (new URL(url).origin !== 'https://media.valorant-api.com') throw new Error(`Unknown image origin: ${url}`)
  const data = Buffer.from(await (await request(url)).arrayBuffer())
  if (data.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error(`Invalid PNG: ${url}`)
  return data
}

async function saveMap(mapId) {
  const map = maps.find(entry => id(entry.displayName) === mapId)
  if (!map) throw new Error(`Missing map: ${mapId}`)

  // A fresh clone may not have the local minimap folder.
  const file = `${mapId}.png`
  const minimap = await readFile(join(localMaps, file)).catch(error => {
    if (error.code === 'ENOENT') return image(map.displayIcon)
    throw error
  })
  await writeFile(join(assets, 'maps', file), minimap)
  await writeFile(join(assets, 'tabs', file), await image(map.listViewIcon))
}

// The API's original 1024px portraits are much larger than table cells.
async function saveAgent(agent, page) {
  const file = join(assets, 'agents', `${id(agent.displayName)}.png`)
  const png = await image(agent.displayIcon)
  if (!page) return writeFile(file, png)
  const icon = await page.evaluate(async src => {
    const img = new globalThis.Image()
    img.src = src
    await img.decode()
    const canvas = globalThis.document.createElement('canvas')
    canvas.width = canvas.height = 96
    const ctx = canvas.getContext('2d')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, 96, 96)
    return canvas.toDataURL('image/png').split(',')[1]
  }, `data:image/png;base64,${png.toString('base64')}`)
  await writeFile(file, Buffer.from(icon, 'base64'))
}

async function inBatches(entries, save) {
  for (let i = 0; i < entries.length; i += 4) {
    await Promise.all(entries.slice(i, i + 4).map(save))
  }
}

const [maps, agents] = await Promise.all([catalog('maps'), catalog('agents')])
const playable = agents.filter(agent => agent.isPlayableCharacter)
for (const dir of ['maps', 'tabs', 'agents']) await mkdir(join(assets, dir), { recursive: true })
await inBatches(mapIds, saveMap)
const browser = await chromium.launch().catch(() => {
  console.warn('Playwright Chromium unavailable. Keeping full-size agent icons.')
})
try {
  const page = await browser?.newPage()
  await inBatches(playable, agent => saveAgent(agent, page))
} finally {
  await browser?.close()
}
console.log(`Saved ${mapIds.length} minimaps, ${mapIds.length} map tabs and ${playable.length} agent portraits.`)
