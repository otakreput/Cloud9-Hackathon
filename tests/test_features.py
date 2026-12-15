"""Unit tests for leakage-free causal feature engineering."""
import numpy as np
import pandas as pd

from src.models.features import PRIOR_ALPHA, PRIOR_BETA, build_features


def _make_sample_rounds() -> pd.DataFrame:
    rows = []
    # Two games, 2 rounds each, 2 teams x 2 players for compact testing
    for g_idx, (gid, ts) in enumerate([("g1", "2025-02-01T10:00:00Z"), ("g2", "2025-03-01T10:00:00Z")]):
        for rseq in (1, 2):
            for tid, opp_won in [("t1", 0), ("t2", 1)]:
                for p_idx, (pid, money, has_op) in enumerate([
                    (f"{tid}_p1", 800 if rseq == 1 else 5200, 1 if (g_idx == 0 and rseq == 2 and tid == "t1") else 0),
                    (f"{tid}_p2", 800 if rseq == 1 else 3900, 0),
                ]):
                    rows.append({
                        "series_id": f"s{g_idx}",
                        "event": "test",
                        "stage": "test",
                        "scheduled_start": ts,
                        "game_id": gid,
                        "map": "ascent",
                        "round_seq": rseq,
                        "team_id": tid,
                        "team_name": tid,
                        "side": "defender" if tid == "t1" else "attacker",
                        "team_score": 0 if rseq == 1 else (1 if tid == "t2" else 0),
                        "player_id": pid,
                        "player_name": pid,
                        "agent": "jett" if p_idx == 0 else "omen",
                        "money_pre_buy": money,
                        "loadout_pre_buy": 800,
                        "net_worth_pre_buy": money + 800,
                        "has_carried_op": 0,
                        "carried_weapon_tier": 1,
                        "carried_weapon": "classic",
                        "ultimate_points": rseq,
                        "spawn_x": 0.0,
                        "spawn_y": 0.0,
                        "has_op": has_op,
                        "money_post_buy": 500,
                        "loadout_post_buy": 5000 if has_op else 1000,
                        "round_won": 0 if tid == "t1" else 1,
                        "game_won": 0 if tid == "t1" else 1,
                        "game_started_at": ts,
                    })
    return pd.DataFrame(rows)


def test_causal_prior_no_future_leakage():
    df = _make_sample_rounds()
    feat = build_features(df)
    p1_rows = feat[feat["player_id"] == "t1_p1"].sort_values(["game_started_at", "round_seq"])
    expected_prior_0 = PRIOR_ALPHA / (PRIOR_ALPHA + PRIOR_BETA)
    expected_prior_1 = PRIOR_ALPHA / (PRIOR_ALPHA + PRIOR_BETA + 1.0)
    # Round 1: 0 prior rounds; Round 2: sees Round 1 (0 Ops in 1 prior round), not itself
    assert np.isclose(p1_rows.iloc[0]["player_op_rate_prior"], expected_prior_0)
    assert np.isclose(p1_rows.iloc[1]["player_op_rate_prior"], expected_prior_1)
    # Third row (g2 r1): now sees 1 Op in 2 prior rounds
    expected_after_g1 = (PRIOR_ALPHA + 1.0) / (PRIOR_ALPHA + PRIOR_BETA + 2.0)
    assert np.isclose(p1_rows.iloc[2]["player_op_rate_prior"], expected_after_g1)


def test_pistol_and_economy_flags():
    df = _make_sample_rounds()
    feat = build_features(df)
    r1 = feat[feat["round_seq"] == 1]
    assert (r1["is_pistol"] == 1).all()
    assert (r1["can_afford_op"] == 0).all()

    r2_p1 = feat[(feat["round_seq"] == 2) & (feat["player_id"] == "t1_p1")].iloc[0]
    assert r2_p1["is_post_pistol"] == 1
    assert r2_p1["can_afford_op"] == 1
    assert r2_p1["teammate_max_money"] == 3900
    assert r2_p1["lose_streak"] == 1
