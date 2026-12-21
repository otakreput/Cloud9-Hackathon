import { useEffect, useState } from 'react'
import { Segments } from './Controls'
import { recommendSetPlays, type RoundState, type SetPlayResponse } from './lib/api'
import type { Index, Side } from './lib/types'
import { count, percent, sideName } from './lib/view'

interface Props {
  map: Index['maps'][number]
  side: Side
  team?: Index['teams'][number]
}

export function SetPlays({ map, side, team }: Props) {
  const [roundState, setRoundState] = useState<RoundState>('gun')
  const reqKey = `${team?.id ?? 'all'}:${map.id}:${side}:${roundState}`
  const [resolved, setResolved] = useState<{ key: string; data: SetPlayResponse | 'fallback' } | null>(null)
  const opponent = team?.name ?? 'All teams'
  const pending = resolved?.key !== reqKey
  const data = resolved?.key === reqKey ? resolved.data : null

  useEffect(() => {
    const controller = new AbortController()
    recommendSetPlays(
      { opponent_team: team?.id ?? 'all', map: map.id, side, round_state: roundState, top_k: 4 },
      controller.signal,
    ).then(result => {
      if (!controller.signal.aborted) {
        setResolved({ key: reqKey, data: result })
      }
    })
    return () => controller.abort()
  }, [map.id, side, team?.id, roundState, reqKey])

  return <section className="sim" aria-label="Counter-strat set-plays">
    <p className="sim-context">{map.name} · {sideName[side]} · {opponent}</p>
    <div style={{ margin: '10px 0 14px' }}>
      <Segments<RoundState>
        name="Round state"
        value={roundState}
        onChange={setRoundState}
        options={[['eco', 'Eco'], ['gun', 'Gun'], ['ultimate-ready', 'Ult-ready']]}
      />
    </div>
    {pending && <p role="status" className="stat-note">Ranking plays…</p>}
    {!pending && data === 'fallback' && <p role="status" className="sim-status">
      <strong>Model server offline</strong>Start FastAPI on localhost:8000 to rank live counter-strats.
    </p>}
    {!pending && data && data !== 'fallback' && <>
      <p className="stat-note" style={{ marginBottom: 10 }}>
        Same-state baseline <strong>{percent(data.same_state_baseline.win_rate)}</strong> · n {count(data.same_state_baseline.rounds_observed)} rounds
      </p>
      {data.recommendations.map((rec, i) => {
        const deltaSign = rec.delta_wr >= 0 ? '+' : ''
        return <article key={rec.play_name + i} className="action" style={{ marginTop: 12 }}>
          <div className="between" style={{ gap: 8 }}>
            <strong>{rec.play_name}</strong>
            <span style={{ color: rec.delta_wr >= 0 ? '#7ae582' : '#ff878b', fontWeight: 600, whiteSpace: 'nowrap' }}>
              {percent(rec.expected_win_rate)} ({deltaSign}{(rec.delta_wr * 100).toFixed(1)}%)
            </span>
          </div>
          <p>{rec.recommended_action}</p>
          <p style={{ marginTop: 4 }}>
            {rec.utility_combo.join(' + ')} · {rec.confidence} · opp n {rec.opponent_n}, base n {count(rec.baseline_n)}
          </p>
          {rec.threat_notes.map((note, j) => <p key={j} style={{ color: '#99e9f2', marginTop: 2 }}>{note}</p>)}
        </article>
      })}
      {!data.recommendations.length && <p className="stat-note">Not enough rounds for this slice yet.</p>}
    </>}
  </section>
}
