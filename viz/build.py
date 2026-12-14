"""Aggregate every VALORANT feed + ability supplement into one local dashboard.html.

Run:  python build.py            (set STL_DATA_DIR if the data repo lives elsewhere)
The data is licensed: the output holds aggregates only, keep it local.
"""
import json
import os
import pathlib
from collections import Counter
from multiprocessing import Pool

import zstandard

HERE = pathlib.Path(__file__).resolve().parent
DATA = pathlib.Path(os.environ.get("STL_DATA_DIR", HERE.parent / "stl-hackathon-2026-grid-starter"))
BINS = 90  # heatmap cells along the longer side of a map


def lines(path):
    with zstandard.open(path, "rt", encoding="utf-8") as f:
        for line in f:
            yield json.loads(line)


def process(sid):
    events, sessions, final = Counter(), [], None
    for env in lines(DATA / "val" / f"events_{sid}_grid.jsonl.zst"):
        for e in env["events"]:
            if e["type"] == "grid-started-feed" and final:
                sessions.append(final)
                final = None
            events[e["type"]] += 1
            if e.get("includesFullState") and e.get("seriesState"):
                final = e["seriesState"]
    if final:
        sessions.append(final)

    games, maps_by_id = [], {}
    for s in sessions:
        for g in s.get("games", []):
            name = g["map"]["name"]
            maps_by_id[g["id"]] = (name, g["map"].get("bounds"))
            if not (s.get("valid") and g.get("finished")):
                continue
            rounds = [(t["side"], t["won"]) for seg in g.get("segments", []) for t in seg["teams"] if t.get("won")]
            games.append({
                "map": name,
                "month": (g.get("startedAt") or s.get("startedAt") or "")[:7],
                "scores": sorted((t["score"] for t in g["teams"]), reverse=True),
                "sides": dict(Counter(side for side, _ in rounds)),
                "agents": [p["character"]["name"] for t in g["teams"] for p in t["players"] if p.get("character")],
                "kills": sum(p.get("kills", 0) for t in g["teams"] for p in t["players"]),
            })

    casts = {"slot": Counter(), "quality": Counter(), "ability": Counter(), "in_grid": Counter(), "rate": Counter()}
    heat, bounds = {}, {}
    path = DATA / "val-ability-supplements" / f"{sid}.jsonl.zst"
    gaps = []
    if path.exists():
        for r in lines(path):
            casts["slot"][r["slot"]] += 1
            casts["quality"][r["quality"]] += 1
            casts["ability"][r["ability"] or "unknown"] += 1
            casts["in_grid"]["in feed" if r["in_grid"] else "not in feed"] += 1
            if r["frame_before"] and r["frame_after"]:
                gaps.append(r["frame_after"]["offset_ms"] - r["frame_before"]["offset_ms"])
            name, b = maps_by_id.get(r["game_id"], (None, None))
            if r["quality"] != "ok" or not b or not r["interpolated"]:
                continue
            lo, hi = b["min"], b["max"]
            cell = max(hi["x"] - lo["x"], hi["y"] - lo["y"]) / BINS
            p = r["interpolated"]["position"]
            x, y = int((p["x"] - lo["x"]) // cell), int((hi["y"] - p["y"]) // cell)  # flip y: north up
            if 0 <= x < BINS and 0 <= y < BINS:
                heat.setdefault(name, Counter())[(x, y)] += 1
                bounds[name] = (int((hi["x"] - lo["x"]) / cell) + 1, int((hi["y"] - lo["y"]) / cell) + 1)
    if gaps:
        casts["rate"]["1 Hz" if sorted(gaps)[len(gaps) // 2] > 600 else "5 Hz"] += 1
    return {"events": events, "games": games, "casts": casts, "heat": heat, "bounds": bounds,
            "invalid": sum(not s.get("valid") for s in sessions), "supp": path.exists()}


def main():
    ids = sorted(p.name.split("_")[1] for p in (DATA / "val").glob("events_*_grid.jsonl.zst"))
    events, casts = Counter(), {k: Counter() for k in ("slot", "quality", "ability", "in_grid", "rate")}
    games, heat, bounds, invalid, supp, failed = [], {}, {}, 0, 0, []
    with Pool() as pool:
        jobs = [(sid, pool.apply_async(process, (sid,))) for sid in ids]
        for n, (sid, job) in enumerate(jobs, 1):
            try:
                r = job.get()
            except Exception as exc:  # report and carry on; the count is shown on the page
                failed.append(sid)
                print(f"FAILED {sid}: {exc!r}", flush=True)
                continue
            events.update(r["events"])
            games += r["games"]
            for k in casts:
                casts[k].update(r["casts"][k])
            for m, c in r["heat"].items():
                heat.setdefault(m, Counter()).update(c)
            bounds.update(r["bounds"])
            invalid += r["invalid"]
            supp += r["supp"]
            if n % 100 == 0:
                print(f"{n}/{len(ids)}", flush=True)

    maps = Counter(g["map"] for g in games)
    sides = {m: Counter() for m in maps}
    for g in games:
        sides[g["map"]].update(g["sides"])
    agents = Counter(a for g in games for a in g["agents"])
    data = {
        "kpi": {"Series": len(ids) - len(failed), "Maps": len(games),
                "Rounds": sum(sum(g["scores"]) for g in games), "Kills": sum(g["kills"] for g in games),
                "Ability casts": sum(casts["slot"].values())},
        "notes": {"invalid": invalid, "supp": supp, "failed": len(failed)},
        "months": sorted(Counter(g["month"] for g in games).items()),
        "maps": maps.most_common(),
        "sides": [[m, sides[m]["attacker"], sides[m]["defender"]] for m, _ in maps.most_common()],
        "rounds": sorted(Counter(sum(g["scores"]) for g in games).items()),
        "agents": [[a, n] for a, n in agents.most_common()],
        "events": events.most_common(15),
        "slot": casts["slot"].most_common(), "quality": casts["quality"].most_common(),
        "ability": casts["ability"].most_common(20), "in_grid": casts["in_grid"].most_common(),
        "rate": casts["rate"].most_common(),
        "heat": [{"map": m, "w": bounds[m][0], "h": bounds[m][1], "n": sum(c.values()),
                  "cells": [[x, y, v] for (x, y), v in c.items()]}
                 for m, c in sorted(heat.items(), key=lambda kv: -sum(kv[1].values()))],
    }
    page = (HERE / "template.html").read_text(encoding="utf-8").replace("__DATA__", json.dumps(data))
    (HERE / "dashboard.html").write_text(page, encoding="utf-8")
    print("kpi", data["kpi"])
    print("notes", data["notes"])
    print("sides", data["sides"])
    print("wrote", HERE / "dashboard.html")


if __name__ == "__main__":
    main()
