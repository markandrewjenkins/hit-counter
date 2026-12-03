"""Polite HTTP fetching: per-host rate limits, retries and an on-disk cache.

Only the standard library is used so the crawler runs on a plain Python install.
"""
from __future__ import annotations

import gzip
import hashlib
import json
import os
import threading
import time
import urllib.error
import urllib.request
import urllib.parse
from urllib.parse import urlparse

# A generic client name; no personal contact details go to outside services.
USER_AGENT = "RealTop40/0.1 (personal music-stats dashboard; local, low-rate)"

# Minimum seconds between requests to one host. MusicBrainz asks for <= 1 req/s,
# Deezer allows 50 per 5 s, kworb is a one-person site so we stay gentle.
HOST_INTERVAL = {
    "musicbrainz.org": 1.1,
    "api.deezer.com": 0.15,
    "kworb.net": 0.35,
    "www.shazam.com": 1.0,
    "ws.audioscrobbler.com": 0.25,
}
DEFAULT_INTERVAL = 0.5

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE_DIR = os.path.join(ROOT, "data", "cache")

_locks: dict[str, threading.Lock] = {}
_last: dict[str, float] = {}
_guard = threading.Lock()
stats = {"network": 0, "cached": 0, "failed": 0}


def _host_lock(host: str) -> threading.Lock:
    with _guard:
        if host not in _locks:
            _locks[host] = threading.Lock()
            _last[host] = 0.0
        return _locks[host]


def _cache_path(url: str) -> str:
    h = hashlib.sha1(url.encode("utf-8")).hexdigest()
    return os.path.join(CACHE_DIR, h[:2], h + ".gz")


def get(url: str, ttl_hours: float = 12, retries: int = 3) -> str | None:
    """Return the body of url as text, or None on 404 / repeated failure."""
    url = urllib.parse.quote(url, safe=":/?&=%#+,;@!$'()*~[]")
    path = _cache_path(url)
    if ttl_hours > 0 and os.path.exists(path):
        if time.time() - os.path.getmtime(path) < ttl_hours * 3600:
            with gzip.open(path, "rt", encoding="utf-8") as f:
                body = f.read()
            stats["cached"] += 1
            return None if body == "\x00404" else body

    host = urlparse(url).netloc
    lock = _host_lock(host)
    interval = HOST_INTERVAL.get(host, DEFAULT_INTERVAL)
    for attempt in range(retries + 1):
        with lock:
            wait = _last[host] + interval - time.time()
            if wait > 0:
                time.sleep(wait)
            _last[host] = time.time()
            try:
                req = urllib.request.Request(url, headers={
                    "User-Agent": USER_AGENT,
                    "Accept-Encoding": "gzip",
                    "Accept": "text/html,application/json,text/csv,*/*",
                })
                with urllib.request.urlopen(req, timeout=30) as r:
                    raw = r.read()
                    if r.headers.get("Content-Encoding") == "gzip":
                        raw = gzip.decompress(raw)
                    charset = r.headers.get_content_charset() or "utf-8"
                    body = raw.decode(charset, errors="replace")
                stats["network"] += 1
                _store(path, body)
                return body
            except urllib.error.HTTPError as e:
                if e.code == 404:
                    stats["network"] += 1
                    _store(path, "\x00404")
                    return None
                if e.code in (429, 500, 502, 503, 504) and attempt < retries:
                    _last[host] = time.time() + 2 ** (attempt + 1)
                    continue
                stats["failed"] += 1
                return None
            except (urllib.error.URLError, TimeoutError, ConnectionError, OSError):
                if attempt < retries:
                    _last[host] = time.time() + 2 ** (attempt + 1)
                    continue
                stats["failed"] += 1
                return None
    return None


def get_json(url: str, ttl_hours: float = 12):
    body = get(url, ttl_hours)
    if body is None:
        return None
    try:
        return json.loads(body)
    except json.JSONDecodeError:
        return None


def _store(path: str, body: str) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with gzip.open(tmp, "wt", encoding="utf-8") as f:
        f.write(body)
    os.replace(tmp, path)
