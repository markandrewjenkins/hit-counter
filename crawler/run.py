"""RealTop40 crawl: gather play counts across sources and write web/data/dashboard.json.

    python -m crawler.run                 # default: ~150 modern-leaning artists
    python -m crawler.run --artists 40    # quick run
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import sqlite3
import sys
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

from . import fetch, kworb, meta, versions, youtube_api

ROOT = fetch.ROOT
OUT = os.path.join(ROOT, "web", "data", "dashboard.json")
DB = os.path.join(ROOT, "data", "snapshots.sqlite")
TODAY = dt.date.today()
WINDOWS = {"week": 7, "month": 30, "year": 365}


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


# ------------------------------------------------------------------ snapshots

def open_db():
    os.makedirs(os.path.dirname(DB), exist_ok=True)
    db = sqlite3.connect(DB)
    db.execute("""CREATE TABLE IF NOT EXISTS snap (
        day TEXT, kind TEXT, id TEXT, total INTEGER, daily INTEGER,
        PRIMARY KEY (day, kind, id))""")
    db.execute("CREATE TABLE IF NOT EXISTS crawl (day TEXT PRIMARY KEY)")  # days a crawl ran
    db.execute("INSERT OR IGNORE INTO crawl SELECT DISTINCT day FROM snap WHERE kind='yt'")  # backfill
    return db


def load_past(db, kind: str) -> dict[str, list[tuple[dt.date, int]]]:
    out = defaultdict(list)
    for day, i, total in db.execute("SELECT day, id, total FROM snap WHERE kind=?", (kind,)):
        out[i].append((dt.date.fromisoformat(day), total))
    return out


def snapshot_delta(past, total, days):
    """Exact plays in the last `days` days if we crawled near that date before."""
    best = None
    for d, t in past:
        age = (TODAY - d).days
        if age >= days * 0.85 and age <= days * 1.3 and t <= total:
            if best is None or abs(age - days) < abs(best[0] - days):
                best = (age, t)
    if best is None:
        return None
    return int((total - best[1]) * days / best[0])


def load_past_daily(db, kind: str) -> dict[str, dict[dt.date, int]]:
    """kworb's own daily figure as saved in each snapshot: {id: {day: daily}}."""
    out = defaultdict(dict)
    for day, i, daily in db.execute("SELECT day, id, daily FROM snap WHERE kind=? AND daily IS NOT NULL", (kind,)):
        out[i][dt.date.fromisoformat(day)] = daily
    return out


def _total_near(past, days):
    """(age, total) of the snapshot closest to `days` ago, within the same tolerance as snapshot_delta."""
    best = None
    for d, t in past:
        age = (TODAY - d).days
        if days * 0.85 <= age <= days * 1.3 and (best is None or abs(age - days) < abs(best[0] - days)):
            best = (age, t)
    return best


def prev_windows(past, past_daily=None, hist_daily=None, hist_monthly=None, total=None, daily=None):
    """Matched pairs for the change column: {window: (this period, the period just before) or None}.
    Both halves always come from the same source the same way, so a measured figure is never compared
    with an estimate: our own snapshots (total now vs the totals n and 2n days ago), kworb's daily
    history (the last n days vs the n before; at least 90% of the days present), or for the year the
    last 12 complete months vs the 12 before. "day" is the latest day vs the day before it."""
    out = {}
    # ---- day
    pair = None
    prev = sorted((d, n) for d, n in (past_daily or {}).items() if 1 <= (TODAY - d).days <= 3 and n)
    if prev and daily:
        pair = (daily, prev[-1][1])
    if pair is None and total is not None:
        a, b = _total_near(past, 1), _total_near(past, 2)
        if a and b and b[0] > a[0] and a[1] > b[1] and total > a[1] and a[0] > 0:   # both halves grew (a stale page reads 0)
            pair = (int((total - a[1]) / a[0]), int((a[1] - b[1]) / (b[0] - a[0])))
    if pair is None and hist_daily:
        days = sorted(hist_daily.items())
        if len(days) >= 2 and (TODAY - dt.date.fromisoformat(days[-1][0])).days <= 4:
            pair = (days[-1][1], days[-2][1])
    out["day"] = pair
    # ---- week / month / year
    for w, n in WINDOWS.items():
        pair = None
        a, b = _total_near(past, n), _total_near(past, 2 * n)
        if total is not None and a and b and b[0] > a[0] and a[1] > b[1] and total > a[1] and a[0] > 0:
            pair = (int((total - a[1]) * n / a[0]), int((a[1] - b[1]) * n / (b[0] - a[0])))
        if pair is None and hist_daily:
            last = max(hist_daily)
            end = dt.date.fromisoformat(last)
            if (TODAY - end).days <= 4:      # anchor on the history's last day, so both halves are full days
                c_lo, p_lo = (end - dt.timedelta(days=n)).isoformat(), (end - dt.timedelta(days=2 * n)).isoformat()
                cur = [x for k, x in hist_daily.items() if c_lo < k <= last]
                old = [x for k, x in hist_daily.items() if p_lo < k <= c_lo]
                if len(cur) >= n * 0.9 and len(old) >= n * 0.9:
                    pair = (int(sum(cur) * n / len(cur)), int(sum(old) * n / len(old)))
        if pair is None and w == "year" and hist_monthly:
            this_month = TODAY.strftime("%Y-%m")
            full = [x for k, x in sorted(hist_monthly.items()) if k < this_month]
            if len(full) >= 24:
                pair = (int(sum(full[-12:])), int(sum(full[-24:-12])))
        out[w] = pair
    return out

def snapshot_daily(past, total, asof, max_gap=31):
    """Daily plays derived from our own snapshots of a track's lifetime total, for every day
    between two snapshots, charting or not. Snapshots are dated by the day kworb's numbers are
    from (`asof`), and a total covers plays through the end of that day, so the plays between
    snapshots dated d0 and d1 are spread evenly over days d0+1 .. d1. Gaps longer than `max_gap`
    days (e.g. the PC was off for weeks) are left empty rather than guessed."""
    pts = sorted(p for p in past if p[0] < asof) + [(asof, total)]
    out = {}
    for (d0, t0), (d1, t1) in zip(pts, pts[1:]):
        gap = (d1 - d0).days
        if gap <= 0 or gap > max_gap or t1 < t0:
            continue
        per = (t1 - t0) / gap
        for k in range(1, gap + 1):
            out[(d0 + dt.timedelta(days=k)).isoformat()] = per
    return out


# ------------------------------------------------------------------ windows

def spotify_windows(tr, chart_row, hist, released, past):
    total, daily = tr["total"], tr["daily"]
    m = {"all": total, "day": daily}
    est = {}
    for w, n in WINDOWS.items():
        exact = snapshot_delta(past, total, n)
        if exact is not None:
            m[w], est[w] = exact, False
            continue
        if released and (TODAY - released).days <= n:
            m[w], est[w] = total, False
            continue
        if w == "week" and chart_row and chart_row.get("week"):
            m[w], est[w] = chart_row["week"], False
            continue
        cutoff = (TODAY - dt.timedelta(days=n)).isoformat()
        days = [v for k, v in hist.items() if k > cutoff]
        if len(days) >= n * 0.9:
            m[w], est[w] = int(sum(days) * n / len(days)), False
        else:
            m[w], est[w] = min(total, daily * n), True
    return m, est


def youtube_windows(v, hist, released, past):
    total, daily = v["total"], v["daily"]
    m = {"all": total, "day": daily}
    est = {}
    recent = sorted(hist.get("daily", {}).items())[-7:]
    rate = sum(x for _, x in recent) / len(recent) if len(recent) >= 5 else None
    for w, n in WINDOWS.items():
        exact = snapshot_delta(past, total, n)
        if exact is not None:
            m[w], est[w] = exact, False
            continue
        if released and (TODAY - released).days <= n:
            m[w], est[w] = total, False
            continue
        if w == "year":
            months = sorted(hist.get("monthly", {}).items())
            this_month = TODAY.strftime("%Y-%m")
            full = [x for k, x in months if k < this_month][-12:]
            if len(full) >= 11:
                m[w], est[w] = int(sum(full) * 12 / len(full)), True
                continue
        if rate is not None:
            m[w], est[w] = min(total, int(rate * n)), True
        else:
            m[w], est[w] = min(total, daily * n), True
    return m, est


# ------------------------------------------------------------------ helpers

def parse_date(s):
    if not s:
        return None
    try:
        if len(s) == 7:
            return dt.date.fromisoformat(s + "-15")
        return dt.date.fromisoformat(s[:10])
    except ValueError:
        return None


def chart_key(artist, title):
    first = artist.split(",")[0].split(" & ")[0].split(" x ")[0]
    return versions.key(first) + "|" + versions.spotify_song(title)[0]


def api_windows(x, past):
    """Windows for a video found through the YouTube API (view counts from our own snapshots)."""
    total = x["views"]
    pub = parse_date(x.get("published"))
    age = max(1, (TODAY - pub).days) if pub else None
    m, est = {"all": total}, {}
    day = snapshot_delta(past, total, 1)
    rate = day if day is not None else total / max(age or 365, 30)
    m["day"] = int(rate)
    for w, n in WINDOWS.items():
        exact = snapshot_delta(past, total, n)
        if exact is not None:
            m[w], est[w] = exact, False
        elif age is not None and age <= n:
            m[w], est[w] = total, False
        else:
            m[w], est[w] = min(total, int(rate * n)), True
    return m, est


def song_artists(s, lead):
    """Lead artist plus artists credited in the song's Spotify / YouTube titles."""
    names = [lead]
    for v in s["v"].values():
        for x in v["yt"][:2]:
            if " - " in x["title"]:
                left = x["title"].split(" - ")[0]
                names += [p.strip() for p in re.split(r",|&| x | X |\bfeat\.? |\bft\.? ", left) if p.strip()]
        for t in v["sp"][:2]:
            mm = re.search(r"\((?:feat\.?|with) ([^)]*)\)", t["title"])
            if mm:
                names += [p.strip() for p in re.split(r",|&", mm.group(1)) if p.strip()]
    return list(dict.fromkeys(n for n in names if len(n) > 1))[:5]


def lastfm_best(s, lead, total_plays):
    """Last.fm sometimes files a hit under another credited artist (Despacito under Luis Fonsi,
    not Justin Bieber); try the other names when the lead's count is implausibly small."""
    best = meta.lastfm_track(lead, s["t"])
    if best and best["playcount"] >= total_plays / 1000:
        return best
    names = song_artists(s, lead)
    for name in names[1:4]:
        lf = meta.lastfm_track(name, s["t"])
        if lf and (not best or lf["playcount"] > best["playcount"]):
            best = lf
    if not best or best["playcount"] < total_plays / 5000:
        # Last.fm often uses the full Spotify title: 'See You Again (feat. Charlie Puth)'
        full = list(dict.fromkeys(t["title"] for t in (s["v"].get("Original") or {"sp": []})["sp"]))[:2]
        for title in full:
            if title != s["t"]:
                lf = meta.lastfm_track(lead, title)
                if lf and (not best or lf["playcount"] > best["playcount"]):
                    best = lf
    if not best or best["playcount"] < total_plays / 5000:
        lf = meta.lastfm_search(s["t"], [versions.key(n) for n in names], lead)
        if lf and (not best or lf["playcount"] > best["playcount"]):
            best = lf
    return best


# ------------------------------------------------------------------ main

def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--artists", type=int, default=700, help="max artists to crawl")
    ap.add_argument("--chart-artists", type=int, default=200,
                    help="artists taken from today's Spotify global chart (the modern focus)")
    ap.add_argument("--top-all-time", type=int, default=500,
                    help="how many all-time top Spotify artists to add to the current chart artists")
    ap.add_argument("--min-streams", type=int, default=20_000_000,
                    help="drop tracks/videos below this lifetime count (keeps the file small)")
    ap.add_argument("--history", type=int, default=250, help="songs to fetch daily/monthly history for")
    ap.add_argument("--deezer", type=int, default=700, help="songs to look up on Deezer")
    ap.add_argument("--deezer-new", type=int, default=4000,
                    help="max new Deezer requests per crawl for songs with no release date yet")
    ap.add_argument("--date-fallback", type=int, default=3000,
                    help="max new requests per crawl for the last-resort release-date searches (loose Deezer, MusicBrainz)")
    ap.add_argument("--yt-search-pool", type=int, default=3000,
                    help="biggest songs eligible for YouTube search (searched ~40 a day, modern first)")
    args = ap.parse_args(argv)

    log("Spotify global chart, Apple Music, Shazam ...")
    chart = kworb.spotify_global_chart()
    apple = kworb.apple_music_worldwide()
    shazam = meta.shazam_chart("world")
    log(f"  chart {len(chart)} rows, apple {len(apple)}, shazam {len(shazam)}")

    # Seed: everyone on today's chart (modern first), then all-time giants.
    seed: dict[str, str] = {}
    for row in sorted(chart, key=lambda r: r["rank"] or 999):
        for i, n in zip(row["artist_ids"], row["artist_names"]):
            if len(seed) < args.chart_artists:
                seed.setdefault(i, n)
    chart_artist_count = len(seed)
    for a in kworb.spotify_top_artists(args.top_all_time):
        seed.setdefault(a["id"], a["name"])
    seed_ids = list(seed)[: args.artists]
    log(f"Seed: {len(seed_ids)} artists ({chart_artist_count} from today's chart, "
        f"the rest from the all-time top {args.top_all_time})")

    # Crawl artists: kworb and MusicBrainz run side by side (rate-limited per host).
    pages, mb = {}, {}

    def crawl_kworb(aid):
        sp = kworb.spotify_artist_songs(aid)
        name = sp["name"] if sp else seed[aid]
        yt = kworb.youtube_artist_videos(name)
        pages[aid] = (sp, yt)

    def crawl_mb(aid):
        mb[aid] = meta.musicbrainz_artist(aid, seed[aid])

    with ThreadPoolExecutor(max_workers=4) as ex:
        futs = [ex.submit(crawl_kworb, a) for a in seed_ids] + [ex.submit(crawl_mb, a) for a in seed_ids]
        for n, f in enumerate(futs, 1):
            f.result()
            if n % 50 == 0:
                log(f"  {n}/{len(futs)} artist tasks  {fetch.stats}")

    # Artists without a kworb YouTube page: take their videos from the all-time top list.
    top_videos = kworb.youtube_top_videos()
    covered = {aid for aid, (sp, yt) in pages.items() if yt and yt["videos"]}
    for aid in seed_ids:
        if aid in covered or aid not in pages:
            continue
        sp, _ = pages[aid]
        name = (sp or {}).get("name") or seed[aid]
        k = versions.key(name)
        vids = []
        for v in top_videos:
            left = v["title"].split(" - ")[0] if " - " in v["title"] else ""
            names = [versions.key(x) for x in re.split(r",|&| x | and | ft\.? | feat\.? ", left)]
            if k and k in names:
                vids.append(dict(v, feature=names[0] != k))
        if vids:
            pages[aid] = (sp, {"slug": None, "videos": vids})
    log(f"YouTube pages for {len(covered)} artists, top-videos fallback for "
        f"{sum(1 for a in seed_ids if a not in covered and pages.get(a, (0, 0))[1])} more")

    # ---- build songs
    artists = {}
    songs: dict[tuple, dict] = {}
    sp_owner, yt_owner = {}, {}

    def song_for(aid, skey, base):
        k = (aid, skey)
        if k not in songs:
            songs[k] = {"a": aid, "k": skey, "t": base, "v": {}, "pub": []}
        return songs[k]

    # First pass: lead credits win over feature credits.
    for feature_pass in (False, True):
        for aid in seed_ids:
            sp, yt = pages.get(aid, (None, None))
            name = (sp or {}).get("name") or seed[aid]
            m = mb.get(aid) or {}
            artists[aid] = {"name": name, "country": m.get("country"), "area": m.get("area"),
                            "genre": meta.bucket_genre(m.get("genres") or []),
                            "genres": m.get("genres") or [], "type": m.get("type"),
                            "yt": bool(yt and yt["videos"])}
            for tr in (sp or {}).get("tracks", []):
                if tr["feature"] != feature_pass or tr["track_id"] in sp_owner:
                    continue
                if tr["total"] < args.min_streams:
                    continue
                skey, base, vtype = versions.spotify_song(tr["title"])
                s = song_for(aid, skey, base)
                v = s["v"].setdefault(vtype, {"sp": [], "yt": [], "names": set()})
                v["sp"].append(tr)
                vn = versions.version_name(tr["title"])
                if vn:
                    v["names"].add(vn)
                sp_owner[tr["track_id"]] = (aid, skey)
            for vid in (yt or {}).get("videos", []):
                if vid["feature"] != feature_pass or vid["video_id"] in yt_owner:
                    continue
                if vid["total"] < args.min_streams:
                    continue
                skey, base, vtype = versions.youtube_song(vid["title"], [name])
                if not skey:
                    continue
                target = (aid, skey)
                if target not in songs:  # credited to a different lead on Spotify?
                    for (oa, ok), _ in songs.items():
                        if ok == skey and versions.key(artists.get(oa, {}).get("name", "")) in versions.key(vid["title"]):
                            target = (oa, ok)
                            break
                s = songs.get(target) or song_for(aid, skey, base)
                v = s["v"].setdefault(vtype, {"sp": [], "yt": [], "names": set()})
                v["yt"].append(vid)
                if vtype == "Original" and vid["published"]:
                    s["pub"].append(vid["published"])
                yt_owner[vid["video_id"]] = target

    # Merge one song credited as lead to several artists (separate releases / track IDs):
    # same song key, and one artist's name appears in the other's track titles.
    by_key = defaultdict(list)
    for k in songs:
        by_key[k[1]].append(k)
    merged = 0
    for skey, keys in by_key.items():
        if len(keys) < 2:
            continue
        keys.sort(key=lambda k: -sum(t["total"] for v in songs[k]["v"].values() for t in v["sp"] + v["yt"]))
        for k in keys[1:]:
            for target in keys:
                if target == k or target not in songs:
                    continue
                a_t, a_k = versions.key(artists[target[0]]["name"]), versions.key(artists[k[0]]["name"])
                titles_k = " ".join(versions.key(t["title"]) for v in songs[k]["v"].values() for t in v["sp"] + v["yt"])
                titles_t = " ".join(versions.key(t["title"]) for v in songs[target]["v"].values() for t in v["sp"] + v["yt"])
                full_k = {t["title"] for v in songs[k]["v"].values() for t in v["sp"] if len(t["title"]) >= 24}
                full_t = {t["title"] for v in songs[target]["v"].values() for t in v["sp"]}
                if (a_t and a_t in titles_k) or (a_k and a_k in titles_t) or (full_k & full_t):
                    src, dst = songs.pop(k), songs[target]
                    for vtype, v in src["v"].items():
                        dv = dst["v"].setdefault(vtype, {"sp": [], "yt": [], "names": set()})
                        dv["sp"] += v["sp"]; dv["yt"] += v["yt"]; dv["names"] |= v["names"]
                    dst["pub"] += src["pub"]
                    merged += 1
                    break
    # kworb sometimes lists one recording under two Spotify IDs (a relinked or re-issued track) with the
    # very same lifetime total; count it once. Same for a YouTube video reached through two artists.
    dupes = 0
    for s in songs.values():
        seen_sp, seen_yt = set(), set()
        for v in s["v"].values():
            keep = []
            for t in v["sp"]:
                k = (t["total"], t["daily"])
                if t["track_id"] in seen_sp or k in seen_sp:
                    dupes += 1
                    continue
                seen_sp |= {t["track_id"], k}
                keep.append(t)
            v["sp"] = keep
            keep = []
            for x in v["yt"]:
                if x["video_id"] in seen_yt:
                    dupes += 1
                    continue
                seen_yt.add(x["video_id"])
                keep.append(x)
            v["yt"] = keep
    log(f"Built {len(songs)} songs from {len(sp_owner)} Spotify tracks and {len(yt_owner)} YouTube videos "
        f"({merged} cross-credited duplicates merged, {dupes} duplicate uploads dropped)")

    def song_daily(s):
        return sum(t["daily"] for v in s["v"].values() for t in v["sp"] + v["yt"])

    def song_total(s):
        return sum(t["total"] for v in s["v"].values() for t in v["sp"] + v["yt"])

    ranked = sorted(songs.values(), key=lambda s: -(song_daily(s) * 365 + song_total(s)))

    # ---- MusicBrainz discographies: each song's first release date and first album
    mbd = {}

    def mb_disc(aid):
        mbid = (mb.get(aid) or {}).get("mbid")
        if mbid:
            mbd[aid] = meta.musicbrainz_discography(mbid)
    log(f"MusicBrainz discographies for {sum(1 for a in artists if (mb.get(a) or {}).get('mbid'))} artists ...")
    with ThreadPoolExecutor(max_workers=2) as ex:
        list(ex.map(mb_disc, list(artists)))

    # ---- artist photos (Deezer)
    def dz_artist(aid):
        d = meta.deezer_artist(artists[aid]["name"])
        if d:
            artists[aid]["img"] = d["img"]
    log(f"Deezer artist photos for {len(artists)} artists ...")
    with ThreadPoolExecutor(max_workers=3) as ex:
        list(ex.map(dz_artist, list(artists)))

    # ---- release dates & Deezer rank
    def deezer(s, ttl=24 * 14):
        s["dz"] = meta.deezer_track(artists[s["a"]]["name"], s["t"], ttl)
    log(f"Deezer lookups for {min(args.deezer, len(ranked))} songs ...")
    with ThreadPoolExecutor(max_workers=3) as ex:
        list(ex.map(deezer, ranked[: args.deezer]))
    # Songs with no other date evidence (no YouTube upload month) are looked up too, within a budget of
    # new requests per crawl. Release dates don't change, so these answers stay cached for half a year
    # and the backlog clears over a few daily crawls.
    undated = [s for s in ranked[args.deezer:] if not s["pub"]]
    net0 = fetch.stats["network"]

    def deezer_undated(s):
        if fetch.stats["network"] - net0 < args.deezer_new:
            deezer(s, 24 * 180)
    with ThreadPoolExecutor(max_workers=3) as ex:
        list(ex.map(deezer_undated, undated))
    log(f"  release-date lookups for {len(undated)} undated songs: {fetch.stats['network'] - net0} new requests")

    # ---- history for the biggest songs
    chart_by_track = {r["track_id"]: r for r in chart}
    hist_sp, hist_yt = {}, {}
    want_sp, want_yt = [], []
    for s in ranked[: args.history]:
        for v in s["v"].values():
            want_sp += [t["track_id"] for t in v["sp"] if t["daily"] > 150_000 or t["track_id"] in chart_by_track]
            want_yt += [x["video_id"] for x in v["yt"] if x["daily"] > 20_000]
    log(f"History pages: {len(want_sp)} Spotify tracks, {len(want_yt)} YouTube videos ...")

    def h_sp(i):
        hist_sp[i] = kworb.spotify_track_history(i)

    def h_yt(i):
        hist_yt[i] = kworb.youtube_video_history(i)
    with ThreadPoolExecutor(max_workers=2) as ex:
        list(ex.map(h_sp, want_sp))
        list(ex.map(h_yt, want_yt))

    # Release date: the earliest evidence wins (video upload month, Deezer date, first day on
    # Spotify's chart, days-on-chart). Deezer sometimes dates a song by a later album.
    for s in songs.values():
        cands = [parse_date(p) for p in s["pub"]]
        dz = (s.get("dz") or {}).get("release_date")
        if dz and dz != "0000-00-00":
            cands.append(parse_date(dz))
        for v in s["v"].values():
            for t in v["sp"]:
                h = hist_sp.get(t["track_id"])
                if h:
                    cands.append(parse_date(min(h)))
                c = chart_by_track.get(t["track_id"])
                if c and c.get("days"):
                    cands.append(TODAY - dt.timedelta(days=c["days"]))
        md = (mbd.get(s["a"]) or {}).get(s["k"]) or {}
        cands = [c for c in cands if c and c.year > 1950]
        # MusicBrainz only fills gaps: its community data has the odd mis-dated release (a "Save Your Tears"
        # single dated 2019-11-07, months before the song existed), and an earliest-date rule would let one
        # such entry override better sources
        if not cands and md.get("date"):
            cands.append(parse_date(md["date"]))
        cands = [c for c in cands if c and c.year > 1950]
        if not cands and md.get("year"):
            cands.append(parse_date(md["year"] + "-07-01"))   # year only: mid-year
        s["rel"] = min(cands) if cands else None
        s["alb"] = md.get("album") or (s.get("dz") or {}).get("album")

    # Last resort for songs with no date at all: a plain-text Deezer search, then MusicBrainz's recording
    # search (both cached for half a year, within a per-crawl budget of new requests).
    nodate = [s for s in ranked if not s.get("rel")]
    net0, found = fetch.stats["network"], 0

    def date_fallback(s):
        nonlocal found
        if fetch.stats["network"] - net0 >= args.date_fallback:
            return
        name = artists[s["a"]]["name"]
        ds = [parse_date(x) for x in (meta.deezer_loose(name, s["t"]), meta.musicbrainz_recording_date(name, s["t"])) if x]
        ds = [x for x in ds if x and x.year > 1950]
        if ds:
            s["rel"], found = min(ds), found + 1
    with ThreadPoolExecutor(max_workers=2) as ex:
        list(ex.map(date_fallback, nodate))
    log(f"  last-resort date searches: {found} of {len(nodate)} undated songs found, {fetch.stats['network'] - net0} new requests")

    # ---- YouTube Data API: uploads on other channels (needs YOUTUBE_API_KEY)
    yx_by_sid = defaultdict(list)
    yx_info = {"on": bool(youtube_api.key()), "searched": 0, "videos": 0}
    if youtube_api.key():
        log("YouTube Data API: searching other channels and refreshing views ...")
        yx_state = youtube_api.load_state()
        try:
            client = youtube_api.Client(youtube_api.key(), yx_state)
            pool = ranked[: args.yt_search_pool]
            era = lambda s: 0 if s["rel"] and s["rel"].year >= 2020 else 1 if s["rel"] and s["rel"].year >= 2015 else 2
            pool = sorted(pool, key=era)  # 2020s first, then 2015-19, then older (stable: biggest first within each)
            todo = [{"sid": youtube_api.song_id(artists[s["a"]]["name"], s["k"]),
                     "artist": artists[s["a"]]["name"],
                     "artists": song_artists(s, artists[s["a"]]["name"]),
                     "title": s["t"], "key": s["k"]} for s in pool if s.get("k")]
            youtube_api.discover(client, yx_state, todo, set(yt_owner), log)
            youtube_api.refresh(client, yx_state, log)
        except Exception as e:  # never let the API break the daily crawl
            log(f"  YouTube Data API step failed: {e}")
        finally:
            youtube_api.save_state(yx_state)
        for vid, info in yx_state["videos"].items():
            if info.get("views") and vid not in yt_owner:
                yx_by_sid[info["sid"]].append(dict(info, id=vid))
        yx_info.update(searched=len(yx_state["songs"]), videos=sum(len(v) for v in yx_by_sid.values()))

    # Songs still without a release date: take the earliest upload among their tracked YouTube videos
    # (found on other channels: lyric videos, YouTube Music audio). kworb's official-channel upload months
    # and Spotify chart history were already used above; Spotify publishes no dates for uncharted tracks.
    inferred = 0
    for s in songs.values():
        if s["rel"] or not s.get("k"):
            continue
        ups = yx_by_sid.get(youtube_api.song_id(artists[s["a"]]["name"], s["k"]), [])
        dates = [parse_date(x["published"]) for x in ups if x.get("published")]
        dates = [d for d in dates if d and d.year > 1950]
        if dates:
            s["rel"] = min(dates)
            inferred += 1
    if inferred:
        log(f"  release dates inferred from YouTube uploads for {inferred} songs")

    # ---- signals
    sig_chart = {}
    for r in chart:
        sig_chart[r["track_id"]] = r
    sig_apple = {chart_key(r["artist"], r["title"]): r for r in apple}
    sig_shazam = {chart_key(r["artist"], r["title"]): r for r in shazam}

    # ---- windows, snapshots and output
    db = open_db()
    past_sp, past_yt, past_yx = load_past(db, "sp"), load_past(db, "yt"), load_past(db, "yx")
    pday_sp, pday_yt = load_past_daily(db, "sp"), load_past_daily(db, "yt")
    out_songs = []
    lastfm_budget = 300 if os.environ.get("LASTFM_API_KEY") else 0
    for idx, s in enumerate(ranked):
        a = artists[s["a"]]
        rel = s["rel"]
        vers_out = []
        ytm, spd, spm = defaultdict(int), defaultdict(int), defaultdict(float)
        sig = {}
        yx_here = yx_by_sid.get(youtube_api.song_id(a["name"], s.get("k", ""))) or []
        vtypes = set(s["v"]) | {x["type"] for x in yx_here}
        for vtype in sorted(vtypes, key=versions.VERSION_ORDER.index):
            v = s["v"].get(vtype) or {"sp": [], "yt": [], "names": set()}
            # slots: Spotify, YouTube official (kworb), official found by API, YouTube Music Topic, other channels
            agg = {w: [0, 0, 0, 0, 0] for w in ("all", "day", "week", "month", "year")}
            # the same slots for the period before each window (pagg), and this period's plays of just the
            # uploads that have that earlier figure on record (cagg), so the dashboard compares like with like;
            # an upload whose current figure is itself an estimate is left out of both
            pagg = {w: [None] * 5 for w in ("day", "week", "month", "year")}
            cagg = {w: [None] * 5 for w in pagg}

            def add_prev(pw, slot):
                for w in pagg:
                    if pw.get(w):
                        cagg[w][slot] = (cagg[w][slot] or 0) + pw[w][0]
                        pagg[w][slot] = (pagg[w][slot] or 0) + pw[w][1]
            est = {w: False for w in WINDOWS}
            for tr in v["sp"]:
                m, e = spotify_windows(tr, chart_by_track.get(tr["track_id"]),
                                       hist_sp.get(tr["track_id"], {}), rel, past_sp.get(tr["track_id"], []))
                tr["_w"] = [int(m[w]) for w in ("day", "week", "month", "year")]
                for w in agg:
                    agg[w][0] += m[w]
                for w in est:
                    est[w] |= e[w]
                add_prev(prev_windows(past_sp.get(tr["track_id"], []), pday_sp.get(tr["track_id"]),
                                      hist_sp.get(tr["track_id"]), None, tr["total"], tr["daily"]), 0)
                chart_days = hist_sp.get(tr["track_id"], {})
                for d, n in chart_days.items():
                    spd[d] += n
                # Days off the global chart: fill from our own daily snapshots of the track's total.
                for d, n in snapshot_daily(past_sp.get(tr["track_id"], []), tr["total"],
                                           parse_date(tr.get("asof")) or TODAY).items():
                    if d not in chart_days:
                        spm[d[:7]] += n
                c = chart_by_track.get(tr["track_id"])
                if c and (not sig.get("spotify") or c["rank"] < sig["spotify"]["rank"]):
                    sig["spotify"] = {"rank": c["rank"], "days": c["days"], "peak": c["peak"],
                                      "change": c["daily_change"]}
            for x in v["yt"]:
                h = hist_yt.get(x["video_id"], {})
                xrel = parse_date(x["published"]) or rel
                m, e = youtube_windows(x, h, xrel, past_yt.get(x["video_id"], []))
                x["_w"] = [int(m[w]) for w in ("day", "week", "month", "year")]
                for w in agg:
                    agg[w][1] += m[w]
                for w in est:
                    est[w] |= e[w]
                add_prev(prev_windows(past_yt.get(x["video_id"], []), pday_yt.get(x["video_id"]),
                                      h.get("daily"), h.get("monthly"), x["total"], x["daily"]), 1)
                for mo, n in h.get("monthly", {}).items():
                    ytm[mo] += n
            yx_v = [x for x in yx_here if x["type"] == vtype]
            for x in yx_v:
                m, e = api_windows(x, past_yx.get(x["id"], []))
                x["_w"] = [int(m[w]) for w in ("day", "week", "month", "year")]
                slot = {"official": 2, "topic": 3}.get(x["kind"], 4)
                for w in agg:
                    agg[w][slot] += m[w]
                for w in est:
                    est[w] |= e[w]
                add_prev(prev_windows(past_yx.get(x["id"], []), total=x["views"]), slot)
                vn = versions.version_name(x["title"])
                if vn and vtype != "Original":
                    v["names"].add(vn)
            if not any(agg["all"]):
                continue
            vers_out.append({
                "type": vtype,
                "names": sorted(v["names"])[:6],
                # each upload: ids and titles, lifetime plays, then [day, week, month, year] plays
                "sp": [[t["track_id"], t["title"], t["total"], t.get("_w")] for t in v["sp"]],
                "yt": [[x["video_id"], x["title"], x["total"], x.get("_w")] for x in v["yt"]],
                "yx": [[x["id"], x["title"], x["channel"], x["kind"], x["views"], x.get("_w")]
                       for x in sorted(yx_v, key=lambda x: -x["views"])],
                "m": agg, "est": est,
                **({"p": {w: [None if x is None else int(x) for x in pagg[w]] for w in pagg if any(x is not None for x in pagg[w])},
                    "pc": {w: [None if x is None else int(x) for x in cagg[w]] for w in cagg if any(x is not None for x in cagg[w])}}
                   if any(x for w in pagg for x in pagg[w] if x) else {}),
            })
        ck = versions.key(a["name"]) + "|" + versions.spotify_song(s["t"])[0]
        if ck in sig_apple:
            sig["apple"] = {"rank": sig_apple[ck]["rank"], "points": sig_apple[ck]["points"]}
        if ck in sig_shazam:
            sig["shazam"] = {"rank": sig_shazam[ck]["rank"]}
        if s.get("dz"):
            sig["deezer"] = {"rank": s["dz"]["rank"], "id": s["dz"]["deezer_id"]}
        if idx < lastfm_budget:
            lf = lastfm_best(s, a["name"], sum(sum(vv["m"]["all"]) for vv in vers_out))
            if lf:
                sig["lastfm"] = lf
        song = {"id": f"s{idx}", "a": s["a"], "t": s["t"],
                "rel": rel.isoformat() if rel else None, "v": vers_out, "sig": sig,
                **({"alb": s["alb"]} if s.get("alb") else {}),
                **({"bpm": round(s["dz"]["bpm"])} if (s.get("dz") or {}).get("bpm") else {})}
        spm = {k: round(v) for k, v in sorted(spm.items()) if v >= 1}
        if ytm or spd or spm:
            song["h"] = {"ytm": dict(sorted(ytm.items())), "spd": dict(sorted(spd.items()))}
            if spm:
                song["h"]["spm"] = spm  # Spotify plays on off-chart days, by month, from our snapshots
        out_songs.append(song)

    # Store today's snapshot so future crawls can compute exact week/month/year deltas and daily
    # plays. Spotify rows are dated by the day kworb's numbers are from ("Last updated"), so a page
    # read twice (cached, or kworb not updated yet) rewrites its own day instead of adding a fake
    # zero-play day. Pages with no date are skipped when the total hasn't moved since last time.
    day = TODAY.isoformat()
    last = {}
    for kind, past in (("sp", past_sp), ("yt", past_yt), ("yx", past_yx)):
        for i, pts in past.items():
            d, t = max(pts)
            last[(kind, i)] = (d.isoformat(), t)

    def snap(kind, i, total, daily, asof=None):
        d = asof or day
        prev = last.get((kind, i))
        if prev and prev[0] != d and prev[1] == total and not asof:
            return None
        return (d, kind, i, total, daily)
    rows = []
    for v in (vv for s in songs.values() for vv in s["v"].values()):
        rows += [snap("sp", t["track_id"], t["total"], t["daily"], t.get("asof")) for t in v["sp"]]
        rows += [snap("yt", x["video_id"], x["total"], x["daily"]) for x in v["yt"]]
    rows += [snap("yx", x["id"], x["views"], 0) for xs in yx_by_sid.values() for x in xs]
    rows = [r for r in rows if r]
    db.executemany("INSERT OR REPLACE INTO snap VALUES (?,?,?,?,?)", rows)
    db.execute("INSERT OR IGNORE INTO crawl VALUES (?)", (day,))
    db.commit()
    snap_days = [r[0] for r in db.execute("SELECT day FROM crawl ORDER BY day")]
    db.close()

    used = {s["a"] for s in out_songs}
    data = {
        "generated": dt.datetime.now().isoformat(timespec="minutes"),
        "today": day,
        "snapshot_days": snap_days,
        "artists": {k: v for k, v in artists.items() if k in used},
        "songs": out_songs,
        "sources": sources_status(len(chart), len(apple), len(shazam), bool(lastfm_budget), yx_info),
        "fetch": dict(fetch.stats),
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    log(f"Wrote {OUT}: {len(out_songs)} songs, {len(used)} artists, "
        f"{os.path.getsize(OUT) / 1e6:.1f} MB. Fetch stats {fetch.stats}")


def sources_status(n_chart, n_apple, n_shazam, lastfm, yx):
    ok, part, no = "counted", "signal", "unavailable"
    return [
        {"name": "YouTube, all channels", "status": ok if yx["on"] else "needs key", "via": "YouTube Data API",
         "what": (f"Remixes, sped-up and slowed edits, lyric videos and YouTube Music audio on other channels, "
                  f"found by search: {yx['searched']:,} songs searched so far (about 40 more a day), "
                  f"{yx['videos']:,} extra uploads counted") if yx["on"] else
                 "Set YOUTUBE_API_KEY (free, Google Cloud) to count uploads on other channels"},
        {"name": "Spotify", "status": ok if n_chart else no, "via": "kworb.net",
         "what": "Lifetime and daily streams per track, daily global chart history"},
        {"name": "YouTube", "status": ok, "via": "kworb.net",
         "what": "Lifetime and daily views of official artist-channel videos, monthly estimates. "
                 "Shorts that use a song's sound are not counted anywhere"},
        {"name": "Apple Music", "status": part if n_apple else no, "via": "kworb.net",
         "what": "Worldwide chart rank and points. Apple publishes no play counts"},
        {"name": "Shazam", "status": part if n_shazam else no, "via": "shazam.com",
         "what": "Global top 200 by lookups this week. Often an early sign of TikTok virality"},
        {"name": "Deezer", "status": part, "via": "api.deezer.com",
         "what": "Release date, ISRC and Deezer's own popularity rank (not a play count)"},
        {"name": "Last.fm", "status": part if lastfm else "needs key", "via": "ws.audioscrobbler.com",
         "what": "Scrobble totals. Set LASTFM_API_KEY (free key from last.fm/api) to switch on"},
        {"name": "TikTok", "status": no, "via": "",
         "what": "No public play counts. Creative Center charts need a signed-in business account"},
        {"name": "Instagram", "status": no, "via": "",
         "what": "No public per-song audio counts or API for Reels audio"},
        {"name": "Snapchat", "status": no, "via": "",
         "what": "No public per-song data"},
        {"name": "MusicBrainz", "status": "metadata", "via": "musicbrainz.org",
         "what": "Artist country of origin and genre, matched by Spotify ID"},
    ]


if __name__ == "__main__":
    sys.exit(main())
