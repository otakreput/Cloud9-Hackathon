import { useState, type ReactNode } from 'react'
import { BuyChart } from './BuyChart'
import { Estimate, Icon, SampleSize, Segments } from './Controls'
import type { Index, MapSlice, Side, Stat } from './lib/types'
import { count, percent, sideName, sides } from './lib/view'
import './stats.css'

type Column<T> = {
  title: string
  value: (row: T) => number | string
  cell?: (row: T) => ReactNode
}

function SortTable<T>({ name, rows, columns, identify, initial = 1 }: {
  name: string; rows: T[]; columns: Column<T>[]; identify: (row: T) => string; initial?: number
}) {
  const [sort, setSort] = useState({ by: initial, direction: -1 })
  const sorted = [...rows].sort((a, b) => {
    const key = columns[sort.by].value
    const x = key(a), y = key(b)
    return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * sort.direction
  })
  return <table className="stats-table" aria-label={name}>
    <thead><tr>{columns.map(({ title }, i) => <th scope="col" key={title} aria-sort={
      i !== sort.by ? 'none' : sort.direction === -1 ? 'descending' : 'ascending'}>
      <button onClick={() => setSort({ by: i, direction: sort.by === i ? -sort.direction : i ? -1 : 1 })}>
        {title}{i === sort.by && <Icon name="down" size={12}/>}
      </button>
    </th>)}</tr></thead>
    <tbody>{sorted.map(row => <tr key={identify(row)}>{columns.map(col => <td key={col.title}>
      {col.cell ? col.cell(row) : col.value(row)}
    </td>)}</tr>)}</tbody>
  </table>
}

function Metric({ label, stat, min, children }: { label: string; stat: Stat; min: number; children?: ReactNode }) {
  return <div className="metric">
    <span>{label}</span>
    <div className="between"><strong>{stat.n ? percent(stat.value) : '—'}</strong>{stat.est && <Estimate/>}</div>
    <SampleSize n={stat.n} min={min}/>{children}
  </div>
}

type StatsProps = {
  index: Index
  slice: MapSlice
  side: Side
  onProfile?: (id: string) => void
}

function Operator({ index, slice, side, onProfile }: StatsProps) {
  const [qualify, setQualify] = useState(true)
  const impact = slice.op_impact[side]
  const players = slice.op_players.filter(p => !qualify || p.op_rounds >= 25)
  const without = impact.round_without_op
  return <>
    <section><BuyChart {...slice.op_buys_by_round} min={index.min_n}/></section>
    <section>
      <div className="between"><h3>Op impact</h3><span>{index.sample ? 'All maps' : sideName[side]}</span></div>
      <div className="card-pair">
        <Metric label="Full-buy round win" stat={impact.round_with_op} min={index.min_n}/>
        <Metric label="Duel win with Op" stat={impact.duel_win} min={index.min_n}/>
      </div>
      <p className="stat-note">Without Op {percent(without.value)} <SampleSize n={without.n} min={index.min_n}/> {without.est && <Estimate/>}</p>
    </section>
    <section>
      <div className="between"><h3>Op players</h3>
        <label className="qualify"><input type="checkbox" checked={qualify} onChange={e => setQualify(e.target.checked)}/>25+ Op rounds</label>
      </div>
      <div className="scope-note">{index.sample ? 'All maps, all teams' : 'All teams'}
        {players.some(p => p.op_round_win_rate.est) && <span>{index.sample ? 'League win %' : 'Win %'} <Estimate/></span>}</div>
      <SortTable name="Op players" rows={players} identify={p => p.player_id} initial={2} columns={[
        { title: 'Player', value: p => p.name, cell: p => {
          const enabled = onProfile && index.players.some(row => row.id === p.player_id && row.has_profile)
          const team = index.teams.find(t => t.id === p.team_id)?.name
          const text = <><strong>{p.name}</strong><small>{team}</small></>
          return enabled ? <button className="player-link" aria-haspopup="dialog" onClick={() => onProfile(p.player_id)}>{text}</button> : <div>{text}</div>
        } },
        { title: 'Op rds', value: p => p.op_rounds, cell: p => <span title={'n ' + p.op_rounds + ' Op rounds'}>{count(p.op_rounds)}</span> },
        { title: 'Op %', value: p => p.op_buy_rate, cell: p => <span title={p.rounds ? 'n ' + count(p.rounds) + ' rounds' : 'Op buy rate'}>{percent(p.op_buy_rate)}</span> },
        { title: 'Win %', value: p => p.op_round_win_rate.value, cell: p => <span className={p.op_round_win_rate.est ? 'muted-value' : ''} title={index.sample ? 'League full-buy rate, n ' + count(impact.round_with_op.n) : 'n ' + p.op_round_win_rate.n + ' Op rounds'}>{Math.round(100 * p.op_round_win_rate.value)}%</span> },
        { title: 'K/rd', value: p => p.kills_per_op_round, cell: p => p.kills_per_op_round.toFixed(2) },
      ]}/>
      {!players.length && <p className="stat-note">No matching players. Clear the round filter to see everyone.</p>}
    </section>
  </>
}

function Overview({ index, slice }: StatsProps) {
  const teamName = (id: string) => index.teams.find(t => t.id === id)?.name ?? id
  const size = (n: number) => <span className={n < index.min_n ? 'warn-value' : ''}>{count(n)}</span>
  const note = (n: number) => n < index.min_n && <small><span className="estimate">low sample</span></small>
  return <>
    <section>
      <h3>Round win by side</h3>
      <div className="card-pair">{sides.map(side => <Metric key={side} label={sideName[side]} stat={slice.round_win[side]} min={index.min_n}/>)}</div>
      <div className="split-bar"><i style={{ width: percent(slice.round_win.attack.value) }}/></div>
    </section>
    <section>
      <div className="between"><h3>Agents</h3>{slice.agents.some(a => a.est) && <span>{index.sample ? 'Games and win %' : 'Win %'} <Estimate/></span>}</div>
      <div className="table-scroll">
        <SortTable name="Agent statistics" rows={slice.agents} identify={a => a.agent} initial={2} columns={[
          { title: 'Agent', value: a => a.agent, cell: a => <div className="agent-cell">
            <img alt="" width="28" height="28" src={'/assets/agents/' + a.agent.toLowerCase().replace(/[^a-z0-9]/g, '') + '.png'}/>
            <div>{a.agent === 'kayo' ? 'KAY/O' : a.agent}{note(a.games)}</div></div> },
          { title: 'Games', value: a => a.games, cell: a => size(a.games) },
          { title: 'Pick %', value: a => a.pick_rate, cell: a => percent(a.pick_rate) },
          { title: 'Win %', value: a => a.win_rate, cell: a => percent(a.win_rate) },
        ]}/>
      </div>
    </section>
    <section>
      <h3>Teams</h3>
      <SortTable name="Team statistics" rows={slice.teams} identify={t => t.team_id} columns={[
        { title: 'Team', value: t => teamName(t.team_id), cell: t => <div title={teamName(t.team_id)}>{teamName(t.team_id)}{note(t.games)}</div> },
        { title: 'Games', value: t => t.games, cell: t => size(t.games) },
        ...(['map_win','attack_win','defence_win'] as const).map((stat, i) => ({
          title: ['Win %','Atk %','Def %'][i],
          value: (t: MapSlice['teams'][number]) => t[stat].value,
          cell: (t: MapSlice['teams'][number]) => <span title={'n ' + t[stat].n}>{Math.round(t[stat].value * 100)}%{t[stat].est && <Estimate/>}</span>,
        })),
      ]}/>
    </section>
  </>
}

export default function Stats(props: StatsProps) {
  const [mode, setMode] = useState<'overview' | 'operator'>('operator')
  const [open, setOpen] = useState(true)
  return <aside className={'stats panel' + (open ? '' : ' collapsed')} aria-label="Stats">
    <div className="panel-heading">
      <h2>Stats</h2>
      {open && <Segments name="Stats mode" value={mode} onChange={setMode} options={[[ 'overview','Overview'],['operator','Operator']]}/>}
      <button className="hide" aria-label={open ? 'Hide stats' : 'Show stats'} aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <>Hide <Icon name="left" size={13}/></> : <><Icon name="stats"/><span>Show stats</span></>}
      </button>
    </div>
    {open && (mode === 'operator' ? <Operator {...props}/> : <Overview {...props}/>)}
  </aside>
}
