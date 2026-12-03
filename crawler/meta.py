"""Metadata and secondary signals: MusicBrainz (country, genre), Deezer (release date,
rank), Shazam (chart rank), Last.fm (scrobbles, optional API key)."""
from __future__ import annotations

import csv
import io
import os
import urllib.parse

from . import fetch

MB = "https://musicbrainz.org/ws/2"

# Coarse genre buckets, checked in order; first match wins. Keeps the genre view readable.
GENRE_BUCKETS = [
    ("K-pop", ["k-pop", "korean"]),
    ("J-pop / Anime", ["j-pop", "anime", "japanese", "j-rock"]),
    ("Latin", ["reggaeton", "latin", "urbano", "bachata", "corrido", "regional mexican",
               "dembow", "salsa", "cumbia", "trap latino", "banda", "sertanejo", "funk carioca",
               "brazilian funk", "funk brasileiro"]),
    ("Afrobeats", ["afrobeat", "amapiano", "afro"]),
    ("Desi", ["bollywood", "filmi", "punjabi", "indian", "desi", "hindi"]),
    ("Hip hop", ["hip hop", "hip-hop", "rap", "trap", "drill", "grime"]),
    ("R&B", ["r&b", "rnb", "soul", "neo soul"]),
    ("Country", ["country", "americana"]),
    ("Electronic", ["house", "edm", "electronic", "techno", "dance", "trance", "dubstep",
                    "drum and bass", "electro"]),
    ("Rock / Alt", ["rock", "metal", "punk", "grunge", "emo", "alternative"]),
    ("Indie / Folk", ["indie", "folk", "singer-songwriter", "bedroom"]),
    ("Pop", ["pop"]),
]


def bucket_genre(genres: list[str]) -> str:
    joined = [g.lower() for g in genres]
    for g in joined:  # most-voted genre decides, then fall back to any match
        if g.endswith("pop") and not any(x in g for x in ("k-pop", "j-pop", "latin", "afro", "c-pop")):
            return "Pop"  # electropop, art pop, synth-pop ... are pop first
        for bucket, keys in GENRE_BUCKETS:
            if any(k in g for k in keys):
                return bucket
    return "Other" if genres else "Unknown"


def musicbrainz_artist(spotify_id: str, name: str) -> dict:
    """Country of origin and genres for an artist, matched exactly by Spotify URL."""
    res = fetch.get_json(
        f"{MB}/url?resource=https://open.spotify.com/artist/{spotify_id}&inc=artist-rels&fmt=json",
        ttl_hours=24 * 30)
    mbid = None
    if res:
        for rel in res.get("relations", []):
            if rel.get("artist"):
                mbid = rel["artist"]["id"]
                break
    if not mbid:  # fall back to a strict name search
        q = urllib.parse.quote(f'artist:"{name}"')
        res = fetch.get_json(f"{MB}/artist/?query={q}&fmt=json&limit=3", ttl_hours=24 * 30)
        for a in (res or {}).get("artists", []):
            if a.get("score", 0) >= 95 and a.get("name", "").lower() == name.lower():
                mbid = a["id"]
                break
    if not mbid:
        return {"mbid": None, "country": None, "area": None, "genres": [], "type": None}
    a = fetch.get_json(f"{MB}/artist/{mbid}?inc=genres+tags&fmt=json", ttl_hours=24 * 30) or {}
    genres = sorted(a.get("genres", []), key=lambda g: -g.get("count", 0))
    names = [g["name"] for g in genres]
    if not names:
        tags = sorted(a.get("tags", []), key=lambda g: -g.get("count", 0))
        names = [t["name"] for t in tags[:5]]
    country = a.get("country")
    area = (a.get("area") or {}).get("name")
    if not country:
        codes = ((a.get("area") or {}).get("iso-3166-1-codes") or [])
        country = codes[0] if codes else None
    return {"mbid": mbid, "country": country, "area": area, "genres": names[:6],
            "type": a.get("type"), "begin": (a.get("life-span") or {}).get("begin")}


def musicbrainz_discography(mbid: str, max_pages: int = 12) -> dict:
    """Every official release credited to the artist (albums, singles, EPs) with its track list, folded
    into {song key: {"date", "album", "atype"}}: the song's earliest release date, and the first album
    (else EP, else single) it appeared on. MusicBrainz data is CC0; the API asks for <= 1 request/s."""
    from . import versions
    rank = {"Album": 0, "EP": 1, "Single": 2}
    out: dict[str, dict] = {}
    offset = 0
    for _ in range(max_pages):
        res = fetch.get_json(f"{MB}/release?artist={mbid}&status=official&inc=recordings+release-groups"
                             f"&limit=100&offset={offset}&fmt=json", ttl_hours=24 * 30)
        rels = (res or {}).get("releases") or []
        for r in rels:
            date = r.get("date") or ""
            if len(date) < 4:
                continue
            rg = r.get("release-group") or {}
            ptype = rg.get("primary-type") or "Other"
            if rg.get("secondary-types"):          # compilations, live albums, remix albums, soundtracks
                ptype = "Other"
            for medium in r.get("media") or []:
                for tr in medium.get("tracks") or []:
                    title = (tr.get("recording") or {}).get("title") or tr.get("title") or ""
                    k, _, vtype = versions.spotify_song(title)
                    if not k:
                        continue
                    o = out.setdefault(k, {"date": None, "album": None, "atype": None, "_ad": None})
                    if len(date) >= 7 and (o["date"] is None or date < o["date"]):
                        o["date"] = date
                    elif o["date"] is None and len(date) == 4:
                        o["year"] = min(o.get("year") or date, date)
                    if vtype == "Original" and ptype in rank:
                        better = (o["atype"] is None or rank[ptype] < rank[o["atype"]] or
                                  (ptype == o["atype"] and date < (o["_ad"] or "9999")))
                        if better:
                            o["album"], o["atype"], o["_ad"] = rg.get("title") or r.get("title"), ptype, date
        offset += len(rels)
        if not rels or offset >= (res or {}).get("release-count", 0):
            break
    for o in out.values():
        o.pop("_ad", None)
    return out


def deezer_track(artist: str, title: str, ttl_hours: float = 24 * 14) -> dict | None:
    """Release date, ISRC and Deezer's popularity rank for a song."""
    q = urllib.parse.quote(f'artist:"{artist}" track:"{title}"')
    res = fetch.get_json(f"https://api.deezer.com/search?q={q}&limit=5", ttl_hours=ttl_hours)
    hits = (res or {}).get("data") or []
    if not hits:
        return None
    want = title.lower()
    hit = next((h for h in hits if h.get("title", "").lower() == want), hits[0])
    t = fetch.get_json(f"https://api.deezer.com/track/{hit['id']}", ttl_hours=ttl_hours) or {}
    return {"deezer_id": hit["id"], "rank": hit.get("rank"),
            "release_date": t.get("release_date") or (t.get("album") or {}).get("release_date"),
            "isrc": t.get("isrc"), "album": (t.get("album") or {}).get("title"), "bpm": t.get("bpm") or None}


def _same_artist(want: str, names) -> bool:
    w = want.casefold()
    return any(n and (n.casefold() == w or w in n.casefold().split(" & ") or w in n.casefold().split(", ")) for n in names)


def deezer_loose(artist: str, title: str) -> str | None:
    """Release date from a plain-text Deezer search ("artist title", no field filters, feat./brackets
    stripped), for songs the strict search missed. Only an exact song-key and artist match counts."""
    from . import versions
    k, base, _ = versions.spotify_song(title)
    q = urllib.parse.quote(f"{artist} {base}")
    res = fetch.get_json(f"https://api.deezer.com/search?q={q}&limit=10", ttl_hours=24 * 180)
    dates = []
    hits = [h for h in (res or {}).get("data") or []
            if versions.spotify_song(h.get("title", ""))[0] == k and _same_artist(artist, [(h.get("artist") or {}).get("name")])]
    for h in hits[:3]:           # a song's later re-releases (deluxe, compilations) carry later dates: take the earliest
        t = fetch.get_json(f"https://api.deezer.com/track/{h['id']}", ttl_hours=24 * 180) or {}
        d = t.get("release_date") or (t.get("album") or {}).get("release_date")
        if d and d != "0000-00-00":
            dates.append(d)
    return min(dates) if dates else None


def musicbrainz_recording_date(artist: str, title: str) -> str | None:
    """First release date of the song's recordings on MusicBrainz (recording search), matched by song key
    and credited artist; the earliest full date wins, a year alone only when that's all there is."""
    from . import versions
    k, base, _ = versions.spotify_song(title)
    q = urllib.parse.quote(f'recording:"{base}" AND artist:"{artist}"')
    res = fetch.get_json(f"{MB}/recording?query={q}&limit=25&fmt=json", ttl_hours=24 * 180)
    full, years = [], []
    for r in (res or {}).get("recordings") or []:
        if (r.get("score") or 0) < 80 or versions.spotify_song(r.get("title", ""))[0] != k:
            continue
        if not _same_artist(artist, [c.get("name") for c in r.get("artist-credit") or [] if isinstance(c, dict)]):
            continue
        d = r.get("first-release-date") or ""
        (full if len(d) >= 7 else years if len(d) == 4 else []).append(d)
    if full:
        return min(full)
    return min(years) + "-07-01" if years else None


def deezer_artist(name: str) -> dict | None:
    """The artist's photo on Deezer (250 px square), matched by exact name. None if Deezer has no photo."""
    q = urllib.parse.quote(name)
    res = fetch.get_json(f"https://api.deezer.com/search/artist?q={q}&limit=5", ttl_hours=24 * 30)
    want = name.casefold()
    hit = next((h for h in (res or {}).get("data") or [] if h.get("name", "").casefold() == want), None)
    img = (hit or {}).get("picture_medium") or ""
    if not hit or "/artist//" in img:          # Deezer's grey placeholder has an empty image hash
        return None
    return {"id": hit["id"], "img": img}


def shazam_chart(region: str = "world") -> list[dict]:
    """Shazam top 200 (lookups over the past week). Ranks only; Shazam publishes no counts."""
    body = fetch.get(f"https://www.shazam.com/services/charts/csv/top-200/{region}", ttl_hours=12)
    if not body:
        return []
    lines = body.lstrip("﻿").splitlines()
    start = next((i for i, l in enumerate(lines) if l.startswith("Rank,")), None)
    if start is None:
        return []
    out = []
    for r in csv.DictReader(io.StringIO("\n".join(lines[start:]))):
        try:
            out.append({"rank": int(r["Rank"]), "artist": r["Artist"], "title": r["Title"]})
        except (KeyError, ValueError):
            continue
    return out


def lastfm_track(artist: str, title: str) -> dict | None:
    """Last.fm scrobbles (plays logged from Spotify, Apple Music, YouTube Music, etc.).
    Needs a free API key in LASTFM_API_KEY; skipped when it is not set."""
    key = os.environ.get("LASTFM_API_KEY")
    if not key:
        return None
    q = urllib.parse.urlencode({"method": "track.getInfo", "artist": artist, "track": title,
                                "api_key": key, "format": "json", "autocorrect": 1})
    res = fetch.get_json(f"https://ws.audioscrobbler.com/2.0/?{q}", ttl_hours=20)
    t = (res or {}).get("track")
    if not t:
        return None
    return {"playcount": int(t.get("playcount", 0)), "listeners": int(t.get("listeners", 0))}


def lastfm_search(title: str, artist_keys: list[str], artist: str = "") -> dict | None:
    """Find a song Last.fm files under a different title, e.g. 'See You Again (feat. Charlie Puth)':
    search by title, keep results by one of the credited artists, take the most-listened."""
    key = os.environ.get("LASTFM_API_KEY")
    if not key:
        return None
    from .versions import key as vkey
    params = {"method": "track.search", "track": title, "api_key": key, "format": "json", "limit": 30}
    if artist:
        params["artist"] = artist
    q = urllib.parse.urlencode(params)
    res = fetch.get_json(f"https://ws.audioscrobbler.com/2.0/?{q}", ttl_hours=20)
    hits = (((res or {}).get("results") or {}).get("trackmatches") or {}).get("track") or []
    tk = vkey(title)
    hits = [h for h in hits if vkey(h.get("artist", "")) in artist_keys and vkey(h.get("name", "")).startswith(tk)]
    if not hits:
        return None
    best = max(hits, key=lambda h: int(h.get("listeners") or 0))
    return lastfm_track(best["artist"], best["name"])
