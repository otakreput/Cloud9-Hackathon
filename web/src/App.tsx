import { Component, Suspense, use, useEffect, useState, useTransition, type ReactNode } from 'react'
import { Profile } from './Profile'
import { Simulator } from './Simulator'
import { SetPlays } from './SetPlays'
import type { SimulationResult } from './lib/api'
import Scenarios, { type RightTab } from './Scenarios'
import Stats from './Stats'
import Header from './Header'
import Stage from './Stage'
import { loadIndex, loadMap, loadTeam, sliceKey } from './lib/data'
import type { Layer } from './lib/types'
import { phaseName, readView, resolveView, scenarioAt, sideName, viewUrl, type Change } from './lib/view'

function Console() {
  const index = use(loadIndex())
  const [requested, setRequested] = useState(() => readView(index))
  const [pending, startTransition] = useTransition()
  const [rightOpen, setRightOpen] = useState(true)
  const [tab, setTab] = useState<RightTab>('scenarios')
  const [layer, setLayer] = useState<Layer>('op')
  const [forecast, setForecast] = useState<SimulationResult | 'fallback' | null>(null)
  const [spot, setSpot] = useState<number>()
  const [profile, setProfile] = useState<string>()
  const map = index.maps.find(m => m.id === requested.map)!
  const file = use(loadMap(map.id))
  const available = index.slices.filter(key => file.slices[key])
  const view = resolveView(requested, available, index)
  const key = sliceKey(view.circuit, view.season)
  const slice = file.slices[key]!
  const team = index.teams.find(t => t.id === view.team)
  const opponent = team?.team_files[map.id]?.length ? use(loadTeam(team.id))?.maps[map.id]?.slices[key] : undefined
  const teamScenarios = opponent?.scenarios[view.side]
  const result = forecast && forecast !== 'fallback' ? forecast : undefined
  const phase = forecast === 'fallback' ? 'barrier_drop' : view.scenario
  const scenario = result?.scenario ?? (teamScenarios ?? slice.scenarios[view.side])[phase]
  const source = team && teamScenarios
    ? team.name + (scenario.n < index.min_n ? ', blended with league' : '')
    : team ? 'League data, no ' + team.name + ' sample for this side' : 'All teams'
  const subtitle = result ? [sideName[view.side], 'Simulated Op danger', team?.name ?? 'All teams'].join(' · ')
    : [forecast === 'fallback' ? 'Saved data' : '', sideName[view.side], phaseName[phase], source].filter(Boolean).join(' · ')

  function switchTab(next: RightTab) {
    if (tab !== next) {
      setTab(next)
      if (next !== 'simulator') setForecast(null)
      setSpot(undefined)
    }
  }

  function inspectSpot(id: number) {
    setSpot(id)
    setRightOpen(true)
    // A simulated danger zone is explained in the Simulator panel, so keep the forecast.
    if (result) return
    if (forecast === 'fallback') change({ scenario: 'barrier_drop' })
    else switchTab('scenarios')
    requestAnimationFrame(() => document.querySelector('.action.selected')?.scrollIntoView({ block: 'nearest' }))
  }

  const change: Change = patch => {
    const next = { ...view, ...patch }
    if (viewUrl(next).href !== location.href) history.pushState(null, '', viewUrl(next))
    if (patch.scenario) switchTab('scenarios')
    if (viewUrl(next).href !== viewUrl(view).href) setForecast(null)
    setSpot(undefined)
    startTransition(() => setRequested(next))
  }
  useEffect(() => {
    const canonical = viewUrl(view)
    if (!pending && canonical.href !== location.href) history.replaceState(null, '', canonical)
    function pop() { switchTab('scenarios'); setSpot(undefined); setRequested(readView(index)) }
    function keyboard(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || document.querySelector('dialog[open]') ||
        (e.target as HTMLElement)?.closest('input, select, textarea, [contenteditable]')) return
      const key = e.key.toLowerCase()
      if (key === 'a' || key === 'd') change({ side: key === 'a' ? 'attack' : 'defence' })
      if (/^[1-6]$/.test(key)) change(scenarioAt(Number(key) - 1))
    }
    window.addEventListener('popstate', pop)
    window.addEventListener('keydown', keyboard)
    return () => {
      window.removeEventListener('popstate', pop)
      window.removeEventListener('keydown', keyboard)
    }
  })
  return <>
    <a href="#map-view" className="skip-link">Skip to map</a>
    <Header index={index} available={available} view={view} change={change}
      layer={layer} setLayer={setLayer} hasUtility={!!scenario.utility && !result} report={{
      map: map.name, side: view.side, phase, opponent: team?.name ?? 'All teams',
      source: result ? 'Simulated Op danger' : (forecast === 'fallback' ? 'Saved data · ' : '') + source,
      slice, scenario, minN: index.min_n, sample: index.sample, simulation: !!result, result,
      filters: (view.circuit === 'all' ? 'All circuits' : view.circuit.toUpperCase()) + ' · ' +
        (view.season === 'all' ? 'All seasons' : view.season),
    }}/>
    <div className="workspace" aria-busy={pending}>
      <Stats onProfile={setProfile} index={index} slice={slice} side={view.side}/>
      <Stage index={index} map={map} scenario={scenario} subtitle={subtitle} simulated={!!result}
        layer={layer} adviceOpen={rightOpen && tab === 'scenarios'} spot={spot} inspect={inspectSpot} select={map => change({ map })}/>
      <Scenarios onProfile={setProfile} index={index} slice={slice} view={view} change={change}
        tab={tab} setTab={switchTab}
        simulator={tab === 'simulator' && <Simulator key={[map.id, view.side, view.team, key].join('/')}
          map={map} side={view.side} team={team} teams={index.teams} onResult={setForecast} spot={spot} onSpot={setSpot}/>}
        setplays={tab === 'setplays' && <SetPlays map={map} side={view.side} team={team}/>}
        spot={spot} open={rightOpen} setOpen={setRightOpen} teamData={opponent?.scenarios} teamPlayers={opponent?.op_players}/>
    </div>
    {profile && <Profile id={profile} index={index} close={() => setProfile(undefined)}/>}
  </>
}

class DataBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (this.state.failed) return <main className="loading" role="alert">
      <h1>Scouting data unavailable</h1><p>Check the saved data files and try again.</p>
      <button className="export" onClick={() => location.reload()}>Retry</button>
    </main>
    return this.props.children
  }
}

export default function App() {
  return <DataBoundary>
    <Suspense fallback={<div className="loading" role="status">Loading match data…</div>}><Console/></Suspense>
  </DataBoundary>
}
