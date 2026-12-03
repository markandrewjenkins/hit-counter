"""Title parsing: which song a track or video belongs to, and which version it is."""
from __future__ import annotations

import re
import unicodedata

VERSION_ORDER = ["Original", "Remix", "Sped up", "Slowed", "Live", "Acoustic",
                 "Re-recording", "Instrumental"]

_RULES = [  # (label, pattern) checked in order against the bracketed/dashed parts
    ("Original", r"radio edit|single version|album version|clean|explicit|remaster|"
                 r"from .*(soundtrack|movie|film|series)|original mix|main version"),
    ("Sped up", r"sped[\s-]*up|speed[\s-]*up|nightcore|\bfaster\b"),
    ("Slowed", r"slowed|reverb|\bslow(er)?\s+version"),
    ("Instrumental", r"instrumental|karaoke|backing track"),
    ("Live", r"\blive\b|unplugged|session\b|tiny desk|mtv\b|big weekend|festival|glastonbury|"
             r"coachella|concert|on tour|lounge\b"),
    ("Acoustic", r"acoustic|stripped|piano version|orchestral"),
    ("Re-recording", r"taylor'?s version|re-?recorded|\(\d{4} version\)"),
    ("Remix", r"remix|\bmix\b|\brmx\b|\bvip\b|\bflip\b|bootleg|\bedit\b|rework|refix|"
              r"\bversion\b|en espa[nñ]ol|spanish version|\bjersey\b"),
]

# Parts of YouTube titles that describe the upload, not the song.
_YT_NOISE = re.compile(
    r"\b(official\s+)?(music\s+)?(video|audio|visuali[sz]er|lyric(s)?(\s+video)?|mv|m/v|"
    r"performance\s+video|dance\s+video|video\s+oficial|clipe\s+oficial|clip\s+officiel|"
    r"letra|lyrics?)\b|\bofficial\b|\bhd\b|\b4k\b|\bremastered( \d{4})?\b|\bexplicit\b|"
    r"\bdirected by .*$", re.I)

_FEAT = re.compile(r"\s*[\(\[]\s*(feat\.?|ft\.?|featuring|with|w/)\s+[^\)\]]*[\)\]]"
                   r"|\s+\b(feat\.?|ft\.?|featuring)\s+.*$", re.I)


def fold(s: str) -> str:
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c)).lower()
    s = s.replace("&", " and ").replace("’", "'")
    return s


def key(s: str) -> str:
    """Comparison key: case, accent and punctuation insensitive. Keeps non-Latin scripts."""
    s = fold(s)
    return re.sub(r"[^\w]+", "", s, flags=re.U).replace("_", "")


_TRAILING = re.compile(r"\s+((?:remix|rmx|sped up|slowed(?: \+ reverb)?|"
                       r"live performance|live session|acoustic version))\s*$", re.I)


def _parts(title: str) -> tuple[str, list[str]]:
    """Split 'Song (Remix) - Sped Up [Live]' into base 'Song' and descriptor parts."""
    title = re.sub(r"\s*[\(\[][^\)\]]*$", "", title)  # kworb truncates long titles mid-bracket
    descriptors = re.findall(r"[\(\[]([^\)\]]*)[\)\]]", title)
    base = re.sub(r"[\(\[][^\)\]]*[\)\]]", " ", title)
    if " - " in base:
        head, *tail = base.split(" - ")
        base = head
        descriptors += tail
    m = _TRAILING.search(base)
    if m:  # 'Caramelo Remix', '"Song" Live Performance'
        descriptors.append(m.group(1))
        base = base[: m.start()]
    base = base.strip().strip("\"'“”").strip()
    return base, [d.strip() for d in descriptors if d.strip()]


def classify(title: str) -> str:
    _, descriptors = _parts(title)
    for d in descriptors:
        d = fold(d)
        if re.search(r"^(feat|ft|with|w/|from)\b", d):
            continue
        for label, pat in _RULES:
            if re.search(pat, d, re.I):
                return label
    return "Original"


def version_name(title: str) -> str:
    """Human label for a specific version, e.g. 'Mark Ronson Remix' or 'Sped Up'."""
    _, descriptors = _parts(title)
    for d in descriptors:
        if re.search(r"^(feat|ft|with|w/)\b", d, re.I):
            continue
        for label, p in _RULES:
            if re.search(p, fold(d), re.I):
                return "" if label == "Original" else d
    return ""


def spotify_song(title: str) -> tuple[str, str, str]:
    """(song key, display base title, version type) for a Spotify track title."""
    base, _ = _parts(_FEAT.sub(" ", title))
    return key(base) or key(title), base or title, classify(title)


_QUOTED = re.compile(r"(?:^|\s)[\"“‘']([^\"”’]{2,}?)[\"”’'](?=\s|$|\()")
_SEP = re.compile(r"^(.*?)\s*(?: - | \| |: )\s*(.*)$")


def youtube_song(title: str, artist_names: list[str]) -> tuple[str, str, str]:
    """Same for a YouTube video title like 'Artist - Song (Official Video)'."""
    t = re.sub(r"\*[^*]*\*", " ", title)                      # *OFFICIAL FRIENDZONE ANTHEM*
    t = re.sub(r"^\s*\d{1,2}\.\s+", "", t)                    # '22. Song'
    t = re.sub(r"^(full (song|video)|lyrical|video song)\s*:\s*", "", t, flags=re.I)
    t = re.sub(r"\s[–—]\s", " - ", t)               # en/em dash separators
    aks = [key(a) for a in artist_names if key(a)]
    for step in range(3):
        m = _SEP.match(t)
        if not m:
            break
        left, right = m.group(1), m.group(2)
        lk = key(left)
        rk = key(_YT_NOISE.sub(" ", _FEAT.sub(" ", right)))
        if any(a in lk for a in aks) or (step == 0 and ("," in left or " x " in left.lower() or " & " in left)):
            t = right          # 'Artist - Song', possibly repeated
            continue
        if step == 0:
            if not rk or any(rk.startswith(a) and len(rk) - len(a) <= 6 for a in aks):
                t = left       # 'Song | Official Video' or 'Song - Artist'
            elif " - " in m.group(0) or ": " in m.group(0):
                t = right      # 'Other Lead - Song' (this artist is featured)
            else:
                t = left
        break
    q = _QUOTED.search(t)
    if q:                      # BTS 'Dynamite' Official MV / "Where Are Ü Now" with Justin Bieber
        t = q.group(1) + " " + " ".join(f"({d})" for d in re.findall(r"[\(\[]([^\)\]]*)[\)\]]", t[q.end():]))
    t = _FEAT.sub(" ", t)
    version = classify(t)
    t = re.sub(r"[\(\[]([^\)\]]*)[\)\]]",
               lambda m: " " if _YT_NOISE.search(m.group(1)) or version != "Original" else m.group(0), t)
    t = re.sub(r"\s*\|.*$", "", t)
    t = _YT_NOISE.sub(" ", t)
    base, _ = _parts(t)
    base = re.sub(r"\s+", " ", base).strip(" -–|:")
    return key(base), base, version
