import { useEffect, useRef, useState } from 'react'
import { BuyChart } from './BuyChart'
import { Estimate, Icon, SampleSize } from './Controls'
import { loadPlayer } from './lib/data'
import type { Index, PlayerFile } from './lib/types'
import { percent, sideName } from './lib/view'
import './profile.css'

function Breakdown({ player, index }: { player: PlayerFile; index: Index }) {
  const maxDriver = Math.max(...player.shap_drivers.map(d => Math.abs(d.shap)), 0.0001)
  return <>
    {player.est && <p className="profile-notice"><Estimate/> Sample profile using team or league timing, league positions and model-wide drivers. Positions are unaligned.</p>}
    <BuyChart defence={player.op_buy_by_round} min={index.min_n} estimated={player.est}/>
    <section>
      <h3>Op kill timing</h3>
      <div className="timing">
        {Object.entries(player.timing).map(([range, stat]) => <div key={range}>
          <span>{range} {stat.est && <Estimate/>}</span>
          <strong>{percent(stat.value)}</strong>
          <SampleSize n={stat.n} min={index.min_n}/>
        </div>)}
      </div>
    </section>
    <section>
      <h3>{player.est ? 'League hotspots' : 'Favourite Op spots'}</h3>
      <div className="profile-spots">
        {player.hotspots.map((spot, i) => <div key={i}>
          <div className="spot-preview">
            <img src={'/assets/maps/' + spot.map + '.png'} alt="" width="64" height="64"/>
            <i style={{ left: percent(spot.u), top: percent(spot.v) }}/>
          </div>
          <strong>{index.maps.find(m => m.id === spot.map)?.name} · {sideName[spot.side]}</strong>
          <p>{spot.callout ?? 'Zone'} · {percent(spot.share)}</p>
          <SampleSize n={spot.n} min={index.min_n}/>
        </div>)}
      </div>
    </section>
    <section>
      <h3>Op buy drivers</h3>
      <p className="driver-help">{player.est ? 'Relative importance across the model' : 'Relative influence on the player’s Op buys'}</p>
      {player.shap_drivers.map(driver => <div key={driver.feature} className="driver">
        <span>{driver.label}</span>
        <i><b style={{ width: percent(Math.abs(driver.shap) / maxDriver) }}/></i>
        {!player.est && <span>{driver.shap > 0 ? 'Raises' : 'Lowers'}</span>}
      </div>)}
    </section>
  </>
}

export function Profile({ id, index, close }: { id: string; index: Index; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [player, setPlayer] = useState<PlayerFile | null>()
  const record = index.players.find(p => p.id === id)!
  useEffect(() => {
    dialog.current?.showModal()
    let cancelled = false
    loadPlayer(id).then(file => { if (!cancelled) setPlayer(file) })
      .catch(() => { if (!cancelled) setPlayer(null) })
    return () => { cancelled = true }
  }, [id])
  return <dialog ref={dialog} className="profile" aria-labelledby="player-title" onClose={close}
    onClick={e => { if (e.target === dialog.current) dialog.current?.close() }}>
    <div>
      <div className="profile-title">
        <h2 id="player-title">{record.name}</h2>
        <span>{index.teams.find(t => t.id === record.team_id)?.name}</span>
        <button aria-label="Close profile" onClick={() => dialog.current?.close()}><Icon name="close" size={21}/></button>
      </div>
      {player ? <Breakdown player={player} index={index}/> : player === null
        ? <p role="alert">This profile is unavailable. Close the card and try again.</p>
        : <p role="status">Loading profile…</p>}
    </div>
  </dialog>
}
