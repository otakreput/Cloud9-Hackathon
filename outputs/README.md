# Outputs & Live Simulation Integration Guide

This folder contains the precomputed aggregate JSONs from our 3-stage VALORANT ML pipeline (`857` series, `407,152` player-rounds, `8,191` Operator kills, `1,333,064` ability casts), plus instructions for connecting to the live interactive FastAPI backend (`src/api/server.py`).

---

## 1. Static JSON Files in `outputs/`

All `64×64` spatial grids are oriented **north-up**: `grid[row][col]` where `row = 0` is north/top (`max y`) and `col = 0` is west/left (`min x`).

### `kaggle_stage1_results.json` — Stage 1 Model Performance & SHAP
Trained on 2025 matches and evaluated on a strict 2026 temporal holdout (`2.864%` positive Op rate):
- `models`: Metrics (`pr_auc`, `roc_auc`, `brier_score`, `ece`, `reliability_curve`) for:
  - `logistic_regression` (baseline): `PR-AUC = 0.6948`, `ROC-AUC = 0.9689`
  - `lightgbm_calibrated`: `PR-AUC = 0.7756`, `ROC-AUC = 0.9832`
  - `xgboost_gpu_tuned_calibrated` (selected): `PR-AUC = 0.7840`, `ROC-AUC = 0.9839`, `Brier = 0.0140`, `ECE = 0.0033`
- `global_shap_top15`: Top 15 features driving Operator buys (`[{feature, mean_abs_shap}]`).

### `stage2_spatial_danger.json` — Stage 2 Map KDEs & Sightlines
- `bins`: `64`
- `maps[map_name][side]` (e.g., `maps["ascent"]["defender"]`):
  - `op_kill_count`: Number of Operator kills in that `(map, side)` slice.
  - `position_kde_grid`: `64×64` probability density of where the OPer stands.
  - `sightline_grid`: `64×64` density of killer → victim sniper sightline rays.

> **UI Tip:** Normalize each `64×64` grid by `max(grid)` before mapping to color/opacity, and make cells `< 5%` of max transparent so the minimap underneath stays readable.

### `stage3_scouting_summary.json` — Stage 3 Scouting & Tactical Impact
- `agent_pick_rates_by_map`: `{map: {agent: pick_rate}}`
- `team_map_stats`: List of `{team_id, team_name, map, games, game_win_rate, atk_round_win_rate, def_round_win_rate, op_round_rate}`
- `full_buy_win_rate_impact`: `{op_round_win_rate: 0.5556, non_op_round_win_rate: 0.5325, delta, full_buy_rounds_count}`
- `counter_utility_impact`: `{rounds_facing_op, win_rate_with_anti_op_util: 0.4492, win_rate_without_anti_op_util: 0.1667, top_anti_op_abilities}`
- `top_operator_players`: Top 30 players (`player_name, latest_team, rounds, op_rounds, op_rate, op_kills, op_first_kills`)

### `sample_monte_carlo.json` — Example Simulation Output
Sample output from `SpatialOpDangerModel.simulate_round_danger()` showing the exact payload shape for `position_danger_grid`, `sightline_danger_grid`, `expected_ops`, `p_at_least_one_op`, and `top_hotspots`.

### `utility_placement.json` — Placeable-First Utility Placement Engine
- `categories_priority`: `["placeable", "recon", "smoke", "stall", "flash"]`
- `global_heatmaps[map][side][category]`: `64×64` spatial density grids.
- `team_utility_tendencies`: Top tendencies with hard evidence (`rounds_used`, `total_rounds`, `frequency`, `evidence_text`, e.g., *"G2 Esports uses turret (placeable) at Zone (26, 18) in 41/42 rounds (98%) on icebox (defender)"*).

### `op_timing_and_self_scouting.json` — `0–20s / 20–40s / 40s+` Op Angles & Cloud9 Self-Scouting
- `global_timing_grids[map][side][bucket]`: `64×64` Op angle grids for `"0-20s"`, `"20-40s"`, `"40s+"`.
- `team_op_timing_profiles`: Per-team Op kill timing breakdown (`pct_0_20s`, `pct_20_40s`, `pct_40s_plus`, `counts`).
- `cloud9_self_scouting`: Cloud9 (`79`) & Cloud9 GC (`3429`) Op timing & predictable utility habits.
- `anti_strat_targets`: Top opponent `placeable` utility tendencies for Cloud9 anti-stratting.

---

## 2. Live Interactive API (`models/` + FastAPI)

To power live interactive sliders (e.g., changing a player's credits, agent, map, or side and re-running Stage 1 + SHAP + Stage 2 Monte Carlo):

### Setup
1. Place the two shared model files into `models/` (not tracked in git):
   - `models/op_classifier_kaggle.pkl`
   - `models/spatial_model.pkl`
2. Start the server:
   ```bash
   uv sync
   uv run uvicorn src.api.server:app --reload --port 8000
   ```
3. Open `http://localhost:8000/docs` for interactive Swagger docs. CORS is enabled (`allow_origins=["*"]`).

### Endpoints
- `GET /health` — Server status, loaded maps, and classifier type.
- `GET /scouting-summary` — Serves `outputs/stage3_scouting_summary.json`.
- `GET /model-results` — Serves `outputs/kaggle_stage1_results.json`.
- `GET /spatial-baseline/{map_name}/{side}?team_id=...` — Static `64×64` KDE & sightline grids (blended with team history if `team_id` is provided and has ≥8 Op kills).
- `POST /simulate-round` — Runs live Stage 1 + SHAP + Stage 2 Monte Carlo:

**Example Request (`POST /simulate-round`):**
```json
{
  "map": "ascent",
  "side": "defender",
  "round_seq": 7,
  "team_score": 3,
  "opp_score": 3,
  "lose_streak": 0,
  "n_draws": 1000,
  "players": [
    {"player_name": "oxy", "agent": "jett", "money_pre_buy": 6200, "player_op_rate_prior": 0.25},
    {"player_name": "p2", "agent": "omen", "money_pre_buy": 4500},
    {"player_name": "p3", "agent": "sova", "money_pre_buy": 4500},
    {"player_name": "p4", "agent": "killjoy", "money_pre_buy": 4500},
    {"player_name": "p5", "agent": "kayo", "money_pre_buy": 4500}
  ]
}
```

**Response Shape:**
- `players`: `[{player_name, agent, op_probability, top_drivers: [{feature, shap}]}]`
- `simulation`: `{expected_ops, p_at_least_one_op, position_danger_grid (64×64), sightline_danger_grid (64×64), top_hotspots}`
