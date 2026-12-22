import { useRef, useState } from 'react'
import { Icon, Popover, Segments } from './Controls'
import { exportView, type ExportInfo } from './lib/export'
import { sliceKey } from './lib/data'
import type { Index, Layer, SliceKey } from './lib/types'
import type { Change, View } from './lib/view'

interface Props {
  index: Index
  available: SliceKey[]
  view: View
  change: Change
  layer: Layer
  setLayer: (layer: Layer) => void
  hasUtility: boolean
}

function Opponent({ index, view, change }: Pick<Props, 'index' | 'view' | 'change'>) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const [filter, setFilter] = useState('')
  const options = index.teams.filter(t => (view.circuit === 'all' || t.circuit === view.circuit)
    && t.name.toLowerCase().includes(filter.trim().toLowerCase())).sort((a, b) => a.name.localeCompare(b.name))
  const team = index.teams.find(t => t.id === view.team)
  function select(id: string) {
    trigger.current?.focus()
    change({ team: id })
    setOpen(false)
  }
  return <div className="filter opponent">
    <span>Opponent</span>
    <button ref={trigger} className="select-team" aria-expanded={open} aria-label={'Opponent, ' + (team?.name ?? 'All teams')}
      onClick={() => { setOpen(!open); setFilter('') }}>
      <span className="truncate">{team?.name ?? 'All teams'}</span><Icon name="down" size={14} />
    </button>
    {open && <Popover close={() => setOpen(false)} className="team-list">
      <label><Icon name="search"/><input type="search" placeholder="Find a team" aria-label="Find a team" autoFocus
        value={filter} onChange={e => setFilter(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && options[0]) select(options[0].id) }} /></label>
      <button aria-pressed={!team} onClick={() => select('all')}>All teams</button>
      <div className="team-options">
        {options.map(t => <button key={t.id} aria-pressed={t.id === view.team} onClick={() => select(t.id)}>
          {t.name}{t.id === view.team && <Icon name="check"/>}
        </button>)}
        {!options.length && <p>No matches. Try another name.</p>}
      </div>
    </Popover>}
  </div>
}

function ExportMenu({ info }: { info: ExportInfo }) {
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  async function download(format: 'png' | 'pdf') {
    setPending(true)
    setError('')
    try {
      await exportView(format, info)
      document.querySelector<HTMLButtonElement>('.export-wrap>.export')?.focus()
      setOpen(false)
    } catch {
      setError('Export failed. Wait for the map to finish loading, then retry.')
    } finally {
      setPending(false)
    }
  }
  return <div className="export-wrap">
    <button className="export" aria-expanded={open} onClick={() => setOpen(!open)}>
      <Icon name="download"/>Export report
    </button>
    {open && <Popover close={() => setOpen(false)} className="downloads">
      <button disabled={pending} onClick={() => download('png')}><strong>Download PNG</strong><span>Current view</span></button>
      <button disabled={pending} onClick={() => download('pdf')}><strong>Download PDF</strong><span>One-page scout report</span></button>
      {pending && <p role="status">Preparing download…</p>}
      {error && <p role="alert">{error}</p>}
    </Popover>}
  </div>
}

export default function Header({ index, available, view, change, layer, setLayer, hasUtility, report }: Props & { report: ExportInfo }) {
  const [filters, setFilters] = useState(false)
  return <header className="toolbar">
    <div className="brand"><img src="/mark.svg" width="20" height="20" alt="" />Operator Scout</div>
    <button className="filter-toggle" aria-expanded={filters} onClick={() => setFilters(!filters)}><Icon name="filters"/>Filters</button>
    <div className={'filters' + (filters ? ' expanded' : '')}>
      <div className="filter"><span>Circuit</span>
        <Segments name="Circuit" value={view.circuit} options={[[ 'vct','VCT'],['gc','GC'],['all','All']]}
          disabled={v => !available.includes(sliceKey(v, view.season))} onChange={circuit => change({ circuit })}/>
      </div>
      <div className="filter"><span>Season</span>
        <Segments name="Season" value={view.season} options={[[ '2025','2025'],['2026','2026'],['all','All']]}
          disabled={v => !available.includes(sliceKey(view.circuit, v))} onChange={season => change({ season })}/>
      </div>
      <Opponent index={index} view={view} change={change}/>
      <div className="filter"><span>Side</span>
        <Segments name="Side" value={view.side} options={[[ 'attack','Attack'],['defence','Defence']]} onChange={side => change({ side })}/>
      </div>
      <div className="filter"><span>Layer</span>
        <Segments<Layer> name="Layer" value={hasUtility ? layer : 'op'} options={[['op', 'Op'], ['utility', 'Utility'], ['both', 'Both']]}
          disabled={v => v !== 'op' && !hasUtility} onChange={setLayer}/>
      </div>
    </div>
    <ExportMenu info={report}/>
  </header>
}
