export type Side = 'attack' | 'defence';
export type Layer = 'op' | 'utility' | 'both';
export type Phase = 'barrier_drop' | 'mid_round' | 'post_plant';   // 0-20 s after barriers / later, before plant / after plant
export type SliceKey = `${'vct'|'gc'|'all'}_${'2025'|'2026'|'all'}`;  // e.g. "all_2026"
export interface Stat { value: number; n: number; est?: boolean }    // rates are 0-1
export type Grid = string;  // base64 of 4096 bytes, 64x64 row-major, 0-255, row 0 = top of the minimap, already in minimap space

// index.json
export interface Index {
  generated_at: string; sample: boolean; min_n: number;   // min_n = 8
  slices: SliceKey[];
  maps: { id: string; name: string; projection: Projection | null; callouts?: Callout[] }[];
  teams: { id: string; name: string; circuit: 'vct' | 'gc'; circuit_est?: boolean; team_files: Record<string /*map*/, Side[]> }[];
  players: { id: string; name: string; team_id: string; has_profile: boolean }[];
}
export interface Callout { name: string; u: number; v: number }   // u, v in 0-1 minimap space
export interface Projection {           // for game-space grids from the API
  bounds: { min_x: number; max_x: number; min_y: number; max_y: number };   // of the 64x64 game grid
  xMultiplier: number; yMultiplier: number; xScalarToAdd: number; yScalarToAdd: number;
}

// maps/<map>.json: loaded when the map is selected
export interface MapFile { map: string; slices: Partial<Record<SliceKey, MapSlice>> }
export interface MapSlice {
  round_win: Record<Side, Stat>;
  agents: { agent: string; pick_rate: number; win_rate: number; games: number; est?: boolean }[];
  teams: { team_id: string; games: number; map_win: Stat; attack_win: Stat; defence_win: Stat; op_round_rate: Stat }[];
  op_buys_by_round: Record<Side, { round: number | 'OT'; rate: number; n: number; est?: boolean }[]>;  // rounds 1-24, then 'OT'
  op_impact: Record<Side, { round_with_op: Stat; round_without_op: Stat; duel_win: Stat }>;
  op_players: { player_id: string; name: string; team_id: string; op_rounds: number; rounds?: number;
                op_buy_rate: number; op_round_win_rate: Stat; kills_per_op_round: number }[];
  scenarios: Record<Side, Record<Phase, Scenario>>;
  counter_op: Record<Side, Record<Phase, { ability: string; advice: string; casts?: number; win_with: Stat; win_without: Stat }[]>>;
}
export interface Scenario {
  n: number; est?: boolean;
  position: Grid; sightline: Grid; utility?: Grid;
  hotspots: { callout: string | null; share: number; n: number; u: number; v: number }[];  // u, v in 0-1 minimap space
}

// teams/<team_id>.json: only for map-sides with 8+ Op kills (see index.teams[].team_files)
export interface TeamFile { team_id: string; maps: Record<string, { slices: Partial<Record<SliceKey,
  { scenarios: Partial<Record<Side, Record<Phase, Scenario>>>; op_players: MapSlice['op_players'] }>> }> }

// players/<player_id>.json: players with 25+ Op rounds (index.players[].has_profile)
export interface PlayerFile {
  est?: boolean;
  player_id: string; name: string; team_id: string;
  op_buy_by_round: { round: number | 'OT'; rate: number; n: number }[];
  hotspots: (Scenario['hotspots'][number] & { map: string; side: Side })[];
  timing: { '0-20s': Stat; '20-40s': Stat; '40s+': Stat };
  shap_drivers: { feature: string; label: string; shap: number }[];
}
