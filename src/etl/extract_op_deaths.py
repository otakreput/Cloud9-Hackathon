"""Fast extractor for deaths suffered while holding an Operator (for real duel win %).

Tracks live Op holders per round starting from round-ended-freezetime inventory,
updated by player-pickedUp-item / player-dropped-item for item id 'operator'.
"""
from __future__ import annotations

import csv
import json
from compression import zstd
from multiprocessing import Pool

import pandas as pd

from src.config import CACHE_DIR, DATA_DIR

KEYWORDS = (
    "grid-started-feed",
    "series-!started-game",
    "round-ended-freezetime",
    "player-pickedUp-item",
    "player-dropped-item",
    "player-killed-player",
)


def _process_series(row: dict[str, str]) -> list[dict]:
    feed_path = DATA_DIR / row["file"]
    if not feed_path.exists():
        return []

    sid = row["series_id"]
    deaths_out: list[dict] = []
    rolled_back: set[str] = set()
    active_gid: str | None = None
    active_map: str | None = None
    active_rseq: int | None = None
    op_holders: set[str] = set()
    valid_games: set[str] = set()
    session_deaths: list[dict] = []

    def _flush(final_valid: bool):
        if final_valid:
            for d in session_deaths:
                if d["game_id"] in valid_games and d["game_id"] not in rolled_back:
                    deaths_out.append(d)

    with zstd.open(feed_path, "rt", encoding="utf-8") as f:
        for line in f:
            if not any(k in line for k in KEYWORDS):
                continue
            env = json.loads(line)
            occurred_at = env.get("occurredAt", "")
            for e in env.get("events", []):
                etype = e.get("type", "")
                if etype == "grid-started-feed":
                    session_deaths.clear()
                    rolled_back.clear()
                    op_holders.clear()
                    valid_games.clear()
                    active_gid = None
                    active_rseq = None
                    continue

                if etype == "series-!started-game":
                    tid = (e.get("target") or {}).get("id")
                    if tid:
                        rolled_back.add(tid)
                    continue

                if etype == "round-ended-freezetime":
                    ss = e.get("seriesState") or {}
                    games = ss.get("games") or []
                    if not games:
                        continue
                    g = games[-1]
                    active_gid = g.get("id")
                    if active_gid:
                        valid_games.add(active_gid)
                    active_map = ((g.get("map") or {}).get("name") or "").lower()
                    segs = g.get("segments") or []
                    active_rseq = segs[-1].get("sequenceNumber") if segs else None
                    op_holders.clear()
                    for tm in g.get("teams", []):
                        for p in tm.get("players", []):
                            items = (p.get("inventory") or {}).get("items") or []
                            if any((it.get("id") or "").lower() == "operator" for it in items):
                                if p.get("id"):
                                    op_holders.add(str(p["id"]))
                    continue

                if etype == "player-pickedUp-item":
                    if ((e.get("target") or {}).get("id") or "").lower() == "operator":
                        pid = (e.get("actor") or {}).get("id")
                        if pid:
                            op_holders.add(str(pid))
                    continue

                if etype == "player-dropped-item":
                    if ((e.get("target") or {}).get("id") or "").lower() == "operator":
                        pid = (e.get("actor") or {}).get("id")
                        if pid:
                            op_holders.discard(str(pid))
                    continue

                if etype == "player-killed-player" and active_gid and active_rseq is not None:
                    victim = e.get("target") or {}
                    vid = str(victim.get("id") or "")
                    if vid and vid in op_holders:
                        op_holders.discard(vid)
                        v_state = victim.get("state") or {}
                        session_deaths.append({
                            "series_id": sid,
                            "game_id": active_gid,
                            "map": active_map,
                            "round_seq": active_rseq,
                            "occurred_at": occurred_at,
                            "victim_id": vid,
                            "victim_team_id": str(v_state.get("teamId") or ""),
                            "victim_side": (v_state.get("side") or "").lower(),
                        })

    # Keep only deaths from games not rolled back (player_rounds inner-join filters invalid sessions)
    _flush(final_valid=True)
    return deaths_out


def main() -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    with open(DATA_DIR / "val" / "series.csv", newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))

    records: list[dict] = []
    with Pool() as pool:
        for i, res in enumerate(pool.imap_unordered(_process_series, rows), 1):
            records.extend(res)
            if i % 200 == 0 or i == len(rows):
                print(f"Op deaths ETL: {i}/{len(rows)} series processed", flush=True)

    df = pd.DataFrame(records)
    # Filter to valid finished games already present in player_rounds.parquet
    valid_gids = set(pd.read_parquet(CACHE_DIR / "player_rounds.parquet", columns=["game_id"])["game_id"].unique())
    df = df[df["game_id"].isin(valid_gids)].reset_index(drop=True)
    df.to_parquet(CACHE_DIR / "op_deaths.parquet", index=False)
    print(f"Saved {len(df):,} Op deaths to data_cache/op_deaths.parquet")


if __name__ == "__main__":
    main()
