"""Fast extractor for round-ended-freezetime timestamps across all VALORANT series."""
from __future__ import annotations

import csv
import json
from compression import zstd
from multiprocessing import Pool

import pandas as pd

from src.config import CACHE_DIR, DATA_DIR


def _extract_series_times(row: dict[str, str]) -> list[dict]:
    feed_path = DATA_DIR / row["file"]
    if not feed_path.exists():
        return []
    out = []
    with zstd.open(feed_path, "rt", encoding="utf-8") as f:
        for line in f:
            if "round-ended-freezetime" not in line:
                continue
            env = json.loads(line)
            occurred_at = env.get("occurredAt")
            for e in env.get("events", []):
                if e.get("type") != "round-ended-freezetime":
                    continue
                games = (e.get("seriesState") or {}).get("games") or []
                if not games:
                    continue
                g = games[-1]
                segs = g.get("segments") or []
                if not segs:
                    continue
                out.append({
                    "game_id": g.get("id"),
                    "round_seq": segs[-1].get("sequenceNumber"),
                    "freezetime_ended_at": occurred_at,
                })
    return out


def main() -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    with open(DATA_DIR / "val" / "series.csv", newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    records = []
    with Pool() as pool:
        for res in pool.imap_unordered(_extract_series_times, rows):
            records.extend(res)
    df = pd.DataFrame(records).drop_duplicates(subset=["game_id", "round_seq"], keep="last")
    df.to_parquet(CACHE_DIR / "round_times.parquet", index=False)
    print(f"Saved {len(df):,} round freezetime-end timestamps to data_cache/round_times.parquet")


if __name__ == "__main__":
    main()
