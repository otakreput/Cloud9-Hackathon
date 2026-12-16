"""Tests for Spatiotemporal AgentMovementModel and /predict-positions endpoint."""
import numpy as np
from fastapi.testclient import TestClient

from src.api.server import app

client = TestClient(app)


def test_predict_positions_timeline():
    r_early = client.post(
        "/predict-positions",
        json={
            "map": "ascent",
            "side": "attacker",
            "elapsed_s": 5.0,
            "agents": ["jett", "omen", "sova"],
        },
    )
    assert r_early.status_code == 200
    b_early = r_early.json()
    assert b_early["time_bucket"] == "0-10s"
    assert len(b_early["agents"]) == 3
    for ag in b_early["agents"]:
        assert len(ag["position_grid"]) == 64
        assert np.isclose(np.sum(ag["position_grid"]), 1.0, atol=1e-3)

    r_late = client.post(
        "/predict-positions",
        json={
            "map": "ascent",
            "side": "attacker",
            "elapsed_s": 50.0,
            "agents": ["jett"],
            "team_id": "79",  # Cloud9
        },
    )
    assert r_late.status_code == 200
    b_late = r_late.json()
    assert b_late["time_bucket"] == "45s+"
    # Centroid should shift from early round to late round
    assert b_early["agents"][0]["centroid"] != b_late["agents"][0]["centroid"]
