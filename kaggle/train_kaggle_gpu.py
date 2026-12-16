"""Kaggle GPU Training Script for Stage 1 (Calibrated Op Classifier + SHAP).

Usage on Kaggle (T4 / P100 GPU):
1. Upload `data_cache/player_rounds_features.parquet` (or `player_rounds.parquet`)
   as a **PRIVATE** Kaggle Dataset (required by the GRID data license!).
2. Attach the dataset to a Kaggle Notebook with GPU T4 x2 or P100 enabled.
3. Run this script; outputs are saved to `/kaggle/working/outputs/` and `/kaggle/working/models/`.
"""
from __future__ import annotations

import json
import os
import pickle
from pathlib import Path

import numpy as np
import pandas as pd
import shap
from lightgbm import LGBMClassifier
from sklearn.calibration import CalibratedClassifierCV, calibration_curve
from sklearn.compose import ColumnTransformer
from sklearn.frozen import FrozenEstimator
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, brier_score_loss, roc_auc_score
from sklearn.model_selection import RandomizedSearchCV, TimeSeriesSplit
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from xgboost import XGBClassifier

NUMERIC_FEATURES = [
    "money_pre_buy",
    "loadout_pre_buy",
    "net_worth_pre_buy",
    "has_carried_op",
    "carried_weapon_tier",
    "ultimate_points",
    "round_seq",
    "team_score",
    "opp_score",
    "score_diff",
    "lose_streak",
    "is_pistol",
    "is_post_pistol",
    "is_overtime",
    "can_afford_op",
    "team_can_drop_op",
    "team_total_money",
    "teammate_max_money",
    "team_has_carried_op",
    "team_carried_ops",
    "team_loadout_pre_buy",
    "opp_total_money",
    "opp_loadout_pre_buy",
    "opp_carried_ops",
    "player_op_rate_prior",
    "player_map_side_op_rate_prior",
    "team_map_side_op_rate_prior",
    "agent_op_rate_prior",
]
CATEGORICAL_FEATURES = ["agent", "map", "side"]


def find_input_parquet() -> Path:
    kaggle_input = Path("/kaggle/input")
    if kaggle_input.exists():
        matches = list(kaggle_input.rglob("player_rounds_features.parquet"))
        if matches:
            return matches[0]
    local = Path("data_cache/player_rounds_features.parquet")
    if local.exists():
        return local
    raise FileNotFoundError("Could not find player_rounds_features.parquet in /kaggle/input or data_cache/")


def compute_ece(y_true: np.ndarray, y_prob: np.ndarray, n_bins: int = 10) -> float:
    bins = np.linspace(0.0, 1.0, n_bins + 1)
    bin_ids = np.digitize(y_prob, bins[1:-1])
    ece = 0.0
    n = len(y_true)
    for b in range(n_bins):
        mask = bin_ids == b
        if mask.any():
            ece += (mask.sum() / n) * abs(y_true[mask].mean() - y_prob[mask].mean())
    return float(ece)


def eval_metrics(y_true: np.ndarray, y_prob: np.ndarray) -> dict:
    prob_true, prob_pred = calibration_curve(y_true, y_prob, n_bins=10, strategy="quantile")
    return {
        "pr_auc": float(average_precision_score(y_true, y_prob)),
        "roc_auc": float(roc_auc_score(y_true, y_prob)),
        "brier_score": float(brier_score_loss(y_true, y_prob)),
        "ece": compute_ece(y_true, y_prob, n_bins=10),
        "reliability_curve": [
            {"mean_pred": float(p), "frac_pos": float(t)}
            for p, t in zip(prob_pred, prob_true)
        ],
    }


def main() -> None:
    parquet_path = find_input_parquet()
    print(f"Loading features from {parquet_path}...")
    df = pd.read_parquet(parquet_path)

    out_dir = Path("/kaggle/working/outputs") if Path("/kaggle/working").exists() else Path("outputs")
    mod_dir = Path("/kaggle/working/models") if Path("/kaggle/working").exists() else Path("models")
    out_dir.mkdir(parents=True, exist_ok=True)
    mod_dir.mkdir(parents=True, exist_ok=True)

    train_df = df[df["year"] <= 2025].copy()
    future_df = df[df["year"] >= 2026].copy()
    split_idx = int(0.35 * len(future_df))
    cal_df = future_df.iloc[:split_idx].copy()
    test_df = future_df.iloc[split_idx:].copy()

    cols = NUMERIC_FEATURES + CATEGORICAL_FEATURES
    X_train, y_train = train_df[cols], train_df["has_op"].to_numpy()
    X_cal, y_cal = cal_df[cols], cal_df["has_op"].to_numpy()
    X_test, y_test = test_df[cols], test_df["has_op"].to_numpy()

    pre = ColumnTransformer([
        ("num", StandardScaler(), NUMERIC_FEATURES),
        ("cat", OneHotEncoder(handle_unknown="ignore", sparse_output=False), CATEGORICAL_FEATURES),
    ])
    X_train_enc = pre.fit_transform(X_train)
    X_cal_enc = pre.transform(X_cal)
    X_test_enc = pre.transform(X_test)
    feat_names = list(pre.get_feature_names_out())

    # Detect CUDA GPU for XGBoost
    use_gpu = os.path.exists("/dev/nvidia0") or os.environ.get("CUDA_VISIBLE_DEVICES", "") != ""
    xgb_device = "cuda" if use_gpu else "cpu"
    print(f"Training XGBoost on device={xgb_device} with RandomizedSearchCV...")

    base_xgb = XGBClassifier(
        tree_method="hist",
        device=xgb_device,
        eval_metric="logloss",
        random_state=42,
    )
    param_dist = {
        "n_estimators": [300, 500, 800],
        "learning_rate": [0.02, 0.04, 0.06],
        "max_depth": [4, 5, 6, 8],
        "subsample": [0.7, 0.85, 1.0],
        "colsample_bytree": [0.7, 0.85, 1.0],
        "min_child_weight": [1, 5, 10],
    }
    search = RandomizedSearchCV(
        base_xgb,
        param_distributions=param_dist,
        n_iter=15,
        scoring="average_precision",
        cv=TimeSeriesSplit(n_splits=3),
        random_state=42,
        verbose=1,
    )
    search.fit(X_train_enc, y_train)
    best_xgb = search.best_estimator_
    print("Best XGBoost params:", search.best_params_)

    xgb_cal = CalibratedClassifierCV(FrozenEstimator(best_xgb), method="isotonic")
    xgb_cal.fit(X_cal_enc, y_cal)

    # Also train LightGBM + LogisticRegression for comparison
    lr = LogisticRegression(max_iter=1000).fit(X_train_enc, y_train)
    lgbm = LGBMClassifier(
        n_estimators=600, learning_rate=0.04, num_leaves=31,
        subsample=0.8, colsample_bytree=0.8, random_state=42, n_jobs=-1, verbose=-1
    ).fit(X_train_enc, y_train)
    lgbm_cal = CalibratedClassifierCV(FrozenEstimator(lgbm), method="isotonic").fit(X_cal_enc, y_cal)

    results = {
        "xgb_device": xgb_device,
        "xgb_best_params": search.best_params_,
        "models": {
            "logistic_regression": eval_metrics(y_test, lr.predict_proba(X_test_enc)[:, 1]),
            "lightgbm_calibrated": eval_metrics(y_test, lgbm_cal.predict_proba(X_test_enc)[:, 1]),
            "xgboost_gpu_tuned_calibrated": eval_metrics(y_test, xgb_cal.predict_proba(X_test_enc)[:, 1]),
        },
    }
    print(json.dumps(results["models"], indent=2))

    # SHAP on best tuned XGBoost
    explainer = shap.TreeExplainer(best_xgb)
    sample_idx = np.random.default_rng(42).choice(len(X_test_enc), size=min(2000, len(X_test_enc)), replace=False)
    shap_vals = explainer.shap_values(X_test_enc[sample_idx])
    mean_abs = np.abs(shap_vals).mean(axis=0)
    top_idx = np.argsort(mean_abs)[::-1][:15]
    results["global_shap_top15"] = [
        {"feature": feat_names[i], "mean_abs_shap": float(mean_abs[i])} for i in top_idx
    ]

    with open(out_dir / "kaggle_stage1_results.json", "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2)
    with open(mod_dir / "op_classifier_kaggle.pkl", "wb") as f:
        pickle.dump({"preprocessor": pre, "base_model": best_xgb, "calibrated_model": xgb_cal}, f)


if __name__ == "__main__":
    main()
