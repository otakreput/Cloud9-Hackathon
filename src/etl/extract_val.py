"""Streaming ETL for GRID VALORANT feeds and ability supplements.

Extracts:
1. data_cache/player_rounds.parquet  (pre-buy state + post-buy Operator label + round outcome)
2. data_cache/op_kills.parquet       (Operator kill events with killer & victim positions)
3. data_cache/ability_casts.parquet  (Ability casts joined with round/side/team/3D position & view)
4. data_cache/map_bounds.json        (Playable map bounds per map name)
"""
from __future__ import annotations

import argparse
import csv
import json
from compression import zstd
from multiprocessing import Pool
from pathlib import Path

import pandas as pd

from src.config import CACHE_DIR, DATA_DIR

WEAPON_TIERS = {
    "classic": 1,
    "shorty": 1,
    "frenzy": 1,
    "ghost": 1,
    "sheriff": 1,
    "stinger": 2,
    "spectre": 2,
    "bucky": 2,
    "judge": 2,
    "marshal": 3,
    "outlaw": 3,
    "ares": 3,
    "guardian": 3,
    "bulldog": 3,
    "phantom": 4,
    "vandal": 4,
    "odin": 4,
    "operator": 5,
}


def _stream_jsonl_zst(path: Path):
    with zstd.open(path, "rt", encoding="utf-8") as f:
        for line in f:
            yield json.loads(line)


def _extract_inventory_summary(inventory: dict | None) -> tuple[bool, int, str]:
    """Return (has_op, max_weapon_tier, primary_weapon_id) from a player's inventory."""
    items = (inventory or {}).get("items") or []
    has_op = False
    max_tier = 0
    primary = "none"
    for it in items:
        item_id = (it.get("id") or "").lower()
        if item_id == "melee" or not item_id:
            continue
        if item_id == "operator":
            has_op = True
        tier = WEAPON_TIERS.get(item_id, 1)
        if tier >= max_tier:
            max_tier = tier
            primary = item_id
    return has_op, max_tier, primary


def _process_series(row: dict[str, str]) -> dict:
    """Stream one series feed + its ability supplement and return extracted records."""
    sid = row["series_id"]
    event_name = row["event"]
    stage = row["stage"]
    scheduled_start = row["scheduled_start"]
    feed_path = DATA_DIR / row["file"]
    supp_rel = row.get("ability_supplement", "")
    supp_path = (DATA_DIR / supp_rel) if supp_rel else None

    if not feed_path.exists():
        return {"rounds": [], "kills": [], "casts": [], "bounds": {}, "error": f"missing {feed_path}"}

    # Track per-session data so multi-session files (e.g., 2855006, 2890336) stay isolated
    sessions_data = []
    cur_session = {
        "final_state": None,
        "rolled_back_games": set(),
        "pre_buy": {},       # (game_id, round_seq, player_id) -> dict
        "post_buy": {},      # (game_id, round_seq, player_id) -> dict
        "kills": [],
        "ability_meta": {},  # grid_event_id -> (game_id, round_seq, map_name, team_id, side, agent_id)
        "active_game_id": None,
        "active_map": None,
        "active_round_seq": None,
        "player_agents": {}, # (game_id, player_id) -> agent_id
    }

    def _finalize_session(sess: dict) -> tuple[list, list, dict, dict]:
        final = sess["final_state"]
        if not final or not final.get("valid"):
            return [], [], {}, {}

        valid_games = {}
        round_winners = {}  # (game_id, round_seq) -> winning_team_id
        bounds = {}

        for g in final.get("games", []):
            gid = g.get("id")
            if not gid or gid in sess["rolled_back_games"] or not g.get("finished"):
                continue
            m_info = g.get("map") or {}
            m_name = (m_info.get("name") or "").lower()
            if m_name and m_info.get("bounds"):
                bounds[m_name] = m_info["bounds"]
            valid_games[gid] = {
                "map": m_name,
                "started_at": g.get("startedAt") or final.get("startedAt") or scheduled_start,
                "winner_team_id": next(
                    (t["id"] for t in g.get("teams", []) if t.get("won")), None
                ),
            }
            for seg in g.get("segments", []):
                rseq = seg.get("sequenceNumber")
                for t in seg.get("teams", []):
                    if t.get("won"):
                        round_winners[(gid, rseq)] = t.get("id")

        rounds_out = []
        for key, pre in sess["pre_buy"].items():
            gid, rseq, pid = key
            if gid not in valid_games:
                continue
            post = sess["post_buy"].get(key)
            if post is None:
                continue
            gmeta = valid_games[gid]
            win_tid = round_winners.get((gid, rseq))
            rounds_out.append({
                **pre,
                "has_op": post["has_op"],
                "money_post_buy": post["money_post_buy"],
                "loadout_post_buy": post["loadout_post_buy"],
                "round_won": int(win_tid == pre["team_id"]) if win_tid is not None else None,
                "game_won": int(gmeta["winner_team_id"] == pre["team_id"]) if gmeta["winner_team_id"] else None,
                "game_started_at": gmeta["started_at"],
            })

        kills_out = [k for k in sess["kills"] if k["game_id"] in valid_games]
        ability_meta_out = {
            ev_id: meta
            for ev_id, meta in sess["ability_meta"].items()
            if meta["game_id"] in valid_games
        }
        return rounds_out, kills_out, ability_meta_out, bounds

    for env in _stream_jsonl_zst(feed_path):
        occurred_at = env.get("occurredAt", "")
        for e in env.get("events", []):
            etype = e.get("type", "")

            if etype == "grid-started-feed":
                if cur_session["final_state"] is not None:
                    sessions_data.append(_finalize_session(cur_session))
                    cur_session = {
                        "final_state": None,
                        "rolled_back_games": set(),
                        "pre_buy": {},
                        "post_buy": {},
                        "kills": [],
                        "ability_meta": {},
                        "active_game_id": None,
                        "active_map": None,
                        "active_round_seq": None,
                        "player_agents": {},
                    }
                continue

            if e.get("includesFullState") and e.get("seriesState"):
                cur_session["final_state"] = e["seriesState"]

            if etype == "series-!started-game":
                target_id = (e.get("target") or {}).get("id")
                if target_id:
                    cur_session["rolled_back_games"].add(target_id)
                continue

            if etype in ("round-started-freezetime", "round-ended-freezetime"):
                ss = e.get("seriesState") or {}
                games = ss.get("games") or []
                if not games:
                    continue
                g = games[-1]
                gid = g.get("id")
                segs = g.get("segments") or []
                if not gid or not segs:
                    continue
                seg = segs[-1]
                rseq = seg.get("sequenceNumber")
                m_name = ((g.get("map") or {}).get("name") or "").lower()
                cur_session["active_game_id"] = gid
                cur_session["active_map"] = m_name
                cur_session["active_round_seq"] = rseq

                if etype == "round-started-freezetime":
                    for tm in g.get("teams", []):
                        tid = tm.get("id")
                        tname = tm.get("name", "")
                        side = (tm.get("side") or "").lower()
                        score = tm.get("score", 0)
                        for p in tm.get("players", []):
                            pid = p.get("id")
                            if not pid:
                                continue
                            agent = ((p.get("character") or {}).get("id") or "unknown").lower()
                            cur_session["player_agents"][(gid, pid)] = agent
                            has_carried_op, tier, primary_wep = _extract_inventory_summary(p.get("inventory"))
                            pos = p.get("position") or {}
                            cur_session["pre_buy"][(gid, rseq, pid)] = {
                                "series_id": sid,
                                "event": event_name,
                                "stage": stage,
                                "scheduled_start": scheduled_start,
                                "game_id": gid,
                                "map": m_name,
                                "round_seq": rseq,
                                "team_id": tid,
                                "team_name": tname,
                                "side": side,
                                "team_score": score,
                                "player_id": pid,
                                "player_name": p.get("name", ""),
                                "agent": agent,
                                "money_pre_buy": p.get("money", 0) or 0,
                                "loadout_pre_buy": p.get("loadoutValue", 0) or 0,
                                "net_worth_pre_buy": p.get("netWorth", 0) or 0,
                                "has_carried_op": int(has_carried_op),
                                "carried_weapon_tier": tier,
                                "carried_weapon": primary_wep,
                                "ultimate_points": p.get("ultimatePoints", 0) or 0,
                                "spawn_x": pos.get("x"),
                                "spawn_y": pos.get("y"),
                            }
                else:
                    for tm in g.get("teams", []):
                        for p in tm.get("players", []):
                            pid = p.get("id")
                            if not pid:
                                continue
                            has_op, _, _ = _extract_inventory_summary(p.get("inventory"))
                            cur_session["post_buy"][(gid, rseq, pid)] = {
                                "has_op": int(has_op),
                                "money_post_buy": p.get("money", 0) or 0,
                                "loadout_post_buy": p.get("loadoutValue", 0) or 0,
                            }

            elif etype == "player-killed-player":
                gid = cur_session["active_game_id"]
                rseq = cur_session["active_round_seq"]
                if not gid or rseq is None:
                    continue
                actor = e.get("actor") or {}
                target = e.get("target") or {}
                a_delta_round = (actor.get("stateDelta") or {}).get("round") or {}
                wkills = a_delta_round.get("weaponKills") or {}
                if not wkills:
                    continue
                # Extract weapon name(s) from round weaponKills delta
                weapon = next(iter(wkills.keys()), "").lower()
                a_state = actor.get("state") or {}
                t_state = target.get("state") or {}
                a_pos = (a_state.get("game") or {}).get("position") or {}
                t_pos = (t_state.get("game") or {}).get("position") or {}
                if weapon == "operator" and a_pos.get("x") is not None and t_pos.get("x") is not None:
                    cur_session["kills"].append({
                        "series_id": sid,
                        "game_id": gid,
                        "map": cur_session["active_map"],
                        "round_seq": rseq,
                        "occurred_at": occurred_at,
                        "killer_id": actor.get("id"),
                        "killer_name": a_state.get("name", ""),
                        "killer_team_id": a_state.get("teamId"),
                        "killer_side": (a_state.get("side") or "").lower(),
                        "killer_agent": cur_session["player_agents"].get((gid, actor.get("id")), "unknown"),
                        "killer_x": a_pos["x"],
                        "killer_y": a_pos["y"],
                        "victim_id": target.get("id"),
                        "victim_team_id": t_state.get("teamId"),
                        "victim_x": t_pos["x"],
                        "victim_y": t_pos["y"],
                        "is_first_kill": int(bool(a_delta_round.get("firstKill"))),
                    })

            elif etype == "player-used-ability":
                gid = cur_session["active_game_id"]
                rseq = cur_session["active_round_seq"]
                if not gid or rseq is None:
                    continue
                actor = e.get("actor") or {}
                a_state = actor.get("state") or {}
                pid = actor.get("id")
                cur_session["ability_meta"][e["id"]] = {
                    "game_id": gid,
                    "round_seq": rseq,
                    "map": cur_session["active_map"],
                    "team_id": a_state.get("teamId"),
                    "side": (a_state.get("side") or "").lower(),
                    "agent": cur_session["player_agents"].get((gid, pid), "unknown"),
                }

    if cur_session["final_state"] is not None:
        sessions_data.append(_finalize_session(cur_session))

    all_rounds, all_kills, all_bounds = [], [], {}
    ability_meta_merged = {}
    for r_out, k_out, am_out, b_out in sessions_data:
        all_rounds.extend(r_out)
        all_kills.extend(k_out)
        ability_meta_merged.update(am_out)
        all_bounds.update(b_out)

    casts_out = []
    if supp_path and supp_path.exists() and ability_meta_merged:
        for c in _stream_jsonl_zst(supp_path):
            if not c.get("in_grid") or c.get("quality") != "ok" or not c.get("interpolated"):
                continue
            meta = ability_meta_merged.get(c.get("grid_event_id"))
            if not meta:
                continue
            interp = c["interpolated"]
            pos = interp.get("position") or {}
            view = interp.get("view") or {}
            if pos.get("x") is None or view.get("x") is None:
                continue
            casts_out.append({
                "series_id": sid,
                "game_id": meta["game_id"],
                "map": meta["map"],
                "round_seq": meta["round_seq"],
                "team_id": meta["team_id"],
                "side": meta["side"],
                "player_id": c.get("player_id"),
                "agent": meta["agent"],
                "ability": c.get("ability") or "unknown",
                "slot": c.get("slot") or "unknown",
                "pos_x": pos["x"],
                "pos_y": pos["y"],
                "pos_z": pos.get("z", 0.0),
                "view_x": view["x"],
                "view_y": view["y"],
                "view_z": view.get("z", 0.0),
            })

    return {
        "rounds": all_rounds,
        "kills": all_kills,
        "casts": casts_out,
        "bounds": all_bounds,
        "error": None,
    }


def run_etl(limit: int | None = None) -> None:
    """Run multiprocessing ETL over val/series.csv and save Parquet/JSON caches."""
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    series_csv = DATA_DIR / "val" / "series.csv"
    with open(series_csv, newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    if limit:
        rows = rows[:limit]

    rounds, kills, casts, bounds = [], [], [], {}
    errors = []

    with Pool() as pool:
        for idx, res in enumerate(pool.imap_unordered(_process_series, rows), 1):
            if res["error"]:
                errors.append(res["error"])
            rounds.extend(res["rounds"])
            kills.extend(res["kills"])
            casts.extend(res["casts"])
            bounds.update(res["bounds"])
            if idx % 100 == 0 or idx == len(rows):
                print(f"ETL progress: {idx}/{len(rows)} series processed", flush=True)

    df_rounds = pd.DataFrame(rounds)
    df_kills = pd.DataFrame(kills)
    df_casts = pd.DataFrame(casts)

    df_rounds.to_parquet(CACHE_DIR / "player_rounds.parquet", index=False)
    df_kills.to_parquet(CACHE_DIR / "op_kills.parquet", index=False)
    df_casts.to_parquet(CACHE_DIR / "ability_casts.parquet", index=False)
    with open(CACHE_DIR / "map_bounds.json", "w", encoding="utf-8") as f:
        json.dump(bounds, f, indent=2)

    print(
        f"ETL complete: {len(df_rounds):,} player-rounds "
        f"(Op rate: {df_rounds['has_op'].mean():.3%}), "
        f"{len(df_kills):,} Op kills, {len(df_casts):,} ability casts, "
        f"{len(bounds)} maps, {len(errors)} errors."
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--limit", type=int, default=None, help="Limit number of series for testing")
    args = parser.parse_args()
    run_etl(limit=args.limit)
