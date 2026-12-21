import type { ReactNode } from 'react'
import { Estimate, Icon, SampleSize } from './Controls'
import { Heatmap } from './Stage'
import type { Index, MapSlice, Scenario, Phase, Side } from './lib/types'
import { count, percent, phaseName, phases, sideName, sides, type Change, type View } from './lib/view'
import './scenarios.css'

export type RightTab = 'scenarios' | 'simulator' | 'setplays'

interface Props {
  index: Index
  slice: MapSlice
  view: View
  change: Change
  teamData?: Partial<Record<Side, Record<Phase, Scenario>>>
  teamPlayers?: MapSlice['op_players']
  open: boolean
  setOpen: (open: boolean) => void
  tab: RightTab
  setTab: (tab: RightTab) => void
  simulator: ReactNode
  setplays: ReactNode
  spot?: number
  onProfile?: (id: string) => void
}

function Advice({ items, phase, min, spot }: {
  spot?: number
  items: MapSlice['counter_op'][Side][Phase]; phase: Phase; min: number
}) {
  const first = items[0]
  if (!first) return <p className="stat-note">No counter-Op data for this phase.</p>
  const pooled = items.every(item => item.casts !== undefined)
  return <section className="advice">
    <h3>Counter the {phaseName[phase].toLowerCase()} Op</h3>
    {items.map((item, i) => <article key={item.ability}
      className={'action' + (spot !== undefined && i === spot % items.length ? ' selected' : '')}>
      <strong>{item.advice}</strong>
      {pooled ? <p>n {count(item.casts!)} casts across all matches</p> : <p>
        Win with {percent(item.win_with.value)} <SampleSize n={item.win_with.n} min={min}/> {item.win_with.est && <Estimate/>}<br/>
        Without {percent(item.win_without.value)} <SampleSize n={item.win_without.n} min={min}/> {item.win_without.est && <Estimate/>}
      </p>}
    </article>)}
    {pooled && <div className="utility-impact">
      <div className="between"><strong>Round win vs an Op</strong><Estimate/></div>
      <div>With utility <b>{percent(first.win_with.value)}</b><SampleSize n={first.win_with.n} min={min}/></div>
      <div>Without <b>{percent(first.win_without.value)}</b><SampleSize n={first.win_without.n} min={min}/></div>
    </div>}
  </section>
}

export default function Scenarios({ index, slice, view, change, teamData, teamPlayers, open, setOpen, onProfile, spot, tab, setTab, simulator, setplays }: Props) {
  const profiled = (player: MapSlice['op_players'][number]) => index.players.some(p => p.has_profile && p.id === player.player_id)
  const pick = (players: MapSlice['op_players']) => players.filter(profiled).sort((a,b) => b.op_rounds - a.op_rounds)[0]
  const player = pick(teamPlayers ?? []) ?? pick(slice.op_players)
  const playerTeam = index.teams.find(t => t.id === player?.team_id)
  return <aside className={'scenarios panel' + (open ? '' : ' collapsed')} aria-label="Op scenarios">
    <div className="panel-heading">
      <h2 className="scenario-tabs">
        <button aria-pressed={tab === 'scenarios'} onClick={() => setTab('scenarios')}>Op scenarios</button>
        <button aria-pressed={tab === 'simulator'} onClick={() => setTab('simulator')}>Simulator</button>
        <button aria-pressed={tab === 'setplays'} onClick={() => setTab('setplays')}>Set-plays</button>
      </h2>
      <button className="hide" aria-label={open ? 'Hide scenarios' : 'Show scenarios'} aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <>Hide <Icon name="right" size={13}/></> : <><Icon name="panels"/><span>Show scenarios</span></>}
      </button>
    </div>
    {tab === 'simulator' && <div hidden={!open}>{simulator}</div>}
    {tab === 'setplays' && <div hidden={!open}>{setplays}</div>}
    {open && tab === 'scenarios' && <>
      <div className="grid-labels">{phases.map(phase => <span key={phase}>{phaseName[phase]}</span>)}</div>
      {sides.map((side, row) => <section key={side} className="scenario-row">
        <div className="between"><h3>{sideName[side]}</h3>
          {view.team !== 'all' && !teamData?.[side] && <span>League data</span>}
        </div>
        <div className="thumbnails">
          {phases.map((phase, col) => {
            const scenario = (teamData?.[side] ?? slice.scenarios[side])[phase]
            const low = scenario.n < index.min_n
            const key = row * 3 + col + 1
            const label = sideName[side] + ' ' + phaseName[phase]
            return <button key={phase} aria-pressed={view.side === side && view.scenario === phase} aria-label={label}
              title={label + ', n ' + count(scenario.n) + (low ? ', low sample' : '')} aria-keyshortcuts={String(key)}
              onClick={() => change({ side, scenario: phase })} className="scenario">
              <Heatmap map={view.map} scenario={scenario} small low={low}/>
              <span className={low ? 'warn-value' : ''}>n {count(scenario.n)}</span>
              <kbd>{key}</kbd>
            </button>
          })}
        </div>
      </section>)}
      <p className="scenario-help">{index.sample && <Estimate/>} <span className="warn-value">Low sample</span> below {index.min_n} Op kills. Keys 1–6 switch views.</p>
      <Advice spot={spot} items={slice.counter_op[view.side][view.scenario]} phase={view.scenario} min={index.min_n}/>
      {player && <div className="teaser">
        <div className="between"><span>{player.team_id === view.team ? 'Opponent' : 'League'} Op player</span>
          {onProfile && <button onClick={() => onProfile(player.player_id)}>Open profile <Icon name="right" size={14}/></button>}
        </div>
        <div><strong>{player.name}</strong> {playerTeam?.name}</div>
        <p>Op buy rate {percent(player.op_buy_rate)} · n {count(player.rounds ?? player.op_rounds)} {player.rounds ? 'rounds' : 'Op rounds'}</p>
      </div>}
    </>}
  </aside>
}
