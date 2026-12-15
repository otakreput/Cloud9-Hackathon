"""Unit tests for Stage 2 spatial KDE & Monte Carlo convergence."""
import numpy as np
import pandas as pd

from src.models.spatial_model import GRID_BINS, SpatialOpDangerModel


def test_monte_carlo_convergence():
    bounds = {"ascent": {"min": {"x": -5000.0, "y": -5000.0}, "max": {"x": 5000.0, "y": 5000.0}}}
    df_kills = pd.DataFrame([
        {
            "map": "ascent",
            "killer_side": "defender",
            "killer_team_id": "t1",
            "killer_x": 100.0 + i * 50.0,
            "killer_y": 200.0 - i * 30.0,
            "victim_x": 1500.0,
            "victim_y": -1000.0,
        }
        for i in range(10)
    ])
    model = SpatialOpDangerModel(map_bounds=bounds, bins=GRID_BINS).fit(df_kills)
    probs = [0.60, 0.05, 0.02, 0.01, 0.02]
    sim = model.simulate_round_danger(probs, map_name="ascent", side="defender", n_draws=5000, seed=123)

    assert np.isclose(sim["expected_ops"], sum(probs), atol=0.03)
    assert np.allclose(sim["empirical_player_op_freq"], probs, atol=0.025)
    grid_sum = np.sum(sim["position_danger_grid"])
    assert np.isclose(grid_sum, sim["expected_ops"], atol=1e-6)
