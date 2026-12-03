# Hit Counter

(Project folder: HitCounter.) A local dashboard that adds up a song's plays across platforms and slices them by
**song → artist → genre → country of origin**, over **all-time / year / month / week / today / trending**,
with **originals and remixes** (sped up, slowed, live, acoustic, re-recordings) counted and shown separately.

## Run it

```powershell
python -m crawler.run          # crawl (about 10 min the first time; cached pages make re-runs fast)
python serve.py
```

Then open http://localhost:8040 (not 127.0.0.1: YouTube refuses to embed videos on pages served from an IP address, so the page switches over itself). Only the Python standard library is needed.

The crawl covers up to 700 artists: everyone on today's Spotify global chart (up to 200) plus kworb's
all-time top 500 Spotify artists, keeping every track and video with 20M+ plays. Useful flags: `--artists 60`
for a quick crawl, `--chart-artists` / `--top-all-time` to change the mix of today's-chart artists versus
all-time giants, `--min-streams` to keep smaller tracks, `--history` for how many songs get monthly history.
kworb sometimes lists one recording under two Spotify IDs with the same lifetime total; those are counted once.

## Publish to GitHub Pages

`scripts\publish_pages.ps1` copies `web\` (with the latest data) to `publish\site` and force-pushes it as a
single commit to the `gh-pages` branch of github.com/markandrewjenkins/hit-counter, so the large data file
never builds up in the repo's history; `-Source` also pushes the code to `main`. One-time setup on GitHub:
create the empty public repo, then Settings > Pages > Deploy from a branch > `gh-pages` / root. The site is
then https://markandrewjenkins.github.io/hit-counter/. To publish after every daily crawl, create the empty
file `data\publish-pages.on`.

**A daily crawl is scheduled**: the Windows task "Hit Counter daily crawl" runs `scripts\crawl_daily.ps1`
at 7:00 and 3 minutes after each logon; a crawl that already succeeded that day is skipped
(`scripts\crawl_daily.ps1 -Force` runs it anyway). Logs are in `data\logs` (kept 30 days).
Run it now with `Start-ScheduledTask 'Hit Counter daily crawl'`; remove it with
`Unregister-ScheduledTask 'Hit Counter daily crawl'`. Each run saves a snapshot to
`data/snapshots.sqlite`. Once snapshots exist about 7, 30 and 365 days apart, the week, month and year
figures become exact differences between snapshots instead of estimates from the latest daily rate.
Snapshots also fill the monthly Spotify history: kworb only records daily streams while a track is in the
global top 200, so the difference between two days' lifetime totals supplies the off-chart days. Spotify
snapshots are dated by kworb's "Last updated" day, so a page read twice never adds a fake zero-play day;
months from December 2026 on are complete for every tracked song, earlier months stay chart-days-only.

Release dates: the earliest of the official video's upload month, Deezer's date and the first day on
Spotify's chart. Where none of those has a date, MusicBrainz's first release of the song (from each artist's
full discography of official albums, EPs and singles; a year-only date counts as mid-year), and after that
a last-resort search: Deezer's plain-text search (artist and title, no field filters; the earliest of up
to three exact matches, since re-releases carry later dates) and MusicBrainz's recording search, taking the
earlier of the two; then the earliest tracked YouTube upload. MusicBrainz only fills gaps because its community data has the odd
mis-dated release that would otherwise pull a song too early. The same MusicBrainz discography gives
the song's album (the first album it appeared on, else EP, else single); Deezer's album is the fallback. Each crawl looks up dates on Deezer for
up to 4,000 requests' worth of undated songs (`--deezer-new`) and up to 3,000 last-resort searches
(`--date-fallback`); answers are cached for six months. The Deezer lookup also gives each song's tempo (BPM),
which the visualizer keeps time with.

## What gets counted

| Source | Status | What it gives |
|---|---|---|
| Spotify (via kworb.net) | counted | lifetime and daily streams per track, global chart history |
| YouTube (via kworb.net) | counted | lifetime and daily views of official artist-channel videos, monthly estimates |
| Apple Music (via kworb.net) | signal | worldwide chart rank and points; Apple publishes no play counts |
| Shazam | signal | global top 200 by lookups this week |
| Deezer API | signal | release date, ISRC, popularity rank |
| Last.fm | optional | scrobbles; set `LASTFM_API_KEY` (free key from last.fm/api) |
| YouTube Data API | optional | uploads on other channels: remixes, sped-up/slowed edits, lyric videos, YouTube Music "Topic" audio. Set `YOUTUBE_API_KEY` (free, Google Cloud) |
| MusicBrainz | metadata | artist country of origin and genres (matched by Spotify ID), release dates and albums (CC0 data) |
| TikTok, Instagram, Snapchat | not available | no public play counts; TikTok Creative Center needs a signed-in business account |

The "true count" is therefore **Spotify + YouTube**: the two big platforms that publish per-song
numbers. TikTok, Reels and Snapchat audio plays can't be counted from public data. Shazam rank is
the best public sign of short-video virality.

Without a YouTube API key, YouTube figures only include videos on the artist's own channel (what kworb
tracks). With `YOUTUBE_API_KEY` set, each crawl also searches YouTube for about 40 songs (2020s first,
biggest first; two searches per song, 100 quota units each), keeps uploads with 100K+ views that are
plays of the song (covers, reactions, tutorials, compilations and mashups are dropped), and refreshes
every found upload's view count daily (1 unit per 50 videos). Found uploads are stored in
`data/youtube_found.json`; each song is re-searched every 60 days. The dashboard's "YouTube uploads"
filter switches between all channels, official + YouTube Music, and official only. Shorts that use a
song's sound are still not countable.

## How songs and versions are matched

`crawler/versions.py` parses titles. "Artist - Song (Official Video)" and the Spotify track "Song" become one
song. Tags like "(Remix)", "- Sped Up", "(Slowed + Reverb)", "(Live from …)", "(Taylor's Version)" decide
the version type. Each Spotify track and YouTube video is counted once, under its lead artist.

## Layout

- `crawler/fetch.py`: rate-limited, cached HTTP (cache in `data/cache`)
- `crawler/kworb.py`, `crawler/meta.py`: source parsers
- `crawler/run.py`: builds `web/data/dashboard.json` and the snapshot database
- `web/`: the dashboard (no build step), styled as a classic desktop media player ("Amp Classic":
  bevelled grey windows, green LCD text, seven-segment digits, Space Mono type and an Audiowide wordmark, both self-hosted in `web/fonts` under the SIL Open Font License).
  Charts is the main page; the Data Sources & About key at the foot of the left column opens the other one (and
  leads back). Page, search and filters are kept in the URL (e.g. `#/charts?win=week&view=artists&genre=Latin`), so any view can be bookmarked.
- Phones (and any window 980 px wide or less) get one column: the player, then search and the chart, then
  Data Sources & About. The filters fold behind a Filters key that sums up the current choice. Upright phones
  show each song on two lines (title, then artist) without the year and play-bar columns, and hide the empty
  video window until something plays; sideways phones put the video beside the controls. A tap picks a song
  and slides Track Info up as a sheet (✕ or a tap outside closes it); a double-tap plays it. Once the player
  scrolls out of view, a small bar along the bottom shows what's playing, with pause, next and ▲ back to the
  player. Big makes the video or visualizer fill the screen. The visualizer starts folded away on phones
  (VIS shows it), and Sync audio is hidden where the browser can't share a tab's sound. All of this lives in
  the last section of `web/style.css` and leaves the desktop layout unchanged.

## Using the dashboard

- **Status bar** (top): the Hit Counter logo and name (click either for the charts; the logo is also the tab icon),
  the byline and the live hit counter.
- **Live hit counter** (top right, one line, marked est.): all-time plays of everything in view, ticking up at
  the latest combined daily rate since the crawl, with when the last crawl ran beside it. Hover it for the
  exact total the crawl measured and how many plays happened since you opened the page. The Track
  Info panel has the same counter ("Hits so far (est.)") for the selected song, artist, genre or country.
- **Search** (top of the main area; the `/` key jumps to it): matches song titles, artists, genres and country names.
- **Filters** (one pane, two lines). Line 1 is what to count: Top list of (songs, artists, genres or
  countries), Plays (all-time → trending), Platform and YouTube uploads. Line 2 is which songs: Released
  (one row of keys: Week, Month, Year, Decade, Any, and Years ▾, which opens a year slider with two boxes to
  type the years into instead, then shows the range you picked), Versions (one switch per version type; the thin
  bar under each shows its share of plays; Split lists versions as their own rows), Only (+ Add filter for
  genres, countries and artists, shown as removable chips). Presets and Reset sit beside Search.
- **List**: each row shows the release year (the earliest version's). "Show" goes from the top 40 up to every row.
- **Change** column: plays in the chosen period against the period just before it ("Change vs" above the
  list). Auto follows Plays: All-time, Today and Trending compare the latest day with yesterday (Trending ranks
  today's plays boosted by day-over-day growth, freshness and Shazam rank, so yesterday is its natural
  comparison); Week, Month and Year compare with the 7, 30 or 365 days before. While too few rows have that
  earlier period on record yet, Auto falls back to yesterday and says so. Both
  halves of each comparison come from the same source measured the same way (our daily snapshots,
  kworb's daily chart and video history, or its monthly history for the year), never an estimate
  against a measurement, and a row shows – when less than half of its plays have both halves on record. Day-over-day fills in first; week, month and year comparisons
  fill in as snapshots build up (sooner for songs with chart or video history).
- **Tooltips** on rows: Spotify and YouTube plays with each one's share, the total, the gain and % change
  against the comparison period, the upload carrying the song (version, platform, share) and the release date.
  A small tag on the row (e.g. LIVE) marks songs where a version other than the original has most of the period's plays.
- **Totals** (top of the list): plays, Spotify / YouTube split, remix share and songs for everything in view,
  or for the selected row once you click one.
- **Player** (one window: LCD, video, visualizer): the red ▶ tile on a row (or a double-click on the row) plays the
  song's most-viewed tracked YouTube upload via the privacy-enhanced youtube-nocookie.com embed, which loads
  only when you press play. If an upload refuses embedding, the next most-viewed one is tried. Songs with no
  YouTube upload get the green Spotify mark instead and play in Spotify's own embed (the full track when this
  browser is signed in to Spotify, otherwise a 30-second preview); that's also the fallback when no YouTube
  upload will embed. ⏏ opens the song on YouTube or Spotify; prev/next walk the current list (shuffle
  optional). **Big** under the video lays it over the charts without restarting it (Esc closes). While the
  visualizer is on, the LCD analyzer shows the same sound it hears; otherwise it shows the song's last
  20 months of plays. The LCD title scrolls when it's too long to fit. Until you pick a song (a click or a
  play), hovering a row previews it on the LCD; after that, hovering leaves the LCD alone, one click shows
  the clicked song there (▶ plays it) and a double-click plays it. Starting a song (and the transport keys) makes
  a short mouse-button click (synthesized), at the volume slider's level, and the player shows "Loading…" until the sound actually
  starts; if it hasn't after 7 seconds, it suggests clicking the video. Nothing but playing changes the visuals.
- **Track Info**: the artist (photo and name) on the left, the track, its album and details on the right.
  Counted uploads are a table, one per line: where, version, title, channel, plays in the period you're
  viewing and their share, and all-time plays, sorted by the period, so it shows which upload (a new live
  video, a remix, a sped-up edit) is carrying the song right now.
- **Artist photos** (Track Info) come from Deezer's public artist search, drawn as a small pixel screen
  (click it for the sharp photo). Before anything plays, the video window shows the song's thumbnail the
  same way; the effect comes off once the YouTube player loads, because YouTube's embed rules don't allow
  anything drawn over the player.
- **Visualizer** (VIS on the player): 100 real MilkDrop presets through Butterchurn (MIT, in `web/vendor`,
  the engine Webamp uses), drawn at the screen's full pixel density (capped at 960 px wide in the panel and
  2,560 px in Big) with anti-aliasing. Almost all of its cost is JavaScript running each preset's motion
  equations on the warp mesh (measured: 48 x 36, MilkDrop's default, about 8 ms a frame; 64 x 48 about 11;
  96 x 72 about 19), not the render size, so quality adapts: it starts at 48 x 36, steps the mesh (then the
  size) down when frames run over budget and back up, as far as 64 x 48, when there's room. It draws at most
  about 60 times a second, as MilkDrop did, even on faster screens. Hover the picture for its current settings.
  Cycle changes preset on a timer you choose (10 seconds to 5 minutes); Big lays it over the charts. A page can't read sound from an
  embedded YouTube or Spotify player, so by default it listens to a silent drum machine at the song's tempo
  (Deezer's BPM, 120 when unknown) locked to the player's clock: it keeps time but doesn't hear the music.
  **Sync audio** shares this tab's sound with it (Chrome or Edge ask which tab; tick "Also share tab audio"),
  and then it reacts to the music itself, until you press it again or stop sharing. It runs only while a
  song plays (paused, it holds the frame; stopped, it goes dark) and follows only the playing song.
- **Flags** next to artists come from flagcdn.com (country from MusicBrainz).
- **Data Sources & About**: every source with its status colour-coded (green counted, amber signal only,
  blue metadata, grey needs a key, red unavailable) and how the numbers are worked out.
- Animations follow the system's reduce-motion setting.
