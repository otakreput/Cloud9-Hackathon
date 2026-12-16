"""Integration tests for the FastAPI live simulation server."""
from fastapi.testclient import TestClient

from src.api.server import app

client = TestClient(app)


def test_health_and_static_endpoints():
    r = client.get("/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert "ascent" in body["maps_loaded"]

    r_sum = client.get("/scouting-summary")
    assert r_sum.status_code == 200
    assert "top_operator_players" in r_sum.json()

    r_mod = client.get("/model-results")
    assert r_mod.status_code == 200
    assert "models" in r_mod.json()

    r_util = client.get("/utility-placement")
    assert r_util.status_code == 200
    assert "team_utility_tendencies" in r_util.json()

    r_time = client.get("/op-timing")
    assert r_time.status_code == 200
    assert "cloud9_self_scouting" in r_time.json()


def test_simulate_round_pistol_vs_full_buy():
    pistol_payload = {
        "map": "ascent",
        "side": "defender",
        "round_seq": 1,
        "players": [
            {"player_name": "p1", "agent": "jett", "money_pre_buy": 800, "player_op_rate_prior": 0.25},
            {"player_name": "p2", "agent": "omen", "money_pre_buy": 800},
            {"player_name": "p3", "agent": "sova", "money_pre_buy": 800},
            {"player_name": "p4", "agent": "killjoy", "money_pre_buy": 800},
            {"player_name": "p5", "agent": "kayo", "money_pre_buy": 800},
        ],
    }
    r_pistol = client.post("/simulate-round", json=pistol_payload)
    assert r_pistol.status_code == 200
    pistol_prob = r_pistol.json()["players"][0]["op_probability"]
    assert pistol_prob < 0.01

    full_buy_payload = {
        "map": "ascent",
        "side": "defender",
        "round_seq": 7,
        "n_draws": 500,
        "players": [
            {"player_name": "p1", "agent": "jett", "money_pre_buy": 6200, "player_op_rate_prior": 0.30},
            {"player_name": "p2", "agent": "omen", "money_pre_buy": 4500},
            {"player_name": "p3", "agent": "sova", "money_pre_buy": 4500},
            {"player_name": "p4", "agent": "killjoy", "money_pre_buy": 4500},
            {"player_name": "p5", "agent": "kayo", "money_pre_buy": 4500},
        ],
    }
    r_buy = client.post("/simulate-round", json=full_buy_payload)
    assert r_buy.status_code == 200
    data = r_buy.json()
    assert data["players"][0]["op_probability"] > pistol_prob
    assert len(data["players"][0]["top_drivers"]) == 3
    assert len(data["simulation"]["position_danger_grid"]) == 64
    assert len(data["simulation"]["sightline_danger_grid"]) == 64
