"""End-to-end orchestrator for Stages 1, 2, and 3 of the VALORANT ML pipeline."""
from __future__ import annotations

import argparse
import json
import pickle

import pandas as pd

from src.config import CACHE_DIR, MODELS_DIR, OUTPUTS_DIR
from src.models.features import build_features
from src.models.op_classifier import train_and_evaluate
from src.models.spatial_model import train_and_export_spatial
from src.models.tactical_impact import compute_tactical_impact


def main(skip_stage1: bool = False) -> None:
    print("Loading cached parquet tables...")
    df_rounds = pd.read_parquet(CACHE_DIR / "player_rounds.parquet")
    df_kills = pd.read_parquet(CACHE_DIR / "op_kills.parquet")
    df_casts = pd.read_parquet(CACHE_DIR / "ability_casts.parquet")
    with open(CACHE_DIR / "map_bounds.json", encoding="utf-8") as f:
        map_bounds = json.load(f)

    print(f"Building leakage-free features for {len(df_rounds):,} player-rounds...")
    df_feat = build_features(df_rounds)
    df_feat.to_parquet(CACHE_DIR / "player_rounds_features.parquet", index=False)
    print(f"Saved {CACHE_DIR / 'player_rounds_features.parquet'}")

    if not skip_stage1:
        print("Running Stage 1: Calibrated Op Ownership Classifier...")
        s1 = train_and_evaluate(df_feat)
        print(f"Stage 1 complete. Best model: {s1['best_model']}")
        for m_name, metrics in s1["models"].items():
            print(
                f"  {m_name:22s} | PR-AUC={metrics['pr_auc']:.4f} | "
                f"ROC-AUC={metrics['roc_auc']:.4f} | Brier={metrics['brier_score']:.4f} | "
                f"ECE={metrics['ece']:.4f}"
            )
    else:
        print("Skipping Stage 1 local training (use kaggle/train_kaggle_gpu.py on Kaggle GPU).")

    print("Running Stage 2: Conditional Spatial KDE & Sightline Model...")
    s2 = train_and_export_spatial(df_kills, map_bounds)
    print(f"Stage 2 complete: {s2['map_side_pairs']} map/side pairs, {s2['team_specific_models']} team models.")

    with open(MODELS_DIR / "spatial_model.pkl", "rb") as f:
        spatial_model = pickle.load(f)

    print("Running Stage 3: Tactical Counter-Utility & Win-Rate Impact...")
    s3 = compute_tactical_impact(df_rounds, df_kills, df_casts, spatial_model)
    fb = s3["full_buy_win_rate_impact"]
    cu = s3["counter_utility_impact"]
    print(
        f"Stage 3 complete. Full-buy Op WR={fb['op_round_win_rate']:.3%} vs "
        f"No-Op WR={fb['non_op_round_win_rate']:.3%}"
    )
    if cu:
        print(
            f"  Vs-Op WR with anti-Op util={cu['win_rate_with_anti_op_util']:.3%} "
            f"({cu['rounds_with_anti_op_util']} rds) vs without="
            f"{cu['win_rate_without_anti_op_util']:.3%} ({cu['rounds_without_anti_op_util']} rds)"
        )

    # Export a sample Monte Carlo simulation for UI teammate reference
    sample_mc = spatial_model.simulate_round_danger(
        player_op_probs=[0.62, 0.04, 0.02, 0.01, 0.01],
        map_name="ascent" if "ascent" in map_bounds else next(iter(map_bounds)),
        side="defender",
        n_draws=1000,
    )
    with open(OUTPUTS_DIR / "sample_monte_carlo.json", "w", encoding="utf-8") as f:
        json.dump(sample_mc, f)
    print("All outputs written to outputs/.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--skip-stage1",
        action="store_true",
        help="Export features and run Stages 2 & 3 only (train Stage 1 on Kaggle GPU).",
    )
    args = parser.parse_args()
    main(skip_stage1=args.skip_stage1)
