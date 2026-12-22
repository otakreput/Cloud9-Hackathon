"""FastAPI server for live interactive Operator profiling & Monte Carlo danger simulations."""
from __future__ import annotations

import json
import os
import pickle
from functools import lru_cache
from typing import Any

import numpy as np
import pandas as pd
import shap
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from src.config import MODELS_DIR, OUTPUTS_DIR, OVERTIME_START_ROUND, PISTOL_ROUNDS

app = FastAPI(
    title="VALORANT Operator Profiler & Monte Carlo API",
    version="0.1.0",
    description="Live Stage 1 (Calibrated Op Classifier + SHAP) and Stage 2 (Monte Carlo Spatial Danger) API.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _normalize_agent(name: str) -> str:
    low = name.strip().lower()
    if low in ("kayo", "kay-o", "kay/o"):
        return "kay/o"
    return low


@lru_cache(maxsize=1)
def _load_sim_priors() -> dict[str, Any]:
    path = MODELS_DIR / "sim_priors.json"
    if not path.exists():
        return {
            "overall_op_rate": 0.029,
            "agent_op_rate": {},
            "player_name_op_rate": {},
            "team_map_side_op_rate": {},
            "team_rosters": {},
        }
    with open(path, encoding="utf-8") as f:
        return json.load(f)


class PlayerInput(BaseModel):
    player_name: str
    agent: str
    money_pre_buy: int = Field(ge=0, le=16000)
    has_carried_op: int = Field(default=0, ge=0, le=1)
    carried_weapon_tier: int = Field(default=1, ge=0, le=5)
    ultimate_points: int = Field(default=0, ge=0, le=10)
    player_op_rate_prior: float | None = Field(default=None, ge=0.0, le=1.0)


class RoundSimRequest(BaseModel):
    map: str
    side: str = Field(pattern="^(attacker|defender)$")
    team_id: str | None = None
    round_seq: int = Field(default=5, ge=1)
    team_score: int = Field(default=2, ge=0)
    opp_score: int = Field(default=2, ge=0)
    lose_streak: int = Field(default=0, ge=0)
    opp_total_money: int = Field(default=20000, ge=0)
    opp_carried_ops: int = Field(default=0, ge=0, le=5)
    n_draws: int = Field(default=1000, ge=100, le=10000)
    players: list[PlayerInput] = Field(min_length=1, max_length=5)


class SetPlayRequest(BaseModel):
    opponent_team: str
    map: str
    side: str = Field(pattern="^(attack|defense)$")
    round_state: str = Field(pattern="^(eco|gun|ultimate-ready)$")
    top_k: int = Field(default=5, ge=1, le=10)


class MovementRequest(BaseModel):
    map: str
    side: str = Field(pattern="^(attacker|defender)$")
    elapsed_s: float = Field(ge=0.0, le=140.0)
    agents: list[str] = Field(min_length=1, max_length=5)
    team_id: str | None = None


@lru_cache(maxsize=1)
def _load_movement_model() -> Any:
    path = MODELS_DIR / "movement_model.pkl"
    if not path.exists():
        raise HTTPException(status_code=404, detail="movement_model.pkl not found")
    with open(path, "rb") as f:
        return pickle.load(f)


@lru_cache(maxsize=1)
def _load_setplay_recommender() -> Any:
    path = MODELS_DIR / "setplay_recommender.pkl"
    if not path.exists():
        raise HTTPException(status_code=404, detail="setplay_recommender.pkl not found")
    with open(path, "rb") as f:
        return pickle.load(f)


@lru_cache(maxsize=1)
def _load_models() -> tuple[dict[str, Any], Any, Any]:
    # Compatibility shim for Kaggle scikit-learn 1.6.x -> local 1.10.x ColumnTransformer pickles
    import sklearn.compose._column_transformer as _ct
    if not hasattr(_ct, "_RemainderColsList"):
        class _RemainderColsList(list):
            pass
        _ct._RemainderColsList = _RemainderColsList

    op_path = MODELS_DIR / "op_classifier_kaggle.pkl"
    if not op_path.exists():
        op_path = MODELS_DIR / "op_classifier.pkl"
    with open(op_path, "rb") as f:
        op_bundle = pickle.load(f)

    # Ensure CPU inference works even if model was trained on Kaggle CUDA GPU
    base_model = op_bundle["base_model"]
    if hasattr(base_model, "set_params") and not os.path.exists("/dev/nvidia0"):
        try:
            base_model.set_params(device="cpu")
        except Exception:
            pass

    with open(MODELS_DIR / "spatial_model.pkl", "rb") as f:
        spatial_model = pickle.load(f)

    explainer = shap.TreeExplainer(base_model)
    return op_bundle, spatial_model, explainer


@app.get("/health")
def health() -> dict[str, Any]:
    op_bundle, spatial_model, _ = _load_models()
    return {
        "status": "ok",
        "maps_loaded": sorted(spatial_model.map_bounds.keys()),
        "team_spatial_models": len(spatial_model.team_position_grids),
        "classifier_type": type(op_bundle["base_model"]).__name__,
    }


@app.get("/scouting-summary")
def scouting_summary() -> dict[str, Any]:
    path = OUTPUTS_DIR / "stage3_scouting_summary.json"
    if not path.exists():
        raise HTTPException(status_code=404, detail="stage3_scouting_summary.json not found")
    with open(path, encoding="utf-8") as f:
        return json.load(f)


@app.get("/model-results")
def model_results() -> dict[str, Any]:
    path = OUTPUTS_DIR / "kaggle_stage1_results.json"
    if not path.exists():
        path = OUTPUTS_DIR / "stage1_op_classifier.json"
    if not path.exists():
        raise HTTPException(status_code=404, detail="Stage 1 results JSON not found")
    with open(path, encoding="utf-8") as f:
        return json.load(f)


@app.get("/utility-placement")
def utility_placement() -> dict[str, Any]:
    path = OUTPUTS_DIR / "utility_placement.json"
    if not path.exists():
        raise HTTPException(status_code=404, detail="utility_placement.json not found")
    with open(path, encoding="utf-8") as f:
        return json.load(f)


@app.get("/op-timing")
def op_timing() -> dict[str, Any]:
    path = OUTPUTS_DIR / "op_timing_and_self_scouting.json"
    if not path.exists():
        raise HTTPException(status_code=404, detail="op_timing_and_self_scouting.json not found")
    with open(path, encoding="utf-8") as f:
        return json.load(f)


@app.get("/spatial-baseline/{map_name}/{side}")
def spatial_baseline(map_name: str, side: str, team_id: str | None = None) -> dict[str, Any]:
    _, spatial_model, _ = _load_models()
    m = map_name.lower()
    s = side.lower()
    if s not in ("attacker", "defender") or m not in spatial_model.map_bounds:
        raise HTTPException(status_code=404, detail=f"Unknown map/side: {map_name}/{side}")
    pos_grid = spatial_model.get_position_distribution(m, s, team_id)
    sight_grid = spatial_model.sightline_grids.get((m, s), np.zeros_like(pos_grid))
    return {
        "map": m,
        "side": s,
        "team_id": team_id,
        "bins": spatial_model.bins,
        "position_kde_grid": pos_grid.tolist(),
        "sightline_grid": sight_grid.tolist(),
    }


@app.get("/team-roster/{team_id}")
def team_roster(team_id: str) -> dict[str, Any]:
    priors = _load_sim_priors()
    roster = priors.get("team_rosters", {}).get(str(team_id))
    if not roster:
        raise HTTPException(status_code=404, detail=f"No roster found for team_id={team_id}")
    return {"team_id": str(team_id), "players": roster}


@app.post("/simulate-round")
def simulate_round(req: RoundSimRequest) -> dict[str, Any]:
    op_bundle, spatial_model, explainer = _load_models()
    priors = _load_sim_priors()
    overall_prior = float(priors.get("overall_op_rate", 0.029))
    agent_priors = priors.get("agent_op_rate", {})
    player_priors = priors.get("player_name_op_rate", {})
    tms_priors = priors.get("team_map_side_op_rate", {})

    m = req.map.lower()
    s = req.side.lower()
    if m not in spatial_model.map_bounds:
        raise HTTPException(status_code=404, detail=f"Unknown map: {req.map}")

    team_prior = (
        float(tms_priors.get(f"{req.team_id}:{m}:{s}", overall_prior))
        if req.team_id
        else overall_prior
    )

    moneys = [p.money_pre_buy for p in req.players]
    total_money = sum(moneys)
    carried_ops = sum(p.has_carried_op for p in req.players)
    total_loadout = sum(4700 if p.has_carried_op else 1000 for p in req.players)

    rows = []
    for i, p in enumerate(req.players):
        other_moneys = [m_val for j, m_val in enumerate(moneys) if j != i]
        teammate_max = max(other_moneys) if other_moneys else 0
        loadout = 4700 if p.has_carried_op else 1000
        norm_agent = _normalize_agent(p.agent)
        ag_prior = float(agent_priors.get(norm_agent, overall_prior))
        p_prior = (
            float(p.player_op_rate_prior)
            if p.player_op_rate_prior is not None
            else float(player_priors.get(p.player_name, overall_prior))
        )
        rows.append({
            "money_pre_buy": p.money_pre_buy,
            "loadout_pre_buy": loadout,
            "net_worth_pre_buy": p.money_pre_buy + loadout,
            "has_carried_op": p.has_carried_op,
            "carried_weapon_tier": p.carried_weapon_tier,
            "ultimate_points": p.ultimate_points,
            "round_seq": req.round_seq,
            "team_score": req.team_score,
            "opp_score": req.opp_score,
            "score_diff": req.team_score - req.opp_score,
            "lose_streak": req.lose_streak,
            "is_pistol": int(req.round_seq in PISTOL_ROUNDS),
            "is_post_pistol": int(req.round_seq in {2, 14}),
            "is_overtime": int(req.round_seq >= OVERTIME_START_ROUND),
            "can_afford_op": int(p.money_pre_buy >= 4700 or p.has_carried_op == 1),
            "team_can_drop_op": int(teammate_max >= 4700),
            "team_total_money": total_money,
            "teammate_max_money": teammate_max,
            "team_has_carried_op": int((carried_ops - p.has_carried_op) > 0),
            "team_carried_ops": carried_ops,
            "team_loadout_pre_buy": total_loadout,
            "opp_total_money": req.opp_total_money,
            "opp_loadout_pre_buy": req.opp_total_money,
            "opp_carried_ops": req.opp_carried_ops,
            "player_op_rate_prior": p_prior,
            "player_map_side_op_rate_prior": p_prior,
            "team_map_side_op_rate_prior": team_prior,
            "agent_op_rate_prior": ag_prior,
            "agent": norm_agent,
            "map": m,
            "side": s,
        })

    X_enc = op_bundle["preprocessor"].transform(pd.DataFrame(rows))
    probs = op_bundle["calibrated_model"].predict_proba(X_enc)[:, 1].tolist()
    shap_vals = explainer.shap_values(X_enc)
    if isinstance(shap_vals, list):
        shap_vals = shap_vals[1]
    feat_names = list(op_bundle["preprocessor"].get_feature_names_out())

    player_results = []
    for i, p in enumerate(req.players):
        top3_idx = np.argsort(np.abs(shap_vals[i]))[::-1][:3]
        player_results.append({
            "player_name": p.player_name,
            "agent": p.agent,
            "op_probability": round(float(probs[i]), 4),
            "top_drivers": [
                {"feature": feat_names[j], "shap": round(float(shap_vals[i][j]), 4)}
                for j in top3_idx
            ],
        })

    sim = spatial_model.simulate_round_danger(
        player_op_probs=probs,
        map_name=m,
        side=s,
        team_id=req.team_id,
        n_draws=req.n_draws,
    )

    return {"players": player_results, "simulation": sim}


@app.post("/recommend-setplays")
def recommend_setplays(req: SetPlayRequest) -> dict[str, Any]:
    rec = _load_setplay_recommender()
    return rec.recommend(
        opponent_team=req.opponent_team,
        map_name=req.map,
        side=req.side,
        round_state=req.round_state,
        top_k=req.top_k,
    )


@app.post("/predict-positions")
def predict_positions(req: MovementRequest) -> dict[str, Any]:
    model = _load_movement_model()
    if req.map.lower() not in model.map_bounds:
        raise HTTPException(status_code=404, detail=f"Unknown map: {req.map}")
    return model.predict_positions(
        map_name=req.map,
        side=req.side,
        elapsed_s=req.elapsed_s,
        agents=req.agents,
        team_id=req.team_id,
    )
