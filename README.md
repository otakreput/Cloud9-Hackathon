# Operator Scout — VALORANT Tactical Scouting & Operator Profiler

Built for **Sky's The Limit 2026: Cloud9 x JetBrains Hackathon — Category 1 (VAL/GC)**.

An automated scouting console that turns official GRID VALORANT and Game Changers telemetry into minimap-aligned Operator heatmaps, sniper sightlines, placeable Sentinel utility overlays, time-bucketed angle profiles (`0–20s`, `20–40s`, `40s+`), real Operator duel win rates, live Monte Carlo round simulations, and Empirical Bayes counter-strat recommendations.

## Key Results
- **Corpus:** `857` series · `407,152` player-rounds · `8,191` Op kills · `7,039` Op deaths · `1,333,064` ability casts · `13` maps (`VCT` & `GC`, `2025` & `2026`).
- **Stage 1 Op Ownership Classifier (2025 → 2026 temporal holdout):**
  - Logistic Regression (baseline): `PR-AUC 0.6948` · `ROC-AUC 0.9689` · `Brier 0.0179`
  - LightGBM (Isotonic calibrated): `PR-AUC 0.7756` · `ROC-AUC 0.9832` · `Brier 0.0142`
  - **XGBoost GPU-tuned (Isotonic calibrated):** `PR-AUC 0.7840` · `ROC-AUC 0.9839` · `Brier 0.0140` · `ECE 0.0033`
- **Tactical Impact:** Full-buy Op round WR `55.56%` vs `53.25%` without Op; facing an Op with anti-Op utility `44.92%` WR (`11,529` rounds) vs `16.67%` without (`24` rounds).

---

## Quick Start

### Prerequisites
- **Python 3.14+** with [`uv`](https://docs.astral.sh/uv/) (for the live FastAPI backend & ML pipeline)
- **Node.js 24+** with `npm` (for the React frontend in `web/`)

### Option 1: Frontend Only (Precomputed Real Aggregates)
The included `web/public/data/` directory contains real, minimap-aligned aggregates across all `13` maps, `8` circuit × season slices, `99` team files, and `124` player profiles with per-player TreeSHAP drivers. No Python server is required to explore maps, heatmaps, utility layers, stats, and player profiles:

```bash
cd web
npm ci
npm run dev
```

Open the local URL printed by Vite (default `http://localhost:5173`).

### Option 2: Full Stack (Live Simulator & Set-Play Recommendations)
To power the live **`Simulator`** (`POST /simulate-round`, `GET /team-roster/{team_id}`) and **`Set-plays`** (`POST /recommend-setplays`) tabs, run both servers:

```bash
# Terminal 1 — FastAPI backend (requires models/*.pkl)
uv sync
uv run uvicorn src.api.server:app --reload --port 8000

# Terminal 2 — React frontend
cd web
npm ci
npm run dev
```

- Frontend: `http://localhost:5173` (set `VITE_API_URL` in `web/.env.local` if the API runs on another host/port)
- API Swagger docs: `http://localhost:8000/docs`

> **Note on `models/*.pkl`:** Trained model pickles (`op_classifier_kaggle.pkl`, `spatial_model.pkl`, `setplay_recommender.pkl`, `sim_priors.json`) are excluded from git via `.gitignore`. If the backend is offline, the frontend automatically falls back to saved barrier-drop data.

---

## Running Tests & Builds

```bash
# Backend unit & API integration tests
uv run pytest -v

# Frontend lint, contract tests & production build
cd web
npm run lint
npm test
npm run build
```

---

## Rebuilding Data & Models (Optional, Requires Local GRID Data)

Raw GRID feeds (`stl-hackathon-2026-grid-starter/`) are licensed only for local hackathon use and must never be committed. If you have a local copy next to the repo (or set `STL_DATA_DIR`):

```bash
uv run python -m src.etl.extract_val             # player_rounds, op_kills, ability_casts, map_bounds
uv run python -m src.etl.extract_round_times     # round-ended-freezetime timestamps
uv run python -m src.etl.extract_op_deaths       # deaths while holding an Operator
uv run python -m src.etl.extract_timed_positions # timestamped ability cast positions & velocities
uv run python -m src.run_pipeline --skip-stage1  # features, Stage 2 spatial model, Stage 3 summary
uv run python -m src.models.scouting_engine      # utility_placement.json & op_timing_and_self_scouting.json
uv run python -m src.models.setplay_recommender  # models/setplay_recommender.pkl
uv run python -m src.etl.export_web_data         # real minimap-aligned web/public/data/ + models/sim_priors.json
```

Stage 1 GPU training script & instructions live in [`kaggle/`](kaggle/README.md).

---

## Repository Layout

```text
├── src/
│   ├── etl/        # Streaming GRID ETL & real web/public/data/ exporter
│   ├── models/     # Feature engineering, Stage 1–3 models, set-play recommender, movement model
│   └── api/        # FastAPI server (CORS enabled)
├── web/            # React 19 + Vite + TypeScript + Tailwind scouting console
├── kaggle/         # Self-contained Kaggle GPU training script for Stage 1
├── outputs/        # Precomputed aggregate JSON summaries & integration README
├── tests/          # pytest suite (features, spatial MC, API, set-plays, movement)
└── viz/            # Initial standalone HTML exploration dashboard
```

---

## License & Data Attribution
Source code is licensed under the [MIT License](LICENSE). No raw GRID event feeds or derived Parquet datasets are included in this repository. Map and agent imagery © Riot Games (via VALORANT-API). Aggregated match telemetry sourced from GRID esports data feeds for the Sky's The Limit 2026 Hackathon. Not endorsed by Riot Games.
