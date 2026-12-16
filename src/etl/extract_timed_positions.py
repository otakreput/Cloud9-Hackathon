"""Fast extractor for timestamped player positions & velocities from val-ability-supplements."""
from __future__ import annotations

import json
from compression import zstd
from multiprocessing import Pool
from pathlib import Path

import numpy as np
import pandas as pd

from src.config import CACHE_DIR, DATA_DIR


def _read_supp_file(path: Path) -> list[dict]:
    out = []
    with zstd.open(path, "rt", encoding="utf-8") as f:
        for line in f:
            r = json.loads(line)
            if not r.get("in_grid") or r.get("quality") != "ok" or not r.get("interpolated"):
                continue
            interp = r["interpolated"]
            pos = interp.get("position") or {}
            vel = interp.get("velocity") or {}
            if pos.get("x") is None or pos.get("y") is None:
                continue
            out.append({
                "game_id": r.get("game_id"),
                "player_id": r.get("player_id"),
                "occurred_at": r.get("occurred_at"),
                "pos_x": float(pos["x"]),
                "pos_y": float(pos["y"]),
                "vel_x": float(vel.get("x") or 0.0),
                "vel_y": float(vel.get("y") or 0.0),
            })
    return out


def main() -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    supp_files = sorted((DATA_DIR / "val-ability-supplements").glob("*.jsonl.zst"))
    print(f"Streaming {len(supp_files)} supplement files...")

    records = []
    with Pool() as pool:
        for res in pool.imap_unordered(_read_supp_file, supp_files):
            records.extend(res)

    df_pos = pd.DataFrame(records)
    df_pos["ts"] = pd.to_datetime(df_pos["occurred_at"], utc=True, errors="coerce")
    df_pos = df_pos.dropna(subset=["ts", "game_id", "player_id"]).copy()

    # Load round_times to map (game_id, ts) -> (round_seq, elapsed_s)
    df_times = pd.read_parquet(CACHE_DIR / "round_times.parquet")
    df_times["freeze_ts"] = pd.to_datetime(df_times["freezetime_ended_at"], utc=True, errors="coerce")
    df_times = df_times.dropna(subset=["freeze_ts"]).sort_values(["game_id", "freeze_ts"])

    game_times = {}
    for gid, grp in df_times.groupby("game_id", sort=False):
        game_times[gid] = (
            grp["freeze_ts"].to_numpy(),
            grp["round_seq"].to_numpy(),
        )

    matched_rseq = np.full(len(df_pos), -1, dtype=np.int32)
    matched_elapsed = np.full(len(df_pos), -1.0, dtype=np.float64)

    for gid, idx in df_pos.groupby("game_id", sort=False).groups.items():
        if gid not in game_times:
            continue
        f_ts, r_seqs = game_times[gid]
        q_ts = df_pos.loc[idx, "ts"].to_numpy()
        pos_idx = np.searchsorted(f_ts, q_ts, side="right") - 1
        valid = pos_idx >= 0
        if not valid.any():
            continue
        dt_sec = (q_ts[valid] - f_ts[pos_idx[valid]]) / np.timedelta64(1, "s")
        ok = (dt_sec >= 0.0) & (dt_sec <= 140.0)
        valid_indices = np.asarray(idx)[valid][ok]
        matched_rseq[valid_indices] = r_seqs[pos_idx[valid][ok]]
        matched_elapsed[valid_indices] = dt_sec[ok]

    df_pos["round_seq"] = matched_rseq
    df_pos["elapsed_s"] = matched_elapsed
    df_pos = df_pos[df_pos["round_seq"] > 0].drop(columns=["ts", "occurred_at"])

    # Join (game_id, round_seq, player_id) to player_rounds for map, team_id, side, agent
    df_rounds = pd.read_parquet(
        CACHE_DIR / "player_rounds.parquet",
        columns=["game_id", "round_seq", "player_id", "map", "team_id", "side", "agent"],
    )
    df_out = df_pos.merge(df_rounds, on=["game_id", "round_seq", "player_id"], how="inner")
    df_out.to_parquet(CACHE_DIR / "timed_positions.parquet", index=False)
    print(f"Saved {len(df_out):,} timestamped agent positions to data_cache/timed_positions.parquet")


if __name__ == "__main__":
    main()
