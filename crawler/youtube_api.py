"""YouTube Data API v3: find uploads of a song on channels other than the artist's own
(remixes, sped-up / slowed edits, lyric videos, YouTube Music "Topic" audio) and refresh
their view counts every day.

Needs YOUTUBE_API_KEY (a free key from Google Cloud). Free quota is 10,000 units a day:
a search costs 100 units, a view-count lookup costs 1 unit per 50 videos. Found videos are
kept in data/youtube_found.json, so each song is searched once and rechecked every 60 days.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request

from . import fetch, versions

API = "https://www.googleapis.com/youtube/v3"
STATE = os.path.join(fetch.ROOT, "data", "youtube_found.json")
DAILY_BUDGET = 9_000        # leave headroom under Google's 10,000
RESEARCH_DAYS = 60          # recheck a song's search results this often
MIN_VIEWS = 100_000         # ignore uploads smaller than this
MAX_PER_SONG = 40

# Uploads that are about a song but are not plays of it.
_NOT_A_PLAY = re.compile(
    r"\b(cover|covered by|reaction|reacts?|reacting|karaoke|tutorial|lesson|how to|parody|"
    r"type beat|piano (tutorial|cover)|guitar (tutorial|cover|chords)|drum (cover|tutorial)|"
    r"dance (tutorial|challenge|practice)|choreography|behind the scenes|interview|"
    r"making of|breakdown|explained|meaning|review|vocal coach|first time hearing|"
    r"bass boosted test|1 hour|10 hours?|loop|obsessed|celebrit(y|ies)|compilation|funny|"
    r"moments|megamix|mashup|medley|vs\.?|versus|top \d+|ranking|times table|asmr)\b", re.I)


class QuotaExhausted(Exception):
    pass


def key() -> str | None:
    return os.environ.get("YOUTUBE_API_KEY")


def _quota_day() -> str:
    # Google resets the quota at midnight Pacific time.
    return (dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=8)).date().isoformat()


class Client:
    def __init__(self, api_key: str, state: dict):
        self.api_key = api_key
        self.state = state
        q = state.setdefault("quota", {})
        if q.get("day") != _quota_day():
            q.update(day=_quota_day(), used=0)
        self.quota = q

    def left(self) -> int:
        return DAILY_BUDGET - self.quota["used"]

    def _call(self, path: str, params: dict, cost: int) -> dict:
        if self.left() < cost:
            raise QuotaExhausted()
        params = dict(params, key=self.api_key)
        url = f"{API}/{path}?{urllib.parse.urlencode(params)}"
        req = urllib.request.Request(url, headers={"User-Agent": fetch.USER_AGENT, "Accept": "application/json"})
        for attempt in range(3):
            try:
                with urllib.request.urlopen(req, timeout=30) as r:
                    self.quota["used"] += cost
                    return json.loads(r.read().decode("utf-8"))
            except urllib.error.HTTPError as e:
                body = e.read().decode("utf-8", "replace")
                if e.code == 403 and ("quota" in body.lower() or "rateLimit" in body):
                    self.quota["used"] = DAILY_BUDGET
                    raise QuotaExhausted()
                if e.code == 429:  # per-minute rate limit: wait, then give up for this run
                    if attempt < 2:
                        time.sleep(20 * (attempt + 1))
                        continue
                    raise QuotaExhausted()
                if e.code in (500, 503) and attempt < 2:
                    time.sleep(2 ** attempt)
                    continue
                raise RuntimeError(f"YouTube API {path} failed: HTTP {e.code}") from None
            except (urllib.error.URLError, TimeoutError, ConnectionError):
                if attempt < 2:
                    time.sleep(2 ** attempt)
                    continue
                raise
        return {}

    def search(self, q: str, order: str = "viewCount") -> list[dict]:
        time.sleep(1.5)  # stay well under the per-minute limit
        res = self._call("search", {"part": "snippet", "type": "video", "maxResults": 50,
                                    "order": order, "q": q}, cost=100)
        out = []
        for it in res.get("items", []):
            vid = (it.get("id") or {}).get("videoId")
            sn = it.get("snippet") or {}
            if vid:
                out.append({"id": vid, "title": _unescape(sn.get("title", "")),
                            "channel": _unescape(sn.get("channelTitle", "")),
                            "channel_id": sn.get("channelId"),
                            "published": (sn.get("publishedAt") or "")[:10]})
        return out

    def views(self, ids: list[str]) -> dict[str, int]:
        out = {}
        for i in range(0, len(ids), 50):
            batch = ids[i:i + 50]
            res = self._call("videos", {"part": "statistics", "id": ",".join(batch),
                                        "maxResults": 50}, cost=1)
            for it in res.get("items", []):
                n = (it.get("statistics") or {}).get("viewCount")
                if n is not None:
                    out[it["id"]] = int(n)
        return out


def _unescape(s: str) -> str:
    import html
    return html.unescape(s)


def load_state() -> dict:
    if os.path.exists(STATE):
        with open(STATE, encoding="utf-8") as f:
            return json.load(f)
    return {"songs": {}, "videos": {}, "quota": {}}


def save_state(state: dict) -> None:
    os.makedirs(os.path.dirname(STATE), exist_ok=True)
    tmp = STATE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(state, f, ensure_ascii=False)
    os.replace(tmp, STATE)


def song_id(artist: str, title_key: str) -> str:
    return versions.key(artist) + "|" + title_key


def channel_kind(channel: str, artist_names: list[str]) -> str:
    """official (artist's own channel / VEVO), topic (YouTube Music auto-generated audio) or other."""
    if channel.endswith(" - Topic"):
        return "topic"
    ck = versions.key(channel.replace("VEVO", "").replace("Vevo", ""))
    for a in artist_names:
        ak = versions.key(a)
        if ak and (ck == ak or ck == ak + "official" or ck == "official" + ak):
            return "official"
    return "other"


def match(video: dict, song_key: str, artist_names: list[str]) -> tuple[str, str] | None:
    """(version type, channel kind) if this search result is a play of the song, else None."""
    title = video["title"]
    if _NOT_A_PLAY.search(title):
        return None
    tk = versions.key(title)
    if song_key not in tk:
        return None
    kind = channel_kind(video["channel"], artist_names)
    if kind == "topic":
        # Topic uploads are titled with the bare song name on the artist's Topic channel.
        if not any(versions.key(a) in versions.key(video["channel"]) for a in artist_names):
            return None
    elif not any(versions.key(a) and versions.key(a) in tk + versions.key(video["channel"]) for a in artist_names):
        return None  # a different song with the same name
    skey, _, vtype = versions.youtube_song(title, artist_names)
    if skey != song_key and not (skey.startswith(song_key) and len(skey) - len(song_key) <= 3):
        if kind != "topic":
            return None
        vtype = versions.classify(title)
    if vtype == "Original":  # e.g. 'Song - Artist (sped up)' where the tag follows the artist
        vtype = versions.classify(title)
    if re.search(r"\b8d\b|nightcore|bass boost", title, re.I) and vtype == "Original":
        vtype = "Remix"
    return vtype, kind


def discover(client: Client, state: dict, todo: list[dict], skip_ids: set[str], log) -> int:
    """Search for songs in `todo` (biggest first). Each item: {sid, artist, artists, title, key}."""
    today = dt.date.today()
    searched = 0
    for song in todo:
        rec = state["songs"].get(song["sid"])
        if rec and (today - dt.date.fromisoformat(rec["searched"])).days < RESEARCH_DAYS:
            continue
        if client.left() < 260:  # keep room for the view refresh
            break
        q_title = song["title"]
        try:
            results = client.search(f"{song['artist']} {q_title}")
            results += client.search(f'{song["artist"]} {q_title} remix|"sped up"|slowed|nightcore|lyrics|edit')
        except QuotaExhausted:
            break
        found = (rec or {}).get("videos", [])
        known = set(found)
        for v in results:
            if v["id"] in skip_ids or v["id"] in known:
                continue
            owner = state["videos"].get(v["id"])
            if owner and owner["sid"] != song["sid"]:
                continue  # already credited to another song
            m = match(v, song["key"], song["artists"])
            if not m:
                continue
            vtype, kind = m
            state["videos"][v["id"]] = {"sid": song["sid"], "title": v["title"], "channel": v["channel"],
                                        "published": v["published"], "type": vtype, "kind": kind}
            found.append(v["id"])
            known.add(v["id"])
        state["songs"][song["sid"]] = {"searched": today.isoformat(), "videos": found[:MAX_PER_SONG * 2]}
        searched += 1
    log(f"  YouTube search: {searched} songs searched, {client.quota['used']} of {DAILY_BUDGET} units used today")
    return searched


def refresh(client: Client, state: dict, log) -> None:
    """Fetch today's view counts for every found video; drop small ones."""
    ids = list(state["videos"])
    try:
        counts = client.views(ids)
    except QuotaExhausted:
        log("  YouTube refresh stopped: daily quota used up; keeping yesterday's counts")
        return
    for vid in ids:
        if vid in counts:
            state["videos"][vid]["views"] = counts[vid]
            state["videos"][vid]["checked"] = dt.date.today().isoformat()
        elif "views" not in state["videos"][vid]:
            state["videos"][vid]["gone"] = True  # deleted or private
    # Keep each song's biggest uploads only.
    for sid, rec in state["songs"].items():
        vids = [v for v in rec["videos"] if v in state["videos"]]
        vids.sort(key=lambda v: -state["videos"][v].get("views", 0))
        keep = [v for v in vids if state["videos"][v].get("views", 0) >= MIN_VIEWS][:MAX_PER_SONG]
        for v in vids:
            if v not in keep:
                state["videos"].pop(v, None)
        rec["videos"] = keep
    log(f"  YouTube refresh: {len(counts)} videos, {client.quota['used']} units used today")
