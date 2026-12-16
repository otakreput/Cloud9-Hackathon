import { sliceKey, type Circuit, type Season } from './data'
import type { Index, Phase, Side, SliceKey } from './types'

export const sides: Side[] = ['attack', 'defence']
export const phases: Phase[] = ['barrier_drop', 'mid_round', 'post_plant']
export const phaseName = { barrier_drop: 'Barrier drop', mid_round: 'Mid-round', post_plant: 'Post-plant' }
export const sideName = { attack: 'Attack', defence: 'Defence' }
export const count = (value: number) => value.toLocaleString('en-GB')
export const percent = (value: number) => (value * 100).toFixed(1) + '%'
export const credit = 'Fan project using aggregated GRID match data. Map and agent images: Riot Games. Not endorsed by Riot Games.'

export interface View {
  map: string
  side: Side
  scenario: Phase
  circuit: Circuit
  season: Season
  team: string
}
export type Change = (changes: Partial<View>) => void

export function readView(index: Index): View {
  const query = new URLSearchParams(location.search)
  const map = index.maps.find(m => m.id === (query.get('map') ?? 'ascent')) ?? index.maps[0]
  const team = index.teams.find(t => t.id === (query.get('team') ?? '55259'))
  return {
    map: map.id,
    team: team?.id ?? 'all',
    side: sides.find(side => side === query.get('side')) ?? 'defence',
    scenario: phases.find(p => p === query.get('scenario')) ?? 'barrier_drop',
    circuit: (query.get('circuit') ?? 'all') as Circuit,
    season: (query.get('season') ?? '2026') as Season,
  }
}

export function resolveView(view: View, available: SliceKey[], index: Index): View {
  const key = sliceKey(view.circuit, view.season)
  const selected = available.includes(key) ? key : available.includes('all_all') ? 'all_all' : available[0]
  if (!selected) throw new Error('No data for this map')
  const [circuit, season] = selected.split('_') as [Circuit, Season]
  const team = index.teams.find(row => row.id === view.team)
  return { ...view, circuit, season, team: team && (circuit === 'all' || team.circuit === circuit) ? team.id : 'all' }
}

export function viewUrl(view: View) {
  const url = new URL(location.href)
  for (const [name, value] of Object.entries(view)) url.searchParams.set(name, value)
  return url
}

export function scenarioAt(index: number) {
  return { side: sides[Math.floor(index / 3)], scenario: phases[index % 3] }
}
