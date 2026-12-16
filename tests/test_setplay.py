"""Tests for SetPlayRecommender and /recommend-setplays endpoint."""
from fastapi.testclient import TestClient

from src.api.server import app

client = TestClient(app)


def test_recommend_setplays_all_states():
    for side in ("attack", "defense"):
        for state in ("eco", "gun", "ultimate-ready"):
            r = client.post(
                "/recommend-setplays",
                json={
                    "opponent_team": "G2 Esports",
                    "map": "ascent",
                    "side": side,
                    "round_state": state,
                    "top_k": 3,
                },
            )
            assert r.status_code == 200
            body = r.json()
            assert body["same_state_baseline"]["rounds_observed"] > 0
            assert len(body["recommendations"]) > 0
            top = body["recommendations"][0]
            assert 0.0 < top["expected_win_rate"] < 1.0
            assert top["confidence"] in ("High", "Medium", "Low / Baseline-Backed")
