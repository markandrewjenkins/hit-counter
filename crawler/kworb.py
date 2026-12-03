"""Parsers for kworb.net, which republishes Spotify play counts and YouTube view counts.

kworb's robots.txt allows all crawling. Pages are plain HTML tables, parsed with regex.
"""
from __future__ import annotations

import html
import re
import unicodedata
import urllib.parse

from . import fetch

BASE = "https://kworb.net"

_TAG = re.compile(r"<[^>]+>")
_ROW = re.compile(r"<tr[^>]*>(.*?)</tr>", re.S)
_CELL = re.compile(r"<td[^>]*>(.*?)</td>", re.S)


def _text(s: str) -> str:
    return html.unescape(_TAG.sub("", s)).strip()


def _num(s: str) -> int | None:
    s = _text(s).replace(",", "").replace("~", "").replace("+", "").strip()
    if not s or s in ("--", "=", "NEW", "RE"):
        return None
    try:
        return int(float(s))
    except ValueError:
        return None


def _tables(page: str) -> list[str]:
    return re.findall(r"<table[^>]*>(.*?)</table>", page, re.S)


# --------------------------------------------------------------------- Spotify

def spotify_global_chart() -> list[dict]:
    """Today's Spotify global daily top 200, with 7-day totals and momentum."""
    page = fetch.get(f"{BASE}/spotify/country/global_daily.html", ttl_hours=6)
    if not page:
        return []
    out = []
    body = page[page.find('id="spotifydaily"'):]
    for row in _ROW.findall(body):
        cells = _CELL.findall(row)
        if len(cells) < 11:
            continue
        title_cell = cells[2]
        artists = re.findall(r'href="\.\./artist/([A-Za-z0-9]+)\.html">(.*?)</a>', title_cell)
        track = re.search(r'href="\.\./track/([A-Za-z0-9]+)\.html">(.*?)</a>', title_cell)
        if not track or not artists:
            continue
        out.append({
            "rank": _num(cells[0]),
            "track_id": track.group(1),
            "title": html.unescape(track.group(2)),
            "artist_ids": [a[0] for a in artists],
            "artist_names": [html.unescape(a[1]) for a in artists],
            "days": _num(cells[3]),
            "peak": _num(cells[4]),
            "daily": _num(cells[6]),
            "daily_change": _signed(cells[7]),
            "week": _num(cells[8]),
            "week_change": _signed(cells[9]),
            "total": _num(cells[10]),
        })
    return out


def _signed(cell: str) -> int | None:
    t = _text(cell).replace(",", "")
    try:
        return int(t)
    except ValueError:
        return None


def spotify_top_artists(limit: int) -> list[dict]:
    """Most-streamed artists of all time on Spotify (id, name)."""
    page = fetch.get(f"{BASE}/spotify/artists.html", ttl_hours=72)
    if not page:
        return []
    found = re.findall(r'href="/spotify/artist/([A-Za-z0-9]+)_songs\.html">(.*?)</a>', page)
    return [{"id": i, "name": html.unescape(n)} for i, n in found[:limit]]


def _asof(page: str) -> str | None:
    """The day kworb's numbers on a page are from ('Last updated: 2026/11/28'), as ISO."""
    m = re.search(r"Last updated:\s*(\d{4})/(\d\d)/(\d\d)", page)
    return f"{m.group(1)}-{m.group(2)}-{m.group(3)}" if m else None


def spotify_artist_songs(artist_id: str) -> dict | None:
    """Every track of an artist with lifetime streams and latest daily streams."""
    page = fetch.get(f"{BASE}/spotify/artist/{artist_id}_songs.html", ttl_hours=20)
    if not page:
        return None
    m = re.search(r"<title>(.*?) - Spotify Top Songs</title>", page)
    name = html.unescape(m.group(1)) if m else artist_id
    asof = _asof(page)
    tracks = []
    for t in _tables(page):
        if "Song Title" not in t:
            continue
        for row in _ROW.findall(t):
            cells = _CELL.findall(row)
            if len(cells) < 3:
                continue
            link = re.search(r'open\.spotify\.com/track/([A-Za-z0-9]+)"[^>]*>(.*?)</a>', cells[0])
            if not link:
                continue
            tracks.append({
                "track_id": link.group(1),
                "title": html.unescape(link.group(2)),
                "feature": _text(cells[0]).startswith("*"),
                "total": _num(cells[1]) or 0,
                "daily": _num(cells[2]) or 0,
                "asof": asof,
            })
    return {"id": artist_id, "name": name, "tracks": tracks}


def spotify_track_history(track_id: str) -> dict:
    """Daily global streams for the days a track sat in Spotify's global top 200."""
    page = fetch.get(f"{BASE}/spotify/track/{track_id}.html", ttl_hours=20)
    out: dict[str, int] = {}
    if not page:
        return out
    t = _tables(page)
    if not t:
        return out
    table = t[0]
    head = re.findall(r"<th>(.*?)</th>", table)
    if len(head) < 2 or _text(head[1]) != "Global":
        return out
    for row in _ROW.findall(table):
        cells = _CELL.findall(row)
        if len(cells) < 2:
            continue
        d = _text(cells[0])
        if not re.match(r"\d{4}/\d\d/\d\d$", d):
            continue
        s = re.search(r'class="s">([\d,]+)<', cells[1])
        if s:
            out[d.replace("/", "-")] = int(s.group(1).replace(",", ""))
    return out


# --------------------------------------------------------------------- YouTube

def youtube_slug(name: str) -> str:
    s = unicodedata.normalize("NFKD", name)
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]", "", s.lower())


_yt_index: dict[str, str] | None = None


def youtube_artist_index() -> dict[str, str]:
    """kworb's list of ~1,700 most-viewed YouTube artists: comparable name -> page slug."""
    global _yt_index
    if _yt_index is None:
        page = fetch.get(f"{BASE}/youtube/archive.html", ttl_hours=72) or ""
        _yt_index = {youtube_slug(html.unescape(n)): sl
                     for sl, n in re.findall(r'href="artist/([^"]+)\.html">(.*?)</a>', page)}
    return _yt_index


def youtube_top_videos() -> list[dict]:
    """All-time most-viewed music videos (used for artists kworb has no page for)."""
    page = fetch.get(f"{BASE}/youtube/topvideos.html", ttl_hours=20)
    out = []
    for row in _ROW.findall(page or ""):
        cells = _CELL.findall(row)
        if len(cells) < 3:
            continue
        link = re.search(r'href="video/([A-Za-z0-9_-]+)\.html">(.*?)</a>', cells[0])
        if link:
            out.append({"video_id": link.group(1), "title": html.unescape(link.group(2)),
                        "total": _num(cells[1]) or 0, "daily": _num(cells[2]) or 0,
                        "feature": False, "published": None})
    return out


def youtube_artist_videos(name: str) -> dict | None:
    """Official-channel videos for an artist with lifetime views, yesterday's views
    and the month the video was published."""
    slug = youtube_artist_index().get(youtube_slug(name)) or youtube_slug(name)
    if not slug:
        return None
    page = fetch.get(f"{BASE}/youtube/artist/{urllib.parse.quote(slug)}.html", ttl_hours=20)
    if not page:
        return None
    asof = _asof(page)
    videos = []
    for t in _tables(page):
        if "Published" not in t:
            continue
        for row in _ROW.findall(t):
            cells = _CELL.findall(row)
            if len(cells) < 4:
                continue
            link = re.search(r'href="\.\./video/([A-Za-z0-9_-]+)\.html">(.*?)</a>', cells[0])
            if not link:
                continue
            pub = _text(cells[3])
            videos.append({
                "video_id": link.group(1),
                "title": html.unescape(link.group(2)),
                "feature": _text(cells[0]).startswith("*"),
                "total": _num(cells[1]) or 0,
                "daily": _num(cells[2]) or 0,
                "published": pub.replace("/", "-") if re.match(r"\d{4}/\d\d$", pub) else None,
                "asof": asof,
            })
    return {"slug": slug, "videos": videos}


def youtube_video_history(video_id: str) -> dict:
    """Recent daily views plus kworb's monthly and yearly view estimates."""
    page = fetch.get(f"{BASE}/youtube/video/{video_id}.html", ttl_hours=20)
    out = {"daily": {}, "monthly": {}, "yearly": {}}
    if not page:
        return out
    for row in _ROW.findall(page):
        cells = _CELL.findall(row)
        if len(cells) != 2:
            continue
        k, v = _text(cells[0]), _num(cells[1])
        if v is None:
            continue
        if re.match(r"\d{4}/\d\d/\d\d$", k):
            out["daily"][k.replace("/", "-")] = v
        elif re.match(r"\d{4}/\d\d$", k):
            out["monthly"][k.replace("/", "-")] = v
        elif re.match(r"\d{4}$", k):
            out["yearly"][k] = v
    return out


# ------------------------------------------------------------------- Apple Music

def apple_music_worldwide() -> list[dict]:
    """Worldwide Apple Music song chart (points, not plays: Apple publishes no counts)."""
    page = fetch.get(f"{BASE}/apple_songs/", ttl_hours=6)
    if not page:
        return []
    out = []
    t = _tables(page)
    if not t:
        return out
    for row in _ROW.findall(t[0]):
        cells = _CELL.findall(row)
        if len(cells) < 9:
            continue
        label = _text(cells[2])
        if " - " not in label:
            continue
        artist, title = label.split(" - ", 1)
        out.append({"rank": _num(cells[0]), "artist": artist, "title": title,
                    "points": _num(cells[6])})
    return out
