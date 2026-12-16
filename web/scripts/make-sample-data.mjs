// Prepare public sample aggregates from the four pipeline summaries only.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const load = name => JSON.parse(readFileSync(new URL(`../../outputs/${name}.json`, import.meta.url), 'utf8'))
const { maps } = load('stage2_spatial_danger')
const { team_map_stats: teams, agent_pick_rates_by_map: picks, top_operator_players: players,
  full_buy_win_rate_impact: fullBuy, counter_utility_impact: utility } = load('stage3_scouting_summary')
const { team_op_timing_profiles: profiles, global_timing_grids: grids } = load('op_timing_and_self_scouting')
const { global_shap_top15: drivers } = load('kaggle_stage1_results')

const output = new URL('../public/data/', import.meta.url)
const minN = 8
const sides = { attack: 'attacker', defence: 'defender' }
const phases = { barrier_drop: '0-20s', mid_round: '20-40s', post_plant: '40s+' }
const byKey = (obj, fn) => Object.fromEntries(Object.keys(obj).map(key => [key, fn(key)]))
const estimate = (value, n) => ({ value, n, est: true })
const sum = (rows, get) => rows.reduce((total, row) => total + get(row), 0)
const title = s => s[0].toUpperCase() + s.slice(1)

function write(name, value) {
  const file = new URL(name + '.json', output)
  mkdirSync(new URL('./', file), { recursive: true })
  writeFileSync(file, JSON.stringify(value) + '\n')
}

// The timing histograms are sparse frequencies. Recover the number of kills
// from the smallest nonzero frequency and check against Stage 2 below.
function encode(values) {
  assert.equal(values.length, 64 * 64)
  const max = Math.max(...values) || 1
  return Buffer.from(values.map(v => Math.round(v * 255 / max))).toString('base64')
}

function scenario(histogram, sightline) {
  const values = histogram.flat()
  const occupied = values.flatMap((weight, i) =>
    weight ? [{ x: i % 64, y: Math.floor(i / 64), weight }] : [])
  const n = occupied.length ? Math.round(1 / Math.min(...occupied.map(p => p.weight))) : 0

  // Smooth into a density field, then find separated peaks. Hotspot shares
  // use the original histogram within four cells of each peak.
  const density = Array(64 * 64).fill(0)
  for (const { x, y, weight } of occupied) {
    for (let r = Math.max(0, y - 5); r <= Math.min(63, y + 5); r++) {
      for (let c = Math.max(0, x - 5); c <= Math.min(63, x + 5); c++) {
        density[r * 64 + c] += weight * Math.exp(-((x - c) ** 2 + (y - r) ** 2) / 5)
      }
    }
  }

  const hotspots = []
  const remaining = density.slice()
  while (hotspots.length < 3) {
    const peak = Math.max(...remaining)
    if (!peak || peak < Math.max(...density) * 0.05) break
    const i = remaining.indexOf(peak)
    const x = i % 64, y = Math.floor(i / 64)
    const nearby = occupied.filter(p => Math.hypot(x - p.x, y - p.y) <= 4)
    const share = Math.min(1, sum(nearby, p => p.weight))
    if (share) hotspots.push({ callout: null, share, n, u: (x + 0.5) / 64, v: (y + 0.5) / 64 })
    for (let j = 0; j < remaining.length; j++) {
      if (Math.hypot(x - j % 64, y - Math.floor(j / 64)) < 10) remaining[j] = 0
    }
  }

  return { n, est: true, position: encode(density), sightline, hotspots }
}

// The timing data has no plant times or per-phase sightlines. The second
// and third time windows stand in for the last two phases in sample mode.
function leagueScenarios(map, side) {
  const source = maps[map][sides[side]]
  const sightline = encode(source.sightline_grid.flat())
  const windows = grids[map][sides[side]]
  const result = byKey(phases, key => scenario(windows[phases[key]], sightline))
  assert.equal(sum(Object.values(result), s => s.n), source.op_kill_count)
  return result
}

const league = byKey(maps, map => byKey(sides, side => leagueScenarios(map, side)))

// Only timings are available by team. Reuse the league grid and shares
// and expose the team's actual timing counts with the estimate flag.
function teamScenarios({ map, side, counts }) {
  const source = league[map][side === 'attacker' ? 'attack' : 'defence']
  return byKey(phases, key => {
    const n = counts[phases[key]]
    return { ...source[key], n, hotspots: source[key].hotspots.map(spot => ({ ...spot, n })) }
  })
}

// The two exact full-buy rates and their combined n determine group sizes.
const total = fullBuy.full_buy_rounds_count
const withOp = fullBuy.op_round_win_rate
const withoutOp = fullBuy.non_op_round_win_rate
const fits = (rate, n) => Math.round(rate * n) / n === rate
const groups = []
for (let n = 1; n < total; n++) {
  if (fits(withOp, n) && fits(withoutOp, total - n)) groups.push(n)
}
assert.equal(groups.length, 1, 'Expected a unique split of the full-buy counts')
const impact = {
  round_with_op: estimate(withOp, groups[0]),
  round_without_op: estimate(withoutOp, total - groups[0]),
  duel_win: estimate(0.5, 0), // No deaths while holding the Op in the summaries.
}

// A sample round curve scaled to the observed overall rate. No round
// breakdown is published yet, so all points are labelled as estimates.
function buyCurve(rate, n) {
  const half = [0, 0.06, 0.3, 0.86, 1.2, 1.4, 1.25, 1.55, 1.31, 1.6, 1.24, 1.23]
  return [...half, ...half, 1].map((weight, i) => ({
    round: i === 24 ? 'OT' : i + 1, rate: rate * weight, n, est: true,
  }))
}

// The impact summary groups all anti-Op abilities, teams and maps together.
const actions = {
  barrier_drop: [
    ['dark-cover', 'Block the opening lane with Dark Cover'],
    ['recon-bolt', 'Check the angle with Recon Bolt'],
    ['paranoia', 'Time Paranoia with the first peek'],
  ],
  mid_round: [
    ['prowler', 'Send a Prowler around the corner'],
    ['cyber-cage', 'Cover the rotation with Cyber Cage'],
    ['haunt', 'Check the next lane with Haunt'],
  ],
  post_plant: [
    ['flashpoint', 'Flashpoint before the retake'],
    ['dark-cover', 'Use Dark Cover on the long lane'],
    ['recon-bolt', 'Scan the Spike with Recon Bolt'],
  ],
}
const counters = byKey(sides, () => byKey(phases, key => actions[key].map(([ability, advice]) => ({
  ability, advice, casts: utility.top_anti_op_abilities[ability],
  win_with: estimate(utility.win_rate_with_anti_op_util, utility.rounds_with_anti_op_util),
  win_without: estimate(utility.win_rate_without_anti_op_util, utility.rounds_without_anti_op_util),
}))))

// Team names can vary across maps. Use the largest timing profile
// for the display name, keeping all aliases to match the player table.
const roster = new Map()
const aliases = new Map()
function addTeam(id, name) {
  if (!roster.has(id)) {
    roster.set(id, {
      id, name, circuit: /\bGC\b/i.test(name) ? 'gc' : 'vct', circuit_est: true, team_files: {},
    })
  }
  if (!aliases.has(name)) aliases.set(name, id)
}
for (const row of [...profiles, ...teams]) addTeam(row.team_id, row.team_name.trim())
for (const player of players) {
  if (!aliases.has(player.latest_team)) addTeam('sample-' + player.player_id, player.latest_team)
}
for (const team of roster.values()) {
  if (aliases.get(team.name) !== team.id) team.name += ' (' + team.id + ')'
}

const opPlayers = players.map(p => ({
  player_id: p.player_id, name: p.player_name, team_id: aliases.get(p.latest_team),
  rounds: p.rounds, op_rounds: p.op_rounds, op_buy_rate: p.op_rate,
  op_round_win_rate: estimate(withOp, p.op_rounds), kills_per_op_round: p.op_kills / p.op_rounds,
}))

function agentRows(map, games) {
  // Infer a common denominator compatible with all rounded pick rates.
  const rates = Object.values(picks[map])
  let n = games
  while (n < 10000 && !rates.every(p => Math.abs(Math.round(p * n) / n - p) <= 0.00005001)) n++
  return Object.entries(picks[map]).filter(([agent]) => agent !== 'unknown').map(([agent, pick_rate]) => ({
    agent: agent.replace(/[^a-z0-9]/g, ''), pick_rate, win_rate: 0.5,
    games: Math.round(n * pick_rate), est: true,
  }))
}

function mapSlice(map) {
  const rows = teams.filter(row => row.map === map)
  const games = sum(rows, row => row.games)
  const avg = key => sum(rows, row => row.games * row[key]) / games
  const attack = avg('atk_round_win_rate')
  const defence = avg('def_round_win_rate')
  const atkShare = attack / (attack + defence)
  const kills = sum(Object.values(maps[map]), row => row.op_kill_count)

  return {
    round_win: { attack: estimate(atkShare, games), defence: estimate(1 - atkShare, games) },
    agents: agentRows(map, games),
    teams: rows.map(row => ({
      team_id: row.team_id, games: row.games,
      map_win: { value: row.game_win_rate, n: row.games },
      attack_win: { value: row.atk_round_win_rate, n: row.games },
      defence_win: { value: row.def_round_win_rate, n: row.games },
      op_round_rate: { value: row.op_round_rate, n: row.games },
    })),
    op_buys_by_round: byKey(sides, side => {
      const share = maps[map][sides[side]].op_kill_count / kills
      return buyCurve(2 * share * avg('op_round_rate'), games)
    }),
    op_impact: byKey(sides, () => impact),
    op_players: opPlayers,
    scenarios: league[map],
    counter_op: counters,
  }
}

const labels = {
  num__agent_op_rate_prior: "Agent's Op rate",
  num__player_map_side_op_rate_prior: "Player's Op rate by map and side",
  num__team_total_money: 'Team credits',
}

function playerFile(player) {
  // Use the team's aggregated timings and league spots as profile
  // placeholders. The SHAP values are model-wide mean absolute values.
  const team = profiles.filter(p => p.team_id === player.team_id)
  const rows = team.length ? team : profiles
  const n = sum(rows, p => p.total_op_kills)
  const timing = {}
  for (const key of Object.values(phases)) {
    timing[key] = estimate(sum(rows, p => p.counts[key]) / n, n)
  }
  const hotspots = rows.slice(0, 3).map(row => {
    const side = row.side === 'attacker' ? 'attack' : 'defence'
    const phase = Object.keys(phases).sort((a, b) => row.counts[phases[b]] - row.counts[phases[a]])[0]
    return { map: row.map, side, ...league[row.map][side][phase].hotspots[0] }
  })
  return {
    player_id: player.player_id, name: player.name, team_id: player.team_id, est: true,
    op_buy_by_round: buyCurve(player.op_buy_rate, player.rounds), hotspots, timing,
    shap_drivers: drivers.slice(0, 3).map(({ feature, mean_abs_shap }) => ({
      feature, label: labels[feature] ?? feature, shap: mean_abs_shap,
    })),
  }
}

const mapIndex = Object.keys(maps).map(id => ({ id, name: title(id), projection: null }))
for (const { id } of mapIndex) {
  write('maps/' + id, { map: id, slices: { all_all: mapSlice(id) } })
}

for (const team of roster.values()) {
  const entries = {}
  const op_players = opPlayers.filter(player => player.team_id === team.id)
  for (const row of profiles) {
    if (row.team_id !== team.id || row.total_op_kills < minN) continue
    const side = row.side === 'attacker' ? 'attack' : 'defence'
    team.team_files[row.map] ??= []
    team.team_files[row.map].push(side)
    entries[row.map] ??= { slices: { all_all: { scenarios: {}, op_players } } }
    entries[row.map].slices.all_all.scenarios[side] = teamScenarios(row)
  }
  if (Object.keys(entries).length) write('teams/' + team.id, { team_id: team.id, maps: entries })
}

const playerIndex = opPlayers.map(player => {
  const has_profile = player.op_rounds >= 25
  if (has_profile) write('players/' + player.player_id, playerFile(player))
  return { id: player.player_id, name: player.name, team_id: player.team_id, has_profile }
})
write('index', {
  generated_at: new Date().toISOString(), sample: true, min_n: minN, slices: ['all_all'],
  maps: mapIndex, teams: [...roster.values()].sort((a, b) => a.name.localeCompare(b.name, 'en')),
  players: playerIndex,
})
console.log(`Sample data: ${mapIndex.length} maps, ${roster.size} teams, ${playerIndex.length} players`)

