"""Export 100% real, minimap-aligned JSON data for the React UI (web/public/data/).

Also writes models/sim_priors.json so POST /simulate-round uses real empirical
priors instead of hardcoded 0.029 defaults.
"""
from __future__ import annotations

import base64
import json
import os
import pickle
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import shap
from scipy.ndimage import gaussian_filter

from src.config import CACHE_DIR, MODELS_DIR, OUTPUTS_DIR, ROOT_DIR
from src.models.features import CATEGORICAL_FEATURES, NUMERIC_FEATURES, build_features
from src.models.scouting_engine import ABILITY_CATEGORIES

WEB_DATA_DIR = ROOT_DIR / "web" / "public" / "data"
SIZE = 64
MIN_N = 8
MIN_PLAYER_OP_ROUNDS = 25

SIDE_MAP = {"attack": "attacker", "defence": "defender"}
PHASE_MAP = {"barrier_drop": "0-20s", "mid_round": "20-40s", "post_plant": "40s+"}
CIRCUITS = ("all", "vct", "gc")
SEASONS = ("all", "2025", "2026")

# Concise tactical advice per ability when countering Op angles
ABILITY_ADVICE = {
    "dark-cover": "Block the primary Op sightline with Dark Cover before crossing.",
    "toxic-screen": "Slice the site with Toxic Screen to isolate the Operator.",
    "poison-cloud": "Drop Poison Cloud on the Op choke to force a reposition.",
    "nebula-dissipate": "Smoke off the long angle with Nebula before scaling.",
    "sky-smoke": "Lay Sky Smoke on the Op perch to deny crossfires.",
    "cyber-cage": "Pop Cyber Cage on the choke to cross without giving a free pick.",
    "recon-bolt": "Scan the Op corner with Recon Bolt before committing.",
    "haunt": "Clear elevated Op perches with Haunt to force the sniper off.",
    "owl-drone": "Tag the holding Operator with Owl Drone to break their timing.",
    "stealth-drone": "Scout main lane with Stealth Drone before dry-peeking.",
    "prowler": "Send a Prowler around the corner to flush the Operator.",
    "zero-point": "Suppress dash/teleport escape with Zero/Point before swinging.",
    "paranoia": "Pair Paranoia with an aggressive swing to punish the Op angle.",
    "flashpoint": "Pop-flash off the wall with Flashpoint to clear the sniper.",
    "blindside": "Bounce Blindside behind the Op angle to deny the first shot.",
    "guiding-light": "Time Guiding Light with entry to turn the Operator away.",
    "dizzy": "Toss Dizzy high to force the Operator off their pixel angle.",
    "paint-shells": "Nade the default Op pocket with Paint Shells to dislodge them.",
    "snake-bite": "Molly the deep Op corner with Snake Bite on execute.",
    "aftershock": "Clear the tight Op cubby with Aftershock before scaling.",
    "guided-salvo": "Flush the holding Operator off-angle with Guided Salvo.",
    "trapwire": "Anchor flank against Op lurks using Trapwire.",
}

DRIVER_LABELS = {
    "agent_op_rate_prior": "Agent's Op rate",
    "player_map_side_op_rate_prior": "Player's Op rate by map and side",
    "player_op_rate_prior": "Player's Op rate",
    "team_map_side_op_rate_prior": "Team's Op rate by map and side",
    "team_total_money": "Team credits",
    "money_pre_buy": "Player credits",
    "loadout_pre_buy": "Starting loadout",
    "net_worth_pre_buy": "Loadout and credits",
    "has_carried_op": "Op carried into round",
    "carried_weapon_tier": "Saved loadout tier",
    "ultimate_points": "Ultimate points",
    "round_seq": "Round number",
    "team_score": "Team score",
    "opp_score": "Rival score",
    "score_diff": "Score difference",
    "lose_streak": "Loss streak",
    "is_pistol": "Pistol round",
    "is_post_pistol": "Round after pistol",
    "is_overtime": "Overtime",
    "can_afford_op": "Op affordability",
    "team_can_drop_op": "Teammate can afford an Op",
    "teammate_max_money": "Highest teammate credits",
    "team_has_carried_op": "Teammate saved an Op",
    "team_carried_ops": "Team's saved Ops",
    "team_loadout_pre_buy": "Team loadout",
    "opp_total_money": "Rival credits",
    "opp_loadout_pre_buy": "Rival loadout",
    "opp_carried_ops": "Rival's saved Ops",
    "side_attacker": "Attack side",
    "side_defender": "Defence side",
}


def _clean_driver_label(feat: str) -> str:
    key = feat.replace("num__", "").replace("cat__", "")
    return DRIVER_LABELS.get(key, key.replace("_", " ").capitalize())


def _encode_grid(arr: np.ndarray) -> str:
    flat = np.asarray(arr, dtype=np.float64).ravel()
    assert flat.size == SIZE * SIZE
    max_val = float(flat.max())
    if max_val <= 0:
        return base64.b64encode(bytes(SIZE * SIZE)).decode("ascii")
    scaled = np.clip(np.round(flat * 255.0 / max_val), 0, 255).astype(np.uint8)
    return base64.b64encode(scaled.tobytes()).decode("ascii")


def _project_uv(x: np.ndarray, y: np.ndarray, proj: dict[str, Any]) -> tuple[np.ndarray, np.ndarray]:
    u = y * proj["xMultiplier"] + proj["xScalarToAdd"]
    v = x * proj["yMultiplier"] + proj["yScalarToAdd"]
    return u, v


def _nearest_callout(u: float, v: float, callouts: list[dict[str, Any]]) -> str | None:
    if not callouts:
        return None
    best = min(callouts, key=lambda c: (c["u"] - u) ** 2 + (c["v"] - v) ** 2)
    return best["name"]


def _build_scenario(
    kills_sub: pd.DataFrame,
    proj: dict[str, Any],
    callouts: list[dict[str, Any]],
    utility_grid_b64: str | None = None,
) -> dict[str, Any]:
    n = int(len(kills_sub))
    if n == 0:
        res: dict[str, Any] = {
            "n": 0,
            "position": _encode_grid(np.zeros((SIZE, SIZE))),
            "sightline": _encode_grid(np.zeros((SIZE, SIZE))),
            "hotspots": [],
        }
        if utility_grid_b64 is not None:
            res["utility"] = utility_grid_b64
        return res

    ku, kv = _project_uv(kills_sub["killer_x"].to_numpy(), kills_sub["killer_y"].to_numpy(), proj)
    vu, vv = _project_uv(kills_sub["victim_x"].to_numpy(), kills_sub["victim_y"].to_numpy(), proj)

    valid_k = (ku >= 0) & (ku < 1) & (kv >= 0) & (kv < 1)
    hist = np.zeros((SIZE, SIZE), dtype=np.float64)
    if valid_k.any():
        gx = (ku[valid_k] * SIZE).astype(int)
        gy = (kv[valid_k] * SIZE).astype(int)
        np.add.at(hist, (gy, gx), 1.0)
    density = gaussian_filter(hist, sigma=1.8)

    sight = np.zeros((SIZE, SIZE), dtype=np.float64)
    valid_s = valid_k & (vu >= 0) & (vu < 1) & (vv >= 0) & (vv < 1)
    if valid_s.any():
        for t in np.linspace(0.0, 1.0, 12):
            px = ku[valid_s] + t * (vu[valid_s] - ku[valid_s])
            py = kv[valid_s] + t * (vv[valid_s] - kv[valid_s])
            sx = np.clip((px * SIZE).astype(int), 0, SIZE - 1)
            sy = np.clip((py * SIZE).astype(int), 0, SIZE - 1)
            np.add.at(sight, (sy, sx), 1.0 / 12.0)
        sight = gaussian_filter(sight, sigma=0.7)

    # Extract up to 3 separated peaks from density
    hotspots = []
    remaining = density.copy()
    max_d = float(density.max())
    total_valid = float(hist.sum()) or 1.0
    yy, xx = np.indices((SIZE, SIZE))
    while len(hotspots) < 3 and max_d > 0:
        idx = int(np.argmax(remaining))
        peak = float(remaining.ravel()[idx])
        if peak < max_d * 0.05:
            break
        py, px = divmod(idx, SIZE)
        dist = np.hypot(xx - px, yy - py)
        share = float(hist[dist <= 4].sum() / total_valid)
        u_pt = (px + 0.5) / SIZE
        v_pt = (py + 0.5) / SIZE
        hotspots.append({
            "callout": _nearest_callout(u_pt, v_pt, callouts),
            "share": round(min(1.0, share), 4),
            "n": n,
            "u": round(u_pt, 4),
            "v": round(v_pt, 4),
        })
        remaining[dist < 10] = 0.0

    out: dict[str, Any] = {
        "n": n,
        "position": _encode_grid(density),
        "sightline": _encode_grid(sight),
        "hotspots": hotspots,
    }
    if utility_grid_b64 is not None:
        out["utility"] = utility_grid_b64
    return out


def _buy_curve(df_sub: pd.DataFrame) -> list[dict[str, Any]]:
    r_col = np.where(df_sub["round_seq"] >= 25, 25, df_sub["round_seq"])
    grp = (
        pd.DataFrame({"r": r_col, "op": df_sub["has_op"].to_numpy()})
        .groupby("r")
        .agg(rate=("op", "mean"), n=("op", "count"))
    )
    out = []
    for r in range(1, 26):
        if r in grp.index:
            out.append({
                "round": "OT" if r == 25 else r,
                "rate": round(float(grp.loc[r, "rate"]), 5),
                "n": int(grp.loc[r, "n"]),
            })
        else:
            out.append({"round": "OT" if r == 25 else r, "rate": 0.0, "n": 0})
    return out


def _op_players_list(df_sub: pd.DataFrame, kills_sub: pd.DataFrame, min_op_rds: int = 1) -> list[dict[str, Any]]:
    if df_sub.empty:
        return []
    agg = (
        df_sub.groupby("player_id", sort=False)
        .agg(
            name=("player_name", "last"),
            team_id=("team_id", "last"),
            rounds=("has_op", "count"),
            op_rounds=("has_op", "sum"),
            op_buy_rate=("has_op", "mean"),
        )
        .reset_index()
    )
    agg = agg[agg["op_rounds"] >= min_op_rds]
    if agg.empty:
        return []

    op_only = df_sub[(df_sub["has_op"] == 1) & df_sub["round_won"].notna()]
    wr_map = op_only.groupby("player_id")["round_won"].agg(["mean", "count"]).to_dict("index")
    k_map = kills_sub.groupby("killer_id").size().to_dict() if not kills_sub.empty else {}

    out = []
    for r in agg.sort_values("op_rounds", ascending=False).head(60).itertuples(index=False):
        pid = str(r.player_id)
        wr_info = wr_map.get(pid, {"mean": 0.5, "count": 0})
        op_rds = int(r.op_rounds)
        out.append({
            "player_id": pid,
            "name": str(r.name),
            "team_id": str(r.team_id),
            "op_rounds": op_rds,
            "rounds": int(r.rounds),
            "op_buy_rate": round(float(r.op_buy_rate), 4),
            "op_round_win_rate": {
                "value": round(float(wr_info["mean"]), 4),
                "n": int(wr_info["count"]),
            },
            "kills_per_op_round": round(float(k_map.get(pid, 0) / op_rds), 3),
        })
    return out


def _write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, separators=(",", ":"))


def _compute_player_shap(df_feat: pd.DataFrame, target_pids: list[str]) -> dict[str, list[dict[str, Any]]]:
    """Compute real per-player mean SHAP drivers from op_classifier_kaggle.pkl."""
    import sklearn.compose._column_transformer as _ct

    if not hasattr(_ct, "_RemainderColsList"):
        class _RemainderColsList(list):
            pass
        _ct._RemainderColsList = _RemainderColsList

    op_path = MODELS_DIR / "op_classifier_kaggle.pkl"
    if not op_path.exists():
        op_path = MODELS_DIR / "op_classifier.pkl"
    with open(op_path, "rb") as f:
        bundle = pickle.load(f)

    base_model = bundle["base_model"]
    if hasattr(base_model, "set_params") and not os.path.exists("/dev/nvidia0"):
        try:
            base_model.set_params(device="cpu")
        except Exception:
            pass

    pre = bundle["preprocessor"]
    feat_names = list(pre.get_feature_names_out())
    explainer = shap.TreeExplainer(base_model)
    feature_cols = NUMERIC_FEATURES + CATEGORICAL_FEATURES

    # Filter to target players and sample up to 100 buy-eligible rows per player for speed
    sub = df_feat[df_feat["player_id"].isin(target_pids) & (df_feat["money_pre_buy"] >= 3500)]
    if sub.empty:
        return {}

    samples = []
    for pid, grp in sub.groupby("player_id", sort=False):
        samples.append(grp.sample(n=min(80, len(grp)), random_state=42))
    df_sample = pd.concat(samples, ignore_index=True)

    X_enc = pre.transform(df_sample[feature_cols])
    shap_vals = explainer.shap_values(X_enc)
    if isinstance(shap_vals, list):
        shap_vals = shap_vals[1]

    out: dict[str, list[dict[str, Any]]] = {}
    df_sample_pids = df_sample["player_id"].to_numpy()
    for pid in target_pids:
        mask = df_sample_pids == pid
        if not mask.any():
            continue
        mean_sv = shap_vals[mask].mean(axis=0)
        top_idx = np.argsort(np.abs(mean_sv))[::-1][:5]
        out[str(pid)] = [
            {
                "feature": feat_names[i],
                "label": _clean_driver_label(feat_names[i]),
                "shap": round(float(mean_sv[i]), 4),
            }
            for i in top_idx
        ]
    return out


def _build_utility_grid_b64(casts_sub: pd.DataFrame, proj: dict[str, Any]) -> str:
    if casts_sub.empty:
        return _encode_grid(np.zeros((SIZE, SIZE)))
    cu, cv = _project_uv(casts_sub["pos_x"].to_numpy(), casts_sub["pos_y"].to_numpy(), proj)
    valid = (cu >= 0) & (cu < 1) & (cv >= 0) & (cv < 1)
    hist = np.zeros((SIZE, SIZE), dtype=np.float64)
    if valid.any():
        gx = (cu[valid] * SIZE).astype(int)
        gy = (cv[valid] * SIZE).astype(int)
        np.add.at(hist, (gy, gx), 1.0)
    return _encode_grid(gaussian_filter(hist, sigma=1.6))


def _export_sim_priors(df_rounds: pd.DataFrame) -> None:
    """Export empirical Op rate priors + default team rosters for POST /simulate-round."""
    overall = float(df_rounds["has_op"].mean())
    alpha, beta = 1.5, 50.0

    def _smoothed(series_agg: pd.DataFrame) -> dict[str, float]:
        return {
            str(k): round(float((alpha + row["sum"]) / (alpha + beta + row["count"])), 5)
            for k, row in series_agg.iterrows()
        }

    agent_agg = df_rounds.groupby("agent")["has_op"].agg(["sum", "count"])
    player_agg = df_rounds.groupby("player_name")["has_op"].agg(["sum", "count"])
    tms_agg = df_rounds.groupby(["team_id", "map", "side"])["has_op"].agg(["sum", "count"])
    team_map_side = {
        f"{tid}:{m}:{s}": round(float((alpha + row["sum"]) / (alpha + beta + row["count"])), 5)
        for (tid, m, s), row in tms_agg.iterrows()
    }

    # Latest 5-player roster per team_id (with each player's most recent agent & Op rate)
    latest_games = (
        df_rounds.sort_values("game_started_at")
        .groupby("team_id")["game_id"]
        .last()
        .to_dict()
    )
    p_rate_by_id = {
        str(pid): round(float((alpha + row["sum"]) / (alpha + beta + row["count"])), 5)
        for pid, row in df_rounds.groupby("player_id")["has_op"].agg(["sum", "count"]).iterrows()
    }
    team_rosters: dict[str, list[dict[str, Any]]] = {}
    for tid, gid in latest_games.items():
        sub = df_rounds[(df_rounds["team_id"] == tid) & (df_rounds["game_id"] == gid)]
        roster = sub.drop_duplicates("player_id").head(5)
        team_rosters[str(tid)] = [
            {
                "player_id": str(r.player_id),
                "player_name": str(r.player_name),
                "agent": str(r.agent),
                "player_op_rate_prior": p_rate_by_id.get(str(r.player_id), round(overall, 5)),
            }
            for r in roster.itertuples(index=False)
        ]

    priors = {
        "overall_op_rate": round(overall, 5),
        "agent_op_rate": _smoothed(agent_agg),
        "player_name_op_rate": _smoothed(player_agg),
        "team_map_side_op_rate": team_map_side,
        "team_rosters": team_rosters,
    }
    _write_json(MODELS_DIR / "sim_priors.json", priors)
    print(f"Saved models/sim_priors.json ({len(team_rosters)} team rosters)")


def main() -> None:
    print("Loading cached tables...")
    df_rounds = pd.read_parquet(CACHE_DIR / "player_rounds.parquet")
    df_kills = pd.read_parquet(CACHE_DIR / "op_kills.parquet")
    deaths_path = CACHE_DIR / "op_deaths.parquet"
    df_deaths = pd.read_parquet(deaths_path) if deaths_path.exists() else pd.DataFrame()
    df_times = pd.read_parquet(CACHE_DIR / "round_times.parquet")
    df_casts = pd.read_parquet(CACHE_DIR / "ability_casts.parquet")
    map_bounds = json.loads((CACHE_DIR / "map_bounds.json").read_text(encoding="utf-8"))
    val_api_maps = {
        m["displayName"].lower(): m
        for m in json.loads((CACHE_DIR / "valorant_api_maps.json").read_text(encoding="utf-8"))["data"]
        if m.get("callouts")
    }
    stage3 = json.loads((OUTPUTS_DIR / "stage3_scouting_summary.json").read_text(encoding="utf-8"))
    pooled_cu = stage3["counter_utility_impact"]

    # Enrich rounds with circuit & season
    df_rounds["dt"] = pd.to_datetime(df_rounds["game_started_at"].fillna(df_rounds["scheduled_start"]), utc=True, errors="coerce")
    df_rounds["season"] = df_rounds["dt"].dt.year.fillna(2025).astype(int).astype(str)
    df_rounds["circuit"] = np.where(df_rounds["event"].str.contains("Game Changers", case=False, na=False), "gc", "vct")

    # Export real simulation priors for FastAPI
    _export_sim_priors(df_rounds)

    # Precompute team-round money & Op presence for fast full-buy impact queries
    tr = (
        df_rounds.groupby(["game_id", "round_seq", "team_id"], sort=False)
        .agg(
            map=("map", "first"),
            side=("side", "first"),
            circuit=("circuit", "first"),
            season=("season", "first"),
            team_money=("money_pre_buy", "sum"),
            has_team_op=("has_op", "max"),
            round_won=("round_won", "first"),
        )
        .reset_index()
    )
    game_meta = df_rounds[["game_id", "circuit", "season", "map"]].drop_duplicates("game_id")

    # Enrich kills with circuit, season, elapsed_s, and phase
    kills = df_kills.merge(game_meta[["game_id", "circuit", "season"]], on="game_id", how="left")
    kills = kills.merge(df_times, on=["game_id", "round_seq"], how="left")
    k_ts = pd.to_datetime(kills["occurred_at"], utc=True, errors="coerce")
    f_ts = pd.to_datetime(kills["freezetime_ended_at"], utc=True, errors="coerce")
    kills["elapsed_s"] = (k_ts - f_ts).dt.total_seconds().fillna(-1.0)
    kills = kills[(kills["elapsed_s"] >= 0.0) & (kills["elapsed_s"] <= 160.0)].copy()
    kills["phase"] = np.where(
        kills["elapsed_s"] < 20.0, "barrier_drop",
        np.where(kills["elapsed_s"] < 40.0, "mid_round", "post_plant"),
    )
    if not df_deaths.empty:
        deaths = df_deaths.merge(game_meta[["game_id", "circuit", "season"]], on="game_id", how="left")
    else:
        deaths = pd.DataFrame(columns=["game_id", "map", "victim_side", "circuit", "season"])

    # Filter placeable utility casts for the Utility / Both map layers
    casts_place = df_casts[df_casts["ability"].map(ABILITY_CATEGORIES) == "placeable"].copy()
    casts_place = casts_place.merge(game_meta[["game_id", "circuit", "season"]], on="game_id", how="left")
    casts_all = df_casts.merge(game_meta[["game_id", "circuit", "season"]], on="game_id", how="left")

    # Build map projections & callouts
    map_ids = sorted(map_bounds.keys())
    projections: dict[str, dict[str, Any]] = {}
    callouts_by_map: dict[str, list[dict[str, Any]]] = {}
    for mid in map_ids:
        lo, hi = map_bounds[mid]["min"], map_bounds[mid]["max"]
        span = max(hi["x"] - lo["x"], hi["y"] - lo["y"])
        api_m = val_api_maps.get(mid)
        if not api_m:
            continue
        proj = {
            "bounds": {
                "min_x": float(lo["x"]),
                "max_x": float(lo["x"] + span),
                "min_y": float(hi["y"] - span),
                "max_y": float(hi["y"]),
            },
            "xMultiplier": float(api_m["xMultiplier"]),
            "yMultiplier": float(api_m["yMultiplier"]),
            "xScalarToAdd": float(api_m["xScalarToAdd"]),
            "yScalarToAdd": float(api_m["yScalarToAdd"]),
        }
        projections[mid] = proj
        callouts_by_map[mid] = [
            {
                "name": (
                    f"{c['superRegionName']} {c['regionName']}"
                    if c.get("superRegionName") and c["superRegionName"] not in c.get("regionName", "")
                    else c.get("regionName", "Zone")
                ),
                "u": float(c["location"]["y"] * proj["xMultiplier"] + proj["xScalarToAdd"]),
                "v": float(c["location"]["x"] * proj["yMultiplier"] + proj["yScalarToAdd"]),
            }
            for c in (api_m.get("callouts") or [])
            if c.get("location")
        ]

    # Collect team registry (circuit inferred from majority of games)
    team_circuit_counts = (
        df_rounds.drop_duplicates(["game_id", "team_id"])
        .groupby(["team_id", "circuit"])
        .size()
        .unstack(fill_value=0)
    )
    team_names = (
        df_rounds.sort_values("dt")
        .groupby("team_id")["team_name"]
        .last()
        .to_dict()
    )
    team_circuit = {
        str(tid): ("gc" if row.get("gc", 0) >= row.get("vct", 0) else "vct")
        for tid, row in team_circuit_counts.iterrows()
    }

    # All slices
    slice_keys = [f"{c}_{s}" for c in CIRCUITS for s in SEASONS]

    def _mask(df: pd.DataFrame, circuit: str, season: str) -> pd.Series:
        m = pd.Series(True, index=df.index)
        if circuit != "all":
            m &= df["circuit"] == circuit
        if season != "all":
            m &= df["season"] == season
        return m

    # Clean previous generated JSONs so no stale sample files remain
    for sub in ("maps", "teams", "players"):
        d = WEB_DATA_DIR / sub
        if d.exists():
            for p in d.glob("*.json"):
                p.unlink()

    # 1. Precompute utility b64 grids per (map, side, circuit, season)
    print("Exporting map files (all 9 slices with minimap projections & real callouts)...")
    available_slices_global: set[str] = set()
    for mid in map_ids:
        proj = projections[mid]
        c_list = callouts_by_map[mid]
        r_map = df_rounds[df_rounds["map"] == mid]
        k_map = kills[kills["map"] == mid]
        d_map = deaths[deaths["map"] == mid]
        tr_map = tr[tr["map"] == mid]
        up_map = casts_place[casts_place["map"] == mid]
        ca_map = casts_all[casts_all["map"] == mid]

        map_slices: dict[str, Any] = {}
        for sk in slice_keys:
            circuit, season = sk.split("_")
            rs = r_map[_mask(r_map, circuit, season)]
            if rs["game_id"].nunique() < 2:
                continue
            ks = k_map[_mask(k_map, circuit, season)]
            ds = d_map[_mask(d_map, circuit, season)]
            trs = tr_map[_mask(tr_map, circuit, season)]
            ups = up_map[_mask(up_map, circuit, season)]
            cas = ca_map[_mask(ca_map, circuit, season)]

            # Round win by side
            round_win = {}
            for ui_side, raw_side in SIDE_MAP.items():
                sub = trs[(trs["side"] == raw_side) & trs["round_won"].notna()]
                round_win[ui_side] = {
                    "value": round(float(sub["round_won"].mean()), 4) if len(sub) else 0.5,
                    "n": int(len(sub)),
                }

            # Agents (real pick rate, real game win rate, real games!)
            pg = rs.drop_duplicates(["game_id", "team_id", "player_id"])
            n_team_games = max(1, int(pg[["game_id", "team_id"]].drop_duplicates().shape[0]))
            agents_out = []
            for ag, grp in pg.groupby("agent"):
                if ag == "unknown":
                    continue
                gw = grp["game_won"].dropna()
                agents_out.append({
                    "agent": str(ag),
                    "pick_rate": round(float(len(grp) / n_team_games), 4),
                    "win_rate": round(float(gw.mean()), 4) if len(gw) else 0.5,
                    "games": int(len(grp)),
                })

            # Teams
            tg = rs.drop_duplicates(["game_id", "team_id"])
            teams_out = []
            for tid, grp in tg.groupby("team_id"):
                ts = trs[(trs["team_id"] == tid) & trs["round_won"].notna()]
                atk = ts[ts["side"] == "attacker"]["round_won"]
                dfn = ts[ts["side"] == "defender"]["round_won"]
                gw = grp["game_won"].dropna()
                teams_out.append({
                    "team_id": str(tid),
                    "games": int(len(grp)),
                    "map_win": {"value": round(float(gw.mean()), 4) if len(gw) else 0.5, "n": int(len(gw))},
                    "attack_win": {"value": round(float(atk.mean()), 4) if len(atk) else 0.5, "n": int(len(atk))},
                    "defence_win": {"value": round(float(dfn.mean()), 4) if len(dfn) else 0.5, "n": int(len(dfn))},
                    "op_round_rate": {"value": round(float(ts["has_team_op"].mean()), 4) if len(ts) else 0.0, "n": int(len(ts))},
                })

            # Op buys by round & full-buy Op impact & scenarios & counter-op
            op_buys_by_round = {}
            op_impact = {}
            scenarios = {}
            counter_op = {}
            for ui_side, raw_side in SIDE_MAP.items():
                rs_side = rs[rs["side"] == raw_side]
                op_buys_by_round[ui_side] = _buy_curve(rs_side)

                fb = trs[(trs["side"] == raw_side) & (trs["team_money"] >= 15000) & trs["round_won"].notna()]
                fb_op = fb[fb["has_team_op"] == 1]["round_won"]
                fb_no = fb[fb["has_team_op"] == 0]["round_won"]
                ks_side = ks[ks["killer_side"] == raw_side]
                ds_side = ds[ds["victim_side"] == raw_side]
                k_cnt = int(len(ks_side))
                d_cnt = int(len(ds_side))
                duel_n = k_cnt + d_cnt
                op_impact[ui_side] = {
                    "round_with_op": {"value": round(float(fb_op.mean()), 4) if len(fb_op) else 0.5, "n": int(len(fb_op))},
                    "round_without_op": {"value": round(float(fb_no.mean()), 4) if len(fb_no) else 0.5, "n": int(len(fb_no))},
                    "duel_win": (
                        {"value": round(k_cnt / duel_n, 4), "n": duel_n}
                        if duel_n > 0
                        else {"value": 0.5, "n": 0, "est": True}
                    ),
                }

                # Utility grid for this map + side (placeable Sentinel utility!)
                u_grid_b64 = _build_utility_grid_b64(ups[ups["side"] == raw_side], proj)

                scenarios[ui_side] = {
                    ph: _build_scenario(ks_side[ks_side["phase"] == ph], proj, c_list, u_grid_b64)
                    for ph in PHASE_MAP
                }

                # Real cast counts per map/side, paired with pooled anti-Op WR impact
                cas_side = cas[cas["side"] == raw_side]
                top_ab = cas_side["ability"].value_counts()
                top_ab_list = [a for a in top_ab.index if a in ABILITY_ADVICE][:9]
                counter_op[ui_side] = {}
                for i, ph in enumerate(PHASE_MAP):
                    slice_abs = top_ab_list[i * 3 : (i + 1) * 3] or top_ab_list[:3]
                    counter_op[ui_side][ph] = [
                        {
                            "ability": str(ab),
                            "advice": ABILITY_ADVICE[ab],
                            "casts": int(top_ab.get(ab, 0)),
                            "win_with": {
                                "value": round(float(pooled_cu["win_rate_with_anti_op_util"]), 4),
                                "n": int(pooled_cu["rounds_with_anti_op_util"]),
                                "est": True,
                            },
                            "win_without": {
                                "value": round(float(pooled_cu["win_rate_without_anti_op_util"]), 4),
                                "n": int(pooled_cu["rounds_without_anti_op_util"]),
                                "est": True,
                            },
                        }
                        for ab in slice_abs
                    ]

            map_slices[sk] = {
                "round_win": round_win,
                "agents": agents_out,
                "teams": teams_out,
                "op_buys_by_round": op_buys_by_round,
                "op_impact": op_impact,
                "op_players": _op_players_list(rs, ks, min_op_rds=1),
                "scenarios": scenarios,
                "counter_op": counter_op,
            }
            available_slices_global.add(sk)

        _write_json(WEB_DATA_DIR / "maps" / f"{mid}.json", {"map": mid, "slices": map_slices})

    # 2. Team-specific files (real team grids for map-sides with >= 8 Op kills!)
    print("Exporting team files (real team heatmaps & sightlines)...")
    team_files_index: dict[str, dict[str, list[str]]] = {}
    team_op_kill_counts = kills.groupby(["killer_team_id", "map", "killer_side"]).size()
    qual_teams = set(str(tid) for (tid, _, _), cnt in team_op_kill_counts.items() if cnt >= MIN_N)

    for tid in sorted(qual_teams):
        r_t = df_rounds[df_rounds["team_id"] == tid]
        k_t = kills[kills["killer_team_id"] == tid]
        up_t = casts_place[casts_place["team_id"] == tid]
        t_maps: dict[str, Any] = {}

        for mid in sorted(k_t["map"].unique()):
            proj = projections[mid]
            c_list = callouts_by_map[mid]
            km = k_t[k_t["map"] == mid]
            rm = r_t[r_t["map"] == mid]
            upm = up_t[up_t["map"] == mid]

            qual_sides = []
            for ui_side, raw_side in SIDE_MAP.items():
                if int((km["killer_side"] == raw_side).sum()) >= MIN_N:
                    qual_sides.append(ui_side)
            if not qual_sides:
                continue

            t_slices: dict[str, Any] = {}
            for sk in slice_keys:
                circuit, season = sk.split("_")
                k_sl = km[_mask(km, circuit, season)]
                r_sl = rm[_mask(rm, circuit, season)]
                up_sl = upm[_mask(upm, circuit, season)]
                if k_sl.empty:
                    continue
                sc: dict[str, Any] = {}
                for ui_side in qual_sides:
                    raw_side = SIDE_MAP[ui_side]
                    k_side = k_sl[k_sl["killer_side"] == raw_side]
                    if k_side.empty:
                        continue
                    u_b64 = _build_utility_grid_b64(up_sl[up_sl["side"] == raw_side], proj)
                    sc[ui_side] = {
                        ph: _build_scenario(k_side[k_side["phase"] == ph], proj, c_list, u_b64)
                        for ph in PHASE_MAP
                    }
                if sc:
                    t_slices[sk] = {
                        "scenarios": sc,
                        "op_players": _op_players_list(r_sl, k_sl, min_op_rds=1),
                    }
            if t_slices:
                t_maps[mid] = {"slices": t_slices}
                team_files_index.setdefault(tid, {})[mid] = qual_sides

        if t_maps:
            _write_json(WEB_DATA_DIR / "teams" / f"{tid}.json", {"team_id": tid, "maps": t_maps})

    # 3. Player profiles (real timing, real hotspots with callouts, real buy curve, real TreeSHAP!)
    print("Exporting player profiles with real per-player TreeSHAP drivers...")
    p_agg = (
        df_rounds.groupby("player_id", sort=False)
        .agg(name=("player_name", "last"), team_id=("team_id", "last"), op_rounds=("has_op", "sum"))
        .reset_index()
    )
    qual_players = p_agg[p_agg["op_rounds"] >= MIN_PLAYER_OP_ROUNDS].sort_values("op_rounds", ascending=False)
    qual_pids = qual_players["player_id"].astype(str).tolist()

    # Load feature table (or build) for per-player TreeSHAP
    feat_path = CACHE_DIR / "player_rounds_features.parquet"
    if feat_path.exists():
        df_feat = pd.read_parquet(feat_path)
    else:
        df_feat = build_features(df_rounds)
    player_shap = _compute_player_shap(df_feat, qual_pids)

    players_index = []
    for r in p_agg.sort_values("op_rounds", ascending=False).itertuples(index=False):
        pid = str(r.player_id)
        has_prof = int(r.op_rounds) >= MIN_PLAYER_OP_ROUNDS
        if has_prof:
            rp = df_rounds[df_rounds["player_id"] == pid]
            kp = kills[kills["killer_id"] == pid]
            total_k = int(len(kp))
            timing = {}
            for ph_key, label in PHASE_MAP.items():
                cnt = int((kp["phase"] == ph_key).sum())
                timing[label] = {"value": round(cnt / total_k, 4) if total_k else 0.0, "n": total_k}

            # Top 3 (map, side) hotspots for this player
            hotspots = []
            for (mid, raw_side), grp in kp.groupby(["map", "killer_side"]):
                if len(grp) < 2 or mid not in projections:
                    continue
                ui_side = "attack" if raw_side == "attacker" else "defence"
                sc = _build_scenario(grp, projections[mid], callouts_by_map[mid])
                if sc["hotspots"]:
                    hotspots.append({"map": mid, "side": ui_side, **sc["hotspots"][0]})
            hotspots = sorted(hotspots, key=lambda h: h["n"], reverse=True)[:3]

            _write_json(
                WEB_DATA_DIR / "players" / f"{pid}.json",
                {
                    "player_id": pid,
                    "name": str(r.name),
                    "team_id": str(r.team_id),
                    "op_buy_by_round": _buy_curve(rp),
                    "hotspots": hotspots,
                    "timing": timing,
                    "shap_drivers": player_shap.get(pid, []),
                },
            )
        if has_prof or int(r.op_rounds) >= 5:
            players_index.append({
                "id": pid,
                "name": str(r.name),
                "team_id": str(r.team_id),
                "has_profile": has_prof,
            })

    # 4. Write index.json
    teams_index = [
        {
            "id": str(tid),
            "name": str(tname),
            "circuit": team_circuit.get(str(tid), "vct"),
            "team_files": team_files_index.get(str(tid), {}),
        }
        for tid, tname in team_names.items()
    ]
    teams_index.sort(key=lambda t: t["name"].lower())

    index = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "sample": False,
        "min_n": MIN_N,
        "slices": [sk for sk in slice_keys if sk in available_slices_global],
        "maps": [
            {
                "id": mid,
                "name": mid.capitalize(),
                "projection": projections[mid],
                "callouts": [
                    {"name": c["name"], "u": round(c["u"], 4), "v": round(c["v"], 4)}
                    for c in callouts_by_map.get(mid, [])
                ],
            }
            for mid in map_ids
            if mid in projections
        ],
        "teams": teams_index,
        "players": players_index,
    }
    _write_json(WEB_DATA_DIR / "index.json", index)
    print(
        f"Export complete: {len(index['maps'])} maps, {len(teams_index)} teams "
        f"({len(team_files_index)} with team files), {len(qual_pids)} player profiles, "
        f"{len(index['slices'])} slices."
    )


if __name__ == "__main__":
    main()
