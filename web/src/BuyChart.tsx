import { useState } from 'react'
import type { MapSlice } from './lib/types'
import { count, percent } from './lib/view'
import { Estimate, SampleSize } from './Controls'

type Buys = MapSlice['op_buys_by_round']['defence']

export function BuyChart({ defence, attack, min, estimated = false }: {
  defence: Buys; attack?: Buys; min: number; estimated?: boolean
}) {
  const [focused, setFocused] = useState(0)
  const [active, setActive] = useState<number>()
  const peak = Math.max(0.2, Math.ceil(Math.max(...[...defence, ...attack ?? []].map(r => r.rate)) * 5) / 5)
  const current = active === undefined ? null : defence[active]
  const second = active === undefined ? null : attack?.[active]
  const estimatedSeries = estimated || defence.some(r => r.est) || attack?.some(r => r.est)
  return <div className="chart-block">
    <div className="between">
      <h3>Op buys by round</h3>
      {estimatedSeries && <Estimate/>}
    </div>
    <div className="buy-chart" role="group" aria-label="Op buy rates by round">
      {[1, 0.5, 0].map(level => <div className="chart-line" key={level} style={{ bottom: level * 100 + '%' }}>
        <span>{Math.round(peak * level * 100)}%</span>
      </div>)}
      {defence.map((point, i) => {
        const other = attack?.[i]
        const details = (row: Buys[number]) => percent(row.rate) + ' n ' + count(row.n)
        return <button key={point.round} tabIndex={i === focused ? 0 : -1} className={'bars' + (active === i ? ' active' : '')}
          aria-label={'Round ' + point.round + ', ' + (other ? 'Defence ' + details(point) + ', attack ' + details(other) : details(point))}
          onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(undefined)}
          onFocus={() => { setActive(i); setFocused(i) }} onBlur={() => setActive(undefined)}
          onKeyDown={e => {
            if (e.key === 'ArrowRight') (e.currentTarget.nextElementSibling as HTMLElement)?.focus()
            if (e.key === 'ArrowLeft' && i) (e.currentTarget.previousElementSibling as HTMLElement)?.focus()
          }}>
          <i style={{ height: 100 * point.rate / peak + '%' }}/>
          {other && <i style={{ height: 100 * other.rate / peak + '%' }}/>}
          {[1, 6, 12, 13, 18, 'OT'].includes(point.round) && <span>{point.round}</span>}
        </button>
      })}
      {current && <div className="chart-tip" role="tooltip" style={active! > 12 ? { left: 0 } : { right: 0 }}>
        <strong>Round {current.round}</strong>
        <div>{second && 'Defence '}{percent(current.rate)} <SampleSize n={current.n} min={min}/></div>
        {second && <div>Attack {percent(second.rate)} <SampleSize n={second.n} min={min}/></div>}
      </div>}
    </div>
    <div className="series-key">
      {attack && <><span>Defence</span><span>Attack</span></>}
      {defence[0] && <SampleSize n={defence[0].n} min={min}/>}
    </div>
  </div>
}
