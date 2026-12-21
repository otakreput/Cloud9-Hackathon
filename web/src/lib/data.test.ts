import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import type { Index, MapFile, PlayerFile, Scenario, TeamFile } from './types'
import { decodeGrid } from './grid'
import { phases, sides } from './view'

const read = <T>(path: string): T => JSON.parse(readFileSync('public/data/' + path + '.json', 'utf8'))

function checkScenario(scenario: Scenario) {
  expect(decodeGrid(scenario.position)).toHaveLength(4096)
  expect(decodeGrid(scenario.sightline)).toHaveLength(4096)
  expect(scenario.n).toBeGreaterThanOrEqual(0)
  for (const { u, v, share } of scenario.hotspots) {
    expect([u,v,share].every(value => value >= 0 && value <= 1)).toBe(true)
  }
}

test('published maps, opponents and player profiles agree with the index', () => {
  const index = read<Index>('index')
  expect(index.maps.length).toBeGreaterThan(0)
  for (const {id} of index.maps) {
    const file = read<MapFile>('maps/' + id)
    expect(file.map).toBe(id)
    expect(index.slices.some(key => !!file.slices[key])).toBe(true)
    for (const slice of Object.values(file.slices)) {
      for (const side of sides) {
        for (const phase of phases) checkScenario(slice.scenarios[side][phase])
        expect(slice.op_buys_by_round[side]).toHaveLength(25)
      }
    }
  }
  for (const team of index.teams) {
    if (!Object.keys(team.team_files).length) continue
    const file = read<TeamFile>('teams/' + team.id)
    expect(file.team_id).toBe(team.id)
    for (const [map, available] of Object.entries(team.team_files)) {
      const slices = Object.values(file.maps[map].slices)
      for (const side of available) {
        const scenarios = slices.flatMap(slice => slice.scenarios[side] ?? [])
        expect(scenarios.length).toBeGreaterThan(0)
        for (const group of scenarios) {
          for (const phase of phases) checkScenario(group[phase])
        }
      }
    }
  }
  for (const p of index.players.filter(p => p.has_profile)) {
    expect(read<PlayerFile>('players/' + p.id).player_id).toBe(p.id)
  }
}, 30000)
