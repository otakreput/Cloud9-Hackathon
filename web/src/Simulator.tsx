import { useEffect, useRef, useState, type FormEvent } from 'react'
import { fetchTeamRoster, simulateRound, driverLabel, type SimulationResult } from './lib/api'
import type { Index, Side } from './lib/types'
import { count, percent, sideName } from './lib/view'
import './simulator.css'

interface Props {
  map: Index['maps'][number]
  side: Side
  team?: Index['teams'][number]
  teams: Index['teams']
  spot?: number
  onSpot: (spot: number) => void
  onResult: (result: SimulationResult | 'fallback' | null) => void
}

// Editable example from outputs/README.md. Names are placeholders, not a team's roster.
const defaultAgents = ['jett', 'omen', 'sova', 'killjoy', 'kay/o']

const ALL_AGENTS = [
  'astra', 'breach', 'brimstone', 'chamber', 'clove', 'cypher', 'deadlock',
  'fade', 'gekko', 'harbor', 'hush', 'iso', 'jett', 'kay/o', 'killjoy', 'miks',
  'neon', 'omen', 'phoenix', 'raze', 'reyna', 'sage', 'skye', 'sova', 'tejo',
  'veto', 'viper', 'vyse', 'waylay', 'yoru',
]

const agentLabel = (id: string) => id === 'kay/o' ? 'KAY/O' : id.charAt(0).toUpperCase() + id.slice(1)
const agentIcon = (id: string) => '/assets/agents/' + id.toLowerCase().replace(/[^a-z0-9]/g, '') + '.png'

interface Preset {
  id: string
  label: string
  round: number
  streak: number
  score: number
  rival: number
  credits: number[]
  rivalCredits: number
}

const PRESETS: Preset[] = [
  { id: 'pistol', label: 'Pistol', round: 1, streak: 0, score: 0, rival: 0, credits: [800, 800, 800, 800, 800], rivalCredits: 4000 },
  { id: 'eco', label: 'Eco', round: 4, streak: 2, score: 1, rival: 2, credits: [2000, 2000, 2000, 2000, 2000], rivalCredits: 20000 },
  { id: 'half', label: 'Half-buy', round: 5, streak: 1, score: 2, rival: 2, credits: [3300, 3300, 3300, 3300, 3300], rivalCredits: 20000 },
  { id: 'full', label: 'Full buy', round: 7, streak: 0, score: 3, rival: 3, credits: [5200, 5200, 5200, 5200, 5200], rivalCredits: 22000 },
  { id: 'ot', label: 'OT', round: 25, streak: 0, score: 12, rival: 12, credits: [5000, 5000, 5000, 5000, 5000], rivalCredits: 25000 },
]

function Results({ result, edit, spot, onSpot }: {
  result: SimulationResult; edit: () => void; spot?: number; onSpot: (spot: number) => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [])
  const zones = result.scenario.hotspots
  return <div>
    <div className="flex items-center justify-between">
      <h3 ref={heading} tabIndex={-1}>Round forecast</h3>
      <button type="button" onClick={edit}>Edit round</button>
    </div>
    <div className="sim-totals">
      <p>Expected Ops<strong>{result.expected_ops.toFixed(2)}</strong></p>
      <p>At least one Op<strong>{percent(result.p_at_least_one_op)}</strong></p>
    </div>
    <p>n {count(result.scenario.n)} simulated rounds</p>
    {result.expected_ops < 0.05 && <p className="sim-status" role="status">
      <strong>No Op threat predicted</strong>Too little economy for an Operator in this round. Try <b>Full buy</b> or <b>OT</b> to see simulated danger on the map.
    </p>}
    {zones.length > 0 && <section className="sim-zones" aria-label="Danger zones">
      <h3 className="mt-5">Danger zones</h3>
      <p>Where the simulated Op is most likely to hold. Click a zone or its marker on the map.</p>
      {zones.map((zone, i) => <button key={i} type="button" className={'action' + (spot === i ? ' selected' : '')}
        aria-pressed={spot === i} onClick={() => onSpot(i)}>
        <strong>{zone.callout ?? 'Zone'}</strong>
        <span>{percent(zone.share)} of simulated danger</span>
      </button>)}
    </section>}
    <h3 className="mt-5">Op probability by player</h3>
    <p>Factors that raise or lower the prediction</p>
    {result.players.map((player, i) => <section className="sim-player" key={i}>
      <h4>
        <span className="truncate flex items-center gap-1.5">
          <img src={agentIcon(player.agent)} alt="" width="20" height="20" style={{ borderRadius: 3, background: 'var(--panel2)', flexShrink: 0 }}/>
          {player.player_name} <small>{agentLabel(player.agent)}</small>
        </span>
        <strong>{percent(player.op_probability)}</strong>
      </h4>
      <div className="sim-meter"><i style={{ width: percent(player.op_probability) }}/></div>
      <ul>
        {player.top_drivers.map(({ feature, shap }) =>
          <li key={feature}>
            <span className="sr-only">{shap > 0 ? 'Raises' : shap < 0 ? 'Lowers' : 'Neutral'}</span>
            <span aria-hidden="true">{shap > 0 ? '↑' : shap < 0 ? '↓' : '–'}</span>
            {driverLabel(feature)}
          </li>)}
      </ul>
    </section>)}
  </div>
}

export function Simulator({ map, side, team, teams, spot, onSpot, onResult }: Props) {
  const [size, setSize] = useState(5)
  const [selectedTeamId, setSelectedTeamId] = useState<string>(team?.id ?? '')
  const [activePreset, setActivePreset] = useState<string>('pistol')
  const [roundVals, setRoundVals] = useState({ round: 1, streak: 0, score: 0, rival: 0, rivalCredits: 4000 })
  const [roster, setRoster] = useState(() => defaultAgents.map((agent, i) => ({
    name: 'Player ' + (i + 1), agent, money: 800, prior: undefined as number | undefined,
  })))
  const [rosterNote, setRosterNote] = useState('')
  const [result, setResult] = useState<SimulationResult | 'fallback' | null>(null)
  const [pending, setPending] = useState(false)
  const [invalid, setInvalid] = useState(false)
  const active = useRef<AbortController | null>(null)
  const round = useRef<HTMLInputElement>(null)
  useEffect(() => () => active.current?.abort(), [])

  const selectedTeam = teams.find(t => t.id === selectedTeamId)

  // Auto-load the initial team roster when opening Simulator with a team pre-selected from the header
  useEffect(() => {
    const initialId = team?.id
    if (!initialId) return
    const controller = new AbortController()
    fetchTeamRoster(initialId, controller.signal).then(fetched => {
      if (controller.signal.aborted) return
      if (!fetched?.length) {
        setRosterNote('Roster unavailable (start FastAPI server).')
        return
      }
      setRoster(fetched.slice(0, 5).map((p, i) => ({
        name: p.player_name,
        agent: p.agent.toLowerCase() === 'kayo' ? 'kay/o' : p.agent.toLowerCase(),
        money: PRESETS[0].credits[i] ?? 800,
        prior: p.player_op_rate_prior,
      })))
      setSize(Math.min(5, fetched.length))
      setRosterNote(`Loaded ${team.name}`)
    })
    return () => controller.abort()
  }, [team?.id, team?.name])

  async function selectTeam(teamId: string) {
    setSelectedTeamId(teamId)
    if (!teamId) {
      setRoster(defaultAgents.map((agent, i) => ({
        name: 'Player ' + (i + 1), agent, money: roster[i]?.money ?? 800, prior: undefined,
      })))
      setSize(5)
      setRosterNote('')
      return
    }
    setRosterNote('Loading roster…')
    const fetched = await fetchTeamRoster(teamId)
    if (!fetched?.length) {
      setRosterNote('Roster unavailable (start FastAPI server).')
      return
    }
    const tName = teams.find(t => t.id === teamId)?.name ?? 'Team'
    setRoster(fetched.slice(0, 5).map((p, i) => ({
      name: p.player_name,
      agent: p.agent.toLowerCase() === 'kayo' ? 'kay/o' : p.agent.toLowerCase(),
      money: roster[i]?.money ?? 800,
      prior: p.player_op_rate_prior,
    })))
    setSize(Math.min(5, fetched.length))
    setRosterNote(`Loaded ${tName}`)
  }

  function applyPreset(preset: Preset) {
    setActivePreset(preset.id)
    setRoundVals({
      round: preset.round,
      streak: preset.streak,
      score: preset.score,
      rival: preset.rival,
      rivalCredits: preset.rivalCredits,
    })
    setRoster(prev => prev.map((p, i) => ({ ...p, money: preset.credits[i] ?? 4700 })))
  }

  function show(value: typeof result) {
    setResult(value)
    onResult(value)
  }

  async function run(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const number = (key: string) => Number(fields.get(key))
    const text = (key: string) => String(fields.get(key)).trim()
    const controller = new AbortController()
    active.current = controller
    setPending(true)
    setInvalid(false)
    try {
      const forecast = await simulateRound({
        map: map.id, side, team_id: selectedTeamId || undefined,
        round_seq: number('round'), team_score: number('score'), opp_score: number('rival'),
        lose_streak: number('streak'), opp_total_money: number('credits'),
        opp_carried_ops: number('saved'), n_draws: number('draws'),
        players: Array.from({ length: size }, (_, i) => ({
          player_name: text('name' + i),
          agent: text('agent' + i),
          money_pre_buy: number('money' + i),
          player_op_rate_prior: roster[i]?.prior,
        })),
      }, map.projection, map.callouts ?? [], controller.signal)
      if (!controller.signal.aborted) show(forecast)
    } catch {
      if (!controller.signal.aborted) setInvalid(true)
    } finally {
      if (!controller.signal.aborted) setPending(false)
    }
  }

  return <section className="sim">
    <p className="sim-context">{map.name} · {sideName[side]} · {selectedTeam?.name ?? 'All teams'}</p>
    {result && result !== 'fallback' && <Results result={result} spot={spot} onSpot={onSpot} edit={() => {
      show(null)
      requestAnimationFrame(() => round.current?.focus())
    }}/>}
    <form onSubmit={run} hidden={!!result && result !== 'fallback'} aria-busy={pending}>
      <fieldset disabled={pending}>
        <legend>Round builder</legend>
        <div className="sim-presets" role="group" aria-label="Economy presets">
          {PRESETS.map(p => <button key={p.id} type="button" aria-pressed={activePreset === p.id}
            onClick={() => applyPreset(p)}>{p.label}</button>)}
        </div>
        <div className="sim-inputs">
          <label>Round<input name="round" ref={round} type="number" required min={1}
            value={roundVals.round} onChange={e => { setActivePreset(''); setRoundVals(v => ({ ...v, round: Number(e.target.value) })) }}/></label>
          <label>Loss streak<input name="streak" type="number" required min={0}
            value={roundVals.streak} onChange={e => { setActivePreset(''); setRoundVals(v => ({ ...v, streak: Number(e.target.value) })) }}/></label>
          <label>Team score<input name="score" type="number" required min={0}
            value={roundVals.score} onChange={e => { setActivePreset(''); setRoundVals(v => ({ ...v, score: Number(e.target.value) })) }}/></label>
          <label>Rival score<input name="rival" type="number" required min={0}
            value={roundVals.rival} onChange={e => { setActivePreset(''); setRoundVals(v => ({ ...v, rival: Number(e.target.value) })) }}/></label>
        </div>
        <div className="sim-lineup flex items-center justify-between">
          <h3>Lineup</h3>
          <button type="button" disabled={size === 1} aria-label="Remove player" onClick={() => setSize(size - 1)}>Remove</button>
          <button type="button" disabled={size === 5} aria-label="Add player" onClick={() => setSize(size + 1)}>Add</button>
        </div>
        <label className="sim-team-picker">
          <span>Team roster</span>
          <select aria-label="Select team roster" value={selectedTeamId} onChange={e => selectTeam(e.target.value)}>
            <option value="">Custom lineup</option>
            {teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        {rosterNote && <p className="sim-roster-note">{rosterNote}</p>}
        <div className="sim-roster" aria-hidden="true"><span>Player</span><span>Agent</span><span>Credits</span></div>
        {roster.slice(0, size).map((player, i) => <div className="sim-roster" key={i}>
          <input name={'name' + i} aria-label={'Player name ' + (i + 1)} required pattern=".*\S.*"
            value={player.name} onChange={e => setRoster(prev => prev.map((x, j) => j === i ? { ...x, name: e.target.value, prior: undefined } : x))}/>
          <div className="sim-agent">
            <img src={agentIcon(player.agent)} alt="" width="24" height="24"/>
            <select name={'agent' + i} aria-label={'Agent ' + (i + 1)} value={player.agent}
              onChange={e => setRoster(prev => prev.map((x, j) => j === i ? { ...x, agent: e.target.value } : x))}>
              {ALL_AGENTS.map(ag => <option key={ag} value={ag}>{agentLabel(ag)}</option>)}
            </select>
          </div>
          <input name={'money' + i} aria-label={'Credits ' + (i + 1)} type="number" required min={0} max={16000}
            value={player.money} onChange={e => { setActivePreset(''); setRoster(prev => prev.map((x, j) => j === i ? { ...x, money: Number(e.target.value) } : x)) }}/>
        </div>)}
        <details>
          <summary>Rival economy and simulation settings</summary>
          <div className="sim-inputs">
            <label>Rival credits<input name="credits" type="number" required min={0}
              value={roundVals.rivalCredits} onChange={e => { setActivePreset(''); setRoundVals(v => ({ ...v, rivalCredits: Number(e.target.value) })) }}/></label>
            <label>Rival saved Ops<input name="saved" type="number" required min={0} max={5} defaultValue={0}/></label>
            <label>Simulated rounds<input name="draws" type="number" required min={100} max={10000} defaultValue={1000}/></label>
          </div>
        </details>
        {result === 'fallback' && <p role="status" className="sim-status">
          <strong>Model server waking up</strong>Showing saved barrier-drop data. Try again shortly.
        </p>}
        {invalid && <p role="alert" className="sim-status">Couldn’t read the forecast. Check the round and try again.</p>}
        <button className="sim-submit" type="submit">{pending ? 'Simulating…' : result === 'fallback' ? 'Retry simulation' : 'Run simulation'}</button>
      </fieldset>
    </form>
  </section>
}
