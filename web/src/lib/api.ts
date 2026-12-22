import { encodeGrid, findDangerZones, projectGrid } from './grid'
import type { Callout, Projection, Scenario, Side } from './types'

const base = (import.meta.env.VITE_API_URL || 'http://localhost:8000').replace(/\/+$/, '')

interface Round {
  map: string
  side: Side
  team_id?: string
  round_seq: number
  team_score: number
  opp_score: number
  lose_streak: number
  opp_total_money: number
  opp_carried_ops: number
  n_draws: number
  players: { player_name: string; agent: string; money_pre_buy: number; player_op_rate_prior?: number }[]
}

interface Forecast {
  expected_ops: number
  p_at_least_one_op: number
}

export interface SimulationResult extends Forecast {
  scenario: Scenario
  players: {
    player_name: string
    agent: string
    op_probability: number
    top_drivers: { feature: string; shap: number }[]
  }[]
}

interface ResponseBody {
  players: SimulationResult['players']
  simulation: Forecast & {
    position_danger_grid: number[][]
    sightline_danger_grid: number[][]
  }
}

export async function simulateRound(round: Round, projection: Projection | null, callouts: Callout[], signal: AbortSignal): Promise<SimulationResult | 'fallback'> {
  const side = round.side === 'attack' ? 'attacker' : 'defender'
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(8000)])
  let body: ResponseBody
  try {
    const response = await fetch(base + '/simulate-round', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...round, side }),
      signal: requestSignal,
    })
    if (!response.ok) return 'fallback'
    body = await response.json()
  } catch {
    return 'fallback'
  }

  const { simulation, players } = body
  const probability = (p: number) => Number.isFinite(p) && p >= 0 && p <= 1
  if (!Number.isFinite(simulation.expected_ops) || simulation.expected_ops < 0 ||
      !probability(simulation.p_at_least_one_op) ||
      !Array.isArray(players) || players.length !== round.players.length ||
      !players.every(player => typeof player.player_name === 'string' && typeof player.agent === 'string' &&
        probability(player.op_probability) && Array.isArray(player.top_drivers) &&
        player.top_drivers.every(driver => typeof driver.feature === 'string' && Number.isFinite(driver.shap)))) {
    throw new Error('Invalid forecast')
  }
  // Keep only the core of the simulated danger so the heat stays compact on the map.
  const compact = 0.2
  const grid = (values: number[][]) => projectGrid(values, projection, compact)
  const position = grid(simulation.position_danger_grid)
  const nearest = (u: number, v: number) => callouts.length
    ? callouts.reduce((best, c) => Math.hypot(c.u - u, c.v - v) < Math.hypot(best.u - u, best.v - v) ? c : best).name
    : null
  return {
    players,
    expected_ops: simulation.expected_ops,
    p_at_least_one_op: simulation.p_at_least_one_op,
    scenario: {
      n: round.n_draws,
      position: encodeGrid(position),
      sightline: encodeGrid(grid(simulation.sightline_danger_grid)),
      // Danger zones are the strongest peaks of the simulated field. Their share is
      // the part of simulated danger near the peak, not an observed kill share.
      hotspots: findDangerZones(position).map(zone => ({
        ...zone, callout: nearest(zone.u, zone.v), n: round.n_draws,
      })),
    },
  }
}

const labels: Record<string, string> = {
  agent_op_rate_prior: 'Agent’s Op rate',
  player_map_side_op_rate_prior: 'Player’s Op rate by map and side',
  player_op_rate_prior: 'Player’s Op rate',
  team_map_side_op_rate_prior: 'Team’s Op rate by map and side',
  team_total_money: 'Team credits',
  money_pre_buy: 'Player credits',
  loadout_pre_buy: 'Starting loadout',
  net_worth_pre_buy: 'Loadout and credits',
  has_carried_op: 'Op carried into round',
  carried_weapon_tier: 'Saved loadout tier',
  ultimate_points: 'Ultimate points',
  round_seq: 'Round number',
  team_score: 'Team score',
  opp_score: 'Rival score',
  score_diff: 'Score difference',
  lose_streak: 'Loss streak',
  is_pistol: 'Pistol round',
  is_post_pistol: 'Round after pistol',
  is_overtime: 'Overtime',
  can_afford_op: 'Op affordability',
  team_can_drop_op: 'Teammate can afford an Op',
  teammate_max_money: 'Highest teammate credits',
  team_has_carried_op: 'Teammate saved an Op',
  team_carried_ops: 'Team’s saved Ops',
  team_loadout_pre_buy: 'Team loadout',
  opp_total_money: 'Rival credits',
  opp_loadout_pre_buy: 'Rival loadout',
  opp_carried_ops: 'Rival’s saved Ops',
  side_attacker: 'Attack side',
  side_defender: 'Defence side',
}

export function driverLabel(feature: string) {
  const key = feature.replace(/^(num|cat)__/, '')
  return labels[key] ?? (key.charAt(0).toUpperCase() + key.slice(1).replaceAll('_', ' '))
}

export interface RosterPlayer {
  player_id: string
  player_name: string
  agent: string
  player_op_rate_prior: number
}

export async function fetchTeamRoster(teamId: string, signal?: AbortSignal): Promise<RosterPlayer[] | null> {
  try {
    const reqSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(5000)]) : AbortSignal.timeout(5000)
    const response = await fetch(base + '/team-roster/' + encodeURIComponent(teamId), { signal: reqSignal })
    if (!response.ok) return null
    const body = await response.json() as { players?: RosterPlayer[] }
    return Array.isArray(body.players) ? body.players : null
  } catch {
    return null
  }
}

export type RoundState = 'eco' | 'gun' | 'ultimate-ready'

export interface SetPlayRecommendation {
  play_name: string
  utility_combo: string[]
  recommended_action: string
  expected_win_rate: number
  baseline_win_rate: number
  delta_wr: number
  score: number
  opponent_n: number
  opponent_wins: number
  baseline_n: number
  confidence: string
  threat_notes: string[]
}

export interface SetPlayResponse {
  query: { opponent_team: string; map: string; side: string; round_state: RoundState }
  same_state_baseline: { win_rate: number; rounds_observed: number }
  recommendations: SetPlayRecommendation[]
}

export async function recommendSetPlays(
  params: { opponent_team: string; map: string; side: Side; round_state: RoundState; top_k?: number },
  signal: AbortSignal,
): Promise<SetPlayResponse | 'fallback'> {
  const reqSignal = AbortSignal.any([signal, AbortSignal.timeout(8000)])
  const apiSide = params.side === 'attack' ? 'attack' : 'defense'
  try {
    const response = await fetch(base + '/recommend-setplays', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...params, side: apiSide }),
      signal: reqSignal,
    })
    if (!response.ok) return 'fallback'
    return await response.json() as SetPlayResponse
  } catch {
    return 'fallback'
  }
}
