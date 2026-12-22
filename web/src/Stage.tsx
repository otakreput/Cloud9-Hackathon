import { useEffect, useRef, useState } from 'react'
import { Estimate, Icon, Popover, SampleSize } from './Controls'
import { paintMap } from './lib/paint'
import { credit, percent } from './lib/view'
import type { Index, Layer, Scenario } from './lib/types'

interface MapProps { map: string; scenario: Scenario; low: boolean; small?: boolean; layer?: Layer }

export function Heatmap({ map, scenario, low, small = false, layer = 'op' }: MapProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const target = canvas.current!
    const image = new Image()
    delete target.dataset.rendered
    image.onload = () => {
      paintMap(target, image, scenario, low, small, layer)
      target.dataset.rendered = map
    }
    image.src = '/assets/maps/' + map + '.png'
    return () => { image.onload = null }
  }, [map, scenario, low, small, layer])
  const size = small ? 176 : 1120
  return <canvas ref={canvas} id={small ? undefined : 'scout-map'} width={size} height={size}
    aria-hidden={small} aria-label={map + ' Operator positions and sightlines'}/>
}

function MapRail({ maps, current, select }: { maps: Index['maps']; current: string; select: (id: string) => void }) {
  const rail = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const row = rail.current!
    const active = row.querySelector<HTMLElement>('[aria-current="true"]')!
    const offset = active.offsetLeft
    if (offset < row.scrollLeft || offset + active.offsetWidth > row.scrollLeft + row.clientWidth) {
      row.scrollLeft = offset - (row.clientWidth - active.offsetWidth) / 2
    }
  }, [current])
  return <nav aria-label="Maps" className="map-rail">
    <button className="rail-arrow" aria-label="Previous maps" onClick={() => rail.current?.scrollBy({ left: -312 })}><Icon name="left"/></button>
    <div ref={rail} className="rail-track">
      {maps.map(map => <button key={map.id} aria-current={current === map.id}
        onClick={() => select(map.id)} style={{ backgroundImage: 'url(/assets/tabs/' + map.id + '.png)' }}>
        <span>{map.name}</span>
      </button>)}
    </div>
    <button className="rail-arrow" aria-label="Next maps" onClick={() => rail.current?.scrollBy({ left: 312 })}><Icon name="right"/></button>
  </nav>
}

function SampleNote() {
  const [show, setShow] = useState(false)
  return <div className="sample-info">
    <button className="sample-note" aria-expanded={show} onClick={() => setShow(!show)}>Sample data, positions not aligned</button>
    {show && <Popover close={() => setShow(false)} className="method">
      <strong>Reading this sample</strong>
      <p>All circuits and seasons are combined. The map shows league positions. Team views use the opponent’s kill counts where available.</p>
      <p>Map coordinates are unavailable. The glow and sightline traces show patterns in the grid and may fall outside the map.</p>
      <p>Opening, mid-round and post-plant use the first 20 seconds, the next 20 and the remaining time. Plant times are unavailable.</p>
      <p>Items marked <Estimate/> use estimates or placeholders. Player win rates use the overall full-buy rate. Agent win rates use a neutral placeholder.</p>
    </Popover>}
  </div>
}

interface StageProps {
  map: Index['maps'][number]
  index: Index
  scenario: Scenario
  subtitle: string
  simulated: boolean
  layer: Layer
  adviceOpen: boolean
  spot?: number
  inspect: (spot: number) => void
  select: (id: string) => void
}

export default function Stage({ map, index, scenario, subtitle, select, simulated, layer, adviceOpen, spot, inspect }: StageProps) {
  const [mapsOpen, setMapsOpen] = useState(true)
  const legendLabel = simulated
    ? 'Simulated danger'
    : layer === 'utility'
      ? 'Sentinel utility density'
      : layer === 'both'
        ? 'Op + Sentinel utility'
        : 'Op kill density'
  return <main className="stage" id="map-view">
    <div className="stage-heading">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h1>{map.name}</h1>
        <div className="scenario-size"><SampleSize n={scenario.n} min={index.min_n} unit={simulated ? 'draws' : 'Op kills'}/>{scenario.est && <Estimate/>}</div>
      </div>
      <p aria-live="polite">{subtitle}</p>
    </div>
    <div className="plot">
      <div className="board">
        <Heatmap map={map.id} scenario={scenario} low={scenario.n < index.min_n} layer={simulated ? 'op' : layer}/>
        {(simulated || layer !== 'utility') && scenario.hotspots.map(({ u, v, share, n, callout }, i) =>
          <button key={i} type="button" className={'hotspot' + (u > .55 ? ' left-tip' : '') + (v < .32 ? ' under-tip' : '')}
            aria-pressed={spot === i}
            aria-label={(callout ?? 'Zone') + ', ' + percent(share) + (simulated ? ' of simulated danger' : ' of Op kills, n ' + n)}
            style={{ left: u * 100 + '%', top: v * 100 + '%' }}
            onClick={() => inspect(i)}>
            <span className="target-ring"/>
            <span className="spot-tip" role="tooltip">
              <strong>{callout ?? 'Zone'} {scenario.est && <Estimate/>}</strong>
              {simulated
                ? <><span>{percent(share)} of simulated danger</span><span className="spot-link">Danger zone <Icon name="right" size={13}/></span></>
                : <>
                  <span>{percent(share)} of Op kills</span>
                  <SampleSize n={n} min={index.min_n}/>
                  {!adviceOpen && <span className="spot-link">Show counter-Op advice <Icon name="right" size={13}/></span>}
                </>}
            </span>
          </button>)}
      </div>
    </div>
    <div className="map-info">
      <div className="legend"><span>{legendLabel}</span><i/><div className="flex justify-between"><span>Low</span><span>High</span></div></div>
      {index.sample && <SampleNote/>}
    </div>
    <section className={'maps-bar' + (mapsOpen ? '' : ' collapsed')} aria-label="Maps">
      <div className="maps-bar-head">
        {mapsOpen && <h2>Maps</h2>}
        <button type="button" className="hide maps-toggle" aria-label={mapsOpen ? 'Hide maps' : 'Show maps'}
          aria-expanded={mapsOpen} onClick={() => setMapsOpen(!mapsOpen)}>
          {mapsOpen ? <>Hide <Icon name="down" size={13}/></> : <><Icon name="panels" size={14}/><span>Maps</span></>}
        </button>
      </div>
      {mapsOpen && <MapRail maps={index.maps} current={map.id} select={select}/>}
    </section>
    <footer>{credit}</footer>
  </main>
}
