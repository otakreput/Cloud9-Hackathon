import { useEffect, useRef, useState, type FormEvent } from 'react'
import { fetchTeamRoster, simulateRound, driverLabel, type SimulationResult } from './lib/api'
import type { Index, Side } from './lib/types'
import { count, percent, sideName } from './lib/view'
import './simulator.css'

interface Props {
  map: Index['maps'][number]
  side: Side
  team?: Index['teams'][number]
  onResult: (result: SimulationResult | 'fallback' | null) => void
}

// Editable example from outputs/README.md. Names are placeholders, not a team's roster.
const agents = ['Jett', 'Omen', 'Sova', 'Killjoy', 'KAY/O']

function Results({ result, edit }: { result: SimulationResult; edit: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [])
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
    <h3 className="mt-5">Op probability by player</h3>
    <p>Factors that raise or lower the prediction</p>
    {result.players.map((player, i) => <section className="sim-player" key={i}>
      <h4>
        <span className="truncate">{player.player_name} <small>{player.agent}</small></span>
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

export function Simulator({ map, side, team, onResult }: Props) {
  const [size, setSize] = useState(5)
  const [roster, setRoster] = useState(() => agents.map((agent, i) => ({
    name: 'Player ' + (i + 1), agent, prior: undefined as number | undefined,
  })))
  const [rosterNote, setRosterNote] = useState('')
  const [result, setResult] = useState<SimulationResult | 'fallback' | null>(null)
  const [pending, setPending] = useState(false)
  const [invalid, setInvalid] = useState(false)
  const active = useRef<AbortController | null>(null)
  const round = useRef<HTMLInputElement>(null)
  useEffect(() => () => active.current?.abort(), [])

  async function loadRoster() {
    if (!team) return
    setRosterNote('Loading…')
    const fetched = await fetchTeamRoster(team.id)
    if (!fetched?.length) {
      setRosterNote('Roster unavailable (start FastAPI server).')
      return
    }
    setRoster(fetched.slice(0, 5).map(p => ({
      name: p.player_name,
      agent: p.agent === 'kay/o' ? 'KAY/O' : p.agent.charAt(0).toUpperCase() + p.agent.slice(1),
      prior: p.player_op_rate_prior,
    })))
    setSize(Math.min(5, fetched.length))
    setRosterNote(`Loaded ${team.name} roster`)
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
        map: map.id, side, team_id: team?.id,
        round_seq: number('round'), team_score: number('score'), opp_score: number('rival'),
        lose_streak: number('streak'), opp_total_money: number('credits'),
        opp_carried_ops: number('saved'), n_draws: number('draws'),
        players: Array.from({ length: size }, (_, i) => ({
          player_name: text('name' + i),
          agent: text('agent' + i),
          money_pre_buy: number('money' + i),
          player_op_rate_prior: roster[i]?.prior,
        })),
      }, map.projection, controller.signal)
      if (!controller.signal.aborted) show(forecast)
    } catch {
      if (!controller.signal.aborted) setInvalid(true)
    } finally {
      if (!controller.signal.aborted) setPending(false)
    }
  }

  return <section className="sim">
    <p className="sim-context">{map.name} · {sideName[side]} · {team?.name ?? 'All teams'}</p>
    {result && result !== 'fallback' && <Results result={result} edit={() => {
      show(null)
      requestAnimationFrame(() => round.current?.focus())
    }}/>}
    <form onSubmit={run} hidden={!!result && result !== 'fallback'} aria-busy={pending}>
      <fieldset disabled={pending}>
        <legend>Round builder</legend>
        <div className="sim-inputs">
          <label>Round<input name="round" ref={round} type="number" required min={1} defaultValue={7}/></label>
          <label>Loss streak<input name="streak" type="number" required min={0} defaultValue={0}/></label>
          <label>Team score<input name="score" type="number" required min={0} defaultValue={3}/></label>
          <label>Rival score<input name="rival" type="number" required min={0} defaultValue={3}/></label>
        </div>
        <div className="sim-lineup flex items-center justify-between">
          <h3>{rosterNote.startsWith('Loaded') ? team?.name + ' lineup' : 'Example lineup'}</h3>
          <button type="button" disabled={size === 1} aria-label="Remove player" onClick={() => setSize(size - 1)}>Remove</button>
          <button type="button" disabled={size === 5} aria-label="Add player" onClick={() => setSize(size + 1)}>Add</button>
        </div>
        {team && <div style={{ margin: '0 0 8px', display: 'flex', alignItems: 'center', gap: 8 }}>
          <button type="button" onClick={loadRoster} style={{ fontSize: '.75rem', color: '#ff8185', fontWeight: 600 }}>Load {team.name} roster</button>
          {rosterNote && <span style={{ fontSize: '.75rem', color: 'var(--muted)' }}>{rosterNote}</span>}
        </div>}
        <div className="sim-roster" aria-hidden="true"><span>Player</span><span>Agent</span><span>Credits</span></div>
        {roster.slice(0, size).map((player, i) => <div className="sim-roster" key={player.name + '-' + i}>
          <input name={'name' + i} aria-label={'Player name ' + (i + 1)} required pattern=".*\S.*" defaultValue={player.name}/>
          <input name={'agent' + i} aria-label={'Agent ' + (i + 1)} required pattern=".*\S.*" defaultValue={player.agent}/>
          <input name={'money' + i} aria-label={'Credits ' + (i + 1)} type="number" required min={0} max={16000} defaultValue={i ? 4500 : 6200}/>
        </div>)}
        <details>
          <summary>Rival economy and simulation settings</summary>
          <div className="sim-inputs">
            <label>Rival credits<input name="credits" type="number" required min={0} defaultValue={20000}/></label>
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
