/* Hit Counter dashboard. Reads data/dashboard.json (written by `python -m crawler.run`).
   One screen: a player + video window and page nav on the left; a live hit counter, search and
   an equalizer of filters on top. Page and filters live in the URL hash (e.g. #/charts?win=week). */
(function () {
  // YouTube refuses embeds (error 150) on pages served from a bare IP address, so use the localhost name.
  if (location.hostname === "127.0.0.1") { location.replace(location.href.replace("//127.0.0.1", "//localhost")); return; }
  const { fmt, lineChart, showTip, hideTip } = window.Charts;
  const $ = id => document.getElementById(id);
  const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  // ------------------------------------------------------------ options
  const WINDOWS = [["all", "All-time"], ["year", "Year"], ["month", "Month"], ["week", "Week"], ["day", "Today"], ["trend", "Trending"]];
  const VIEWS = [["songs", "Songs"], ["artists", "Artists"], ["genres", "Genres"], ["countries", "Countries"]];
  const RELS = [["week", "Week"], ["month", "Month"], ["year", "Year"], ["decade", "Decade"], ["all", "Any year"]];
  const PLATS = ["sp", "both", "yt"];
  const PLAT_NAME = { sp: "Spotify only", both: "Spotify + YouTube", yt: "YouTube only" };
  const YTCHS = ["official", "music", "all"];
  const YTCH_NAME = { official: "Official channel", music: "+ YouTube Music", all: "All channels" };
  const VTYPES = ["Original", "Remix", "Sped up", "Slowed", "Live", "Acoustic", "Re-recording", "Instrumental"];
  const VSHORT = { Original: "Orig", Remix: "Remix", "Sped up": "Sped", Slowed: "Slow", Live: "Live", Acoustic: "Acou", "Re-recording": "Re-rec", Instrumental: "Instr" };
  const WIN_NOUN = { all: "since release", year: "past 12 months", month: "past 30 days", week: "past 7 days", day: "per day (latest)", trend: "per day, trending" };
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  const PAGES = {
    charts: { title: "Charts", sub: "Spotify streams plus YouTube views, by song, artist, genre or country", off: [] },
    sources: { title: "Data Sources & About", sub: "Where every number comes from, and what can't be counted", off: "all" },
  };

  const CMPS = [["auto", "Auto"], ["day", "Yesterday"], ["week", "Prev. 7 days"], ["month", "Prev. 30 days"], ["year", "Prev. 12 months"]];
  const DEFAULTS = { cmp: "auto", win: "all", view: "songs", rel: "decade", yFrom: null, yTo: null, plat: "both", ytch: "all", split: false,
    vers: VTYPES.slice(), genres: [], countries: [], artists: [], eqOn: true };
  const PRESETS = [
    ["Default: this decade's biggest", {}],
    ["New this week", { rel: "week", win: "all" }],
    ["New this month", { rel: "month", win: "all" }],
    ["Trending now", { win: "trend", rel: "year" }],
    ["All-time giants", { rel: "all", win: "all" }],
    ["Hottest this week, any age", { rel: "all", win: "week" }],
    ["Remixes & edits only", { vers: VTYPES.filter(v => v !== "Original"), split: true, rel: "all" }],
    ["Latin", { genres: ["Latin"], rel: "all" }],
    ["K-pop", { genres: ["K-pop"], rel: "all" }],
    ["Hip hop", { genres: ["Hip hop"] }],
    ["Artists ranked", { view: "artists", rel: "all" }],
    ["Countries ranked", { view: "countries", rel: "all" }],
    ["Spotify only", { plat: "sp" }],
    ["YouTube, every channel", { plat: "yt", ytch: "all" }],
  ];

  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const saved = JSON.parse(localStorage.getItem("hc") || "{}");
  const state = Object.assign(JSON.parse(JSON.stringify(DEFAULTS)),
    { visShow: true, vizPreset: 0, vizCycle: false, vizCycleSec: 20, vol: 70, shuffle: false }, saved,
    { page: "charts", sel: null, q: "", motion: reduced ? "off" : "on" });   // motion follows the system's reduce-motion setting
  if (typeof state.limit !== "number") state.limit = 40;
  const isPhone = () => matchMedia("(max-width: 980px)").matches;   // the phone layout (see the end of style.css)
  if (!("visShow" in saved) && isPhone()) state.visShow = false;   // phones start with the visualizer folded away

  let D = null, SONG = null, minYear = 1960, curYear = new Date().getFullYear();
  const regionName = new Intl.DisplayNames(["en"], { type: "region" });
  const country = c => { try { return c ? regionName.of(c) : "Unknown"; } catch { return c || "Unknown"; } };
  const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`;
  const color = k => getComputedStyle(document.body).getPropertyValue(k).trim();
  const amp = () => true;

  // ------------------------------------------------------------ small widgets
  const SEGS = { 0: "abcdef", 1: "bc", 2: "abdeg", 3: "abcdg", 4: "bcfg", 5: "acdfg", 6: "acdefg", 7: "abc", 8: "abcdefg",
    9: "abcdfg", b: "cdefg", B: "cdefg", t: "defg", T: "defg", "-": "g" };
  const hSeg = y => `2.4,${y} 3.4,${y - 1} 8.6,${y - 1} 9.6,${y} 8.6,${y + 1} 3.4,${y + 1}`;
  const vSeg = (x, a, b) => `${x},${a} ${x + 1},${a + 1} ${x + 1},${b - 1} ${x},${b} ${x - 1},${b - 1} ${x - 1},${a + 1}`;
  const SEG_PTS = { a: hSeg(1.5), g: hSeg(10), d: hSeg(18.5), f: vSeg(1.5, 2.3, 9.7), b: vSeg(10.5, 2.3, 9.7), e: vSeg(1.5, 10.3, 17.7), c: vSeg(10.5, 10.3, 17.7) };
  const NS = "http://www.w3.org/2000/svg";
  function seg7(text) {
    const wrap = make("span", "seg7");
    wrap.setAttribute("role", "img"); wrap.setAttribute("aria-label", text);
    for (const ch of text) {
      if (SEGS[ch] || ".,:".includes(ch)) {
        const svg = document.createElementNS(NS, "svg"); svg.setAttribute("aria-hidden", "true");
        if (SEGS[ch]) {
          svg.setAttribute("viewBox", "0 0 12 20");
          for (const s in SEG_PTS) {
            const p = document.createElementNS(NS, "polygon");
            p.setAttribute("points", SEG_PTS[s]); p.setAttribute("class", SEGS[ch].includes(s) ? "on" : "off"); svg.appendChild(p);
          }
        } else {
          svg.setAttribute("viewBox", "0 0 4 20"); svg.setAttribute("class", ch === ":" ? "dot colon" : "dot");
          for (const y of ch === ":" ? [5, 13] : [17]) {
            const r = document.createElementNS(NS, "rect");
            r.setAttribute("x", "0.8"); r.setAttribute("y", String(y)); r.setAttribute("width", "2.2"); r.setAttribute("height", "2.2");
            r.setAttribute("class", "on"); svg.appendChild(r);
          }
        }
        wrap.appendChild(svg);
      } else { const t = make("span", "seg7-txt", ch); t.setAttribute("aria-hidden", "true"); wrap.appendChild(t); }
    }
    return wrap;
  }

  /* Odometer digits, grouped in threes; updates only the digits that changed. */
  function odometer(el, n, width) {
    const s = String(Math.max(0, Math.floor(n))).padStart(width, "0");
    if (el.dataset.w !== String(s.length)) {
      el.replaceChildren(); el.dataset.w = String(s.length);
      for (let i = 0; i < s.length; i++) {
        if (i && (s.length - i) % 3 === 0) el.appendChild(make("i"));
        el.appendChild(make("b"));
      }
    }
    const digits = el.querySelectorAll("b");
    const firstSig = s.search(/[1-9]/);
    for (let i = 0; i < s.length; i++) {
      if (digits[i].textContent !== s[i]) digits[i].textContent = s[i];
      digits[i].classList.toggle("lead", firstSig === -1 ? i < s.length - 1 : i < firstSig);
    }
    el.setAttribute("aria-label", Math.floor(n).toLocaleString());
  }

  function flag(cc) {
    if (!cc || !/^[A-Z]{2}$/.test(cc) || cc.startsWith("X")) return null;
    const img = make("img", "flag");
    const c = cc.toLowerCase();
    img.src = `https://flagcdn.com/16x12/${c}.png`; img.srcset = `https://flagcdn.com/32x24/${c}.png 2x`;
    img.width = 16; img.height = 12; img.alt = ""; img.loading = "lazy"; img.title = country(cc);
    img.referrerPolicy = "no-referrer";
    img.onerror = () => img.remove();
    return img;
  }

  /* A picture drawn as a little low-res screen, like the DJ cards in Neon Skyway: averaged down to a
     w x h grid on a canvas, shown scaled up with hard pixels, cut to a few colour steps by the
     #lcd-steps SVG filter, with scanlines and a slow sweep over it (styles: .pxscreen). */
  function pixelScreen(url, w, h, cls, label) {
    const box = make("div", "pxscreen" + (cls ? " " + cls : ""));
    if (label) { box.setAttribute("role", "img"); box.setAttribute("aria-label", label); box.title = label; }
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    box.append(c, make("i", "px-scan"), make("i", "px-sweep"));
    const img = new Image(); img.referrerPolicy = "no-referrer";
    img.onload = () => {
      const x = c.getContext("2d"); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high";
      const k = Math.max(w / img.width, h / img.height), sw = w / k, sh = h / k;   // cover crop
      x.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, 0, 0, w, h);
      box.classList.add("on");
    };
    img.onerror = () => box.classList.add("fail");
    img.src = url; img.alt = ""; img.className = "px-src";
    box.appendChild(img);   // the sharp original, shown when the screen is clicked (.clear)
    return box;
  }

  // ------------------------------------------------------------ URL state
  function readHash() {
    const [path, query] = location.hash.replace(/^#\/?/, "").split("?");
    state.page = PAGES[path] ? path : "charts";
    const p = new URLSearchParams(query || "");
    const pick = (k, list) => { const v = p.get(k); if (v && list.includes(v)) state[k] = v; };
    pick("win", WINDOWS.map(x => x[0])); pick("view", VIEWS.map(x => x[0])); pick("plat", PLATS); pick("ytch", YTCHS);
    pick("rel", RELS.map(x => x[0]).concat("range"));
    pick("cmp", CMPS.map(x => x[0]));
    if (p.has("from")) state.yFrom = +p.get("from") || null;
    if (p.has("to")) state.yTo = +p.get("to") || null;
    if (p.has("split")) state.split = p.get("split") === "1";
    if (p.has("vers")) { const vs = p.get("vers").split(",").filter(v => VTYPES.includes(v)); if (vs.length) state.vers = vs; }
    for (const [k, key] of [["genre", "genres"], ["country", "countries"], ["artist", "artists"]])
      if (p.has(k)) state[key] = p.get(k).split(",").filter(Boolean);
    if (p.has("eq")) state.eqOn = p.get("eq") !== "off";
    state.q = p.get("q") || "";
    state.sel = p.get("sel") || null;
    $("q").value = state.q;
  }
  function query() {
    const p = new URLSearchParams();
    for (const k of ["win", "view", "rel", "plat", "ytch", "cmp"]) if (state[k] !== DEFAULTS[k]) p.set(k, state[k]);
    if (state.rel === "range") { p.set("from", state.yFrom); p.set("to", state.yTo); }
    if (state.split) p.set("split", "1");
    if (state.vers.length !== VTYPES.length) p.set("vers", state.vers.join(","));
    if (state.genres.length) p.set("genre", state.genres.join(","));
    if (state.countries.length) p.set("country", state.countries.join(","));
    if (state.artists.length) p.set("artist", state.artists.join(","));
    if (!state.eqOn) p.set("eq", "off");
    if (state.q) p.set("q", state.q);
    if (state.sel) p.set("sel", state.sel);
    const s = p.toString();
    return s ? "?" + s : "";
  }
  function writeHash() {
    const h = `#/${state.page}${query()}`;
    if (location.hash !== h) history.replaceState(null, "", h);
    const onSrc = state.page === "sources", ab = $("about-btn");   // one button: to the About page, and back to the charts from it
    ab.href = `#/${onSrc ? "charts" : "sources"}${query()}`;
    ab.classList.toggle("on", onSrc);
    $("about-label").textContent = onSrc ? "Back to the charts" : "Data Sources & About";
    $("about-sub").textContent = onSrc ? "The Top 40 and everything else" : "Where every number comes from";
    $("home").href = `#/charts${query()}`;
  }
  function save() {
    const keep = {};
    for (const k of ["cmp", "win", "view", "rel", "yFrom", "yTo", "plat", "ytch", "split", "vers", "genres", "countries", "artists", "eqOn", "visShow", "vizPreset", "vizCycle", "vizCycleSec", "vol", "shuffle", "limit"]) keep[k] = state[k];
    localStorage.setItem("hc", JSON.stringify(keep));
  }
  function set(patch) { Object.assign(state, patch, { sel: patch.sel !== undefined ? patch.sel : null }); save(); render(); }

  // ------------------------------------------------------------ data shaping
  const w = () => (state.win === "trend" ? "day" : state.win);
  const year = s => (s.rel ? +s.rel.slice(0, 4) : null);
  const ytv = a => (a[1] || 0) + (a[2] || 0) + (state.ytch !== "official" ? (a[3] || 0) : 0) + (state.ytch === "all" ? (a[4] || 0) : 0);
  const plat = (sp, yt) => (state.plat === "sp" ? sp : state.plat === "yt" ? yt : sp + yt);
  const estWin = () => !["all", "day", "trend"].includes(state.win);
  const decadeStart = () => Math.floor(curYear / 10) * 10;

  function relRange() {   // [fromYear, toYear] shown on the slider
    if (state.rel === "range") return [state.yFrom || minYear, state.yTo || curYear];
    if (state.rel === "decade") return [decadeStart(), curYear];
    if (state.rel === "all") return [minYear, curYear];
    const days = { week: 7, month: 30, year: 365 }[state.rel];
    const from = new Date(Date.parse(D.today) - days * 864e5).getFullYear();
    return [from, curYear];
  }
  function inRel(s) {
    if (!state.eqOn || state.rel === "all") return true;
    if (!s.rel) return false;
    if (state.rel === "range") { const y = year(s); return y >= (state.yFrom || minYear) && y <= (state.yTo || curYear); }
    if (state.rel === "decade") return year(s) >= decadeStart();
    const days = { week: 7, month: 30, year: 365 }[state.rel];
    return (Date.parse(D.today) - Date.parse(s.rel)) / 864e5 <= days;
  }
  function inPicks(s) {
    if (!state.eqOn) return true;
    const a = D.artists[s.a];
    if (state.genres.length && !state.genres.includes(a.genre)) return false;
    if (state.countries.length && !state.countries.includes(a.country || "??")) return false;
    if (state.artists.length && !state.artists.includes(s.a)) return false;
    return true;
  }
  function matchesQuery(s) {
    if (!state.q) return true;
    const q = state.q.toLowerCase(), a = D.artists[s.a];
    return s.t.toLowerCase().includes(q) || a.name.toLowerCase().includes(q) || (a.genre || "").toLowerCase().includes(q) ||
      country(a.country).toLowerCase().includes(q);
  }
  const versOn = () => (state.eqOn ? state.vers : VTYPES);

  function trendScore(s, day) {
    const sg = s.sig.spotify;
    let growth = 0;
    if (sg && sg.change != null) {
      const spDay = s.v.reduce((a, v) => a + v.m.day[0], 0);
      if (spDay > 0) growth = Math.max(-0.5, Math.min(1, sg.change / spDay));
    }
    const age = s.rel ? (Date.parse(D.today) - Date.parse(s.rel)) / 864e5 : 9999;
    const fresh = age < 60 ? 1.6 : age < 180 ? 1.25 : 1;
    const shz = s.sig.shazam ? 1 + (201 - s.sig.shazam.rank) / 400 : 1;
    return day * (1 + growth * 2) * fresh * shz;
  }

  /* One row per song (or per version when split), with platform sums for the window. */
  function songRows(opt = {}) {
    const out = [], win = opt.win || w(), vers = opt.vers || versOn(), split = opt.split ?? state.split;
    for (const s of D.songs) {
      if (!inRel(s) || !inPicks(s) || (opt.query !== false && !matchesQuery(s))) continue;
      const vs = s.v.filter(v => vers.includes(v.type));
      if (!vs.length) continue;
      for (const g of split ? vs.map(v => [v]) : [vs]) {
        let sp = 0, yt = 0, est = false;
        const types = {};
        for (const v of g) {
          sp += v.m[win][0]; yt += ytv(v.m[win]);
          if (win in v.est) est = est || v.est[win];
          types[v.type] = (types[v.type] || 0) + plat(v.m[win][0], ytv(v.m[win]));
        }
        const v0 = g[0], total = plat(sp, yt);
        if (total <= 0) continue;
        out.push({ id: s.id + (split ? ":" + v0.type : ""), kind: "song", sid: s.id, vtype: split ? v0.type : null,
          label: split && v0.type !== "Original" ? `${s.t} (${v0.names[0] || v0.type})` : s.t,
          sub: D.artists[s.a].name, cc: D.artists[s.a].country, sp, yt, est, types, songs: [s], vers: g,
          score: state.win === "trend" ? trendScore(s, total) : total });
      }
    }
    return out;
  }

  function groupRows(keyFn, labelFn, subFn, ccFn) {
    const map = new Map();
    for (const r of songRows()) {
      const s = r.songs[0], k = keyFn(s);
      if (!map.has(k)) map.set(k, { id: "g:" + k, kind: state.view, key: k, label: labelFn(k), cc: ccFn(k), sp: 0, yt: 0, est: false, types: {}, songs: [], vers: [], score: 0 });
      const g = map.get(k);
      g.sp += r.sp; g.yt += r.yt; g.est = g.est || r.est; g.score += r.score;
      for (const t in r.types) g.types[t] = (g.types[t] || 0) + r.types[t];
      g.songs.push(s); g.vers.push(...r.vers);
    }
    const out = [...map.values()];
    for (const g of out) { g.songs = [...new Set(g.songs)]; g.sub = subFn(g); }
    return out;
  }

  function rows() {
    let rs;
    const nA = g => plural(new Set(g.songs.map(s => s.a)).size, "artist"), nS = g => plural(g.songs.length, "song");
    if (state.view === "songs") rs = songRows();
    else if (state.view === "artists") rs = groupRows(s => s.a, k => D.artists[k].name,
      g => { const a = D.artists[g.key]; return `${a.genre} · ${country(a.country)} · ${nS(g)}`; }, k => D.artists[k].country);
    else if (state.view === "genres") rs = groupRows(s => D.artists[s.a].genre, k => k, g => `${nA(g)} · ${nS(g)}`, () => null);
    else rs = groupRows(s => D.artists[s.a].country || "??", k => country(k === "??" ? null : k), g => `${nA(g)} · ${nS(g)}`, k => (k === "??" ? null : k));
    rs.sort((a, b) => b.score - a.score);
    return rs;
  }

  // ------------------------------------------------------------ shell rendering
  let RS = [];
  const FGROUPS = ["g-view", "g-win", "g-rel", "g-plat", "g-ytch", "g-vers", "g-only"];
  function render() {
    document.body.dataset.motion = state.motion;
    $("t-shuffle").setAttribute("aria-pressed", String(state.shuffle));
    $("t-vis").setAttribute("aria-pressed", String(state.visShow));
    $("vis-win").hidden = !state.visShow;
    writeHash();
    const P = PAGES[state.page];
    $("page-sub").textContent = `${P.title}: ${P.sub}`;
    document.title = state.page === "charts" ? "Hit Counter" : `${P.title} · Hit Counter`;
    for (const name in PAGES) $("page-" + name).hidden = name !== state.page || !D;
    if (!D) return;

    $("fpane").hidden = $("g-presets").hidden = P.off === "all";
    for (const id of FGROUPS) {
      const off = Array.isArray(P.off) && P.off.includes(id);
      $(id).dataset.off = String(off);
      $(id).title = off ? "Not used on this page" : "";
    }
    $("ind-sp").classList.toggle("on", state.plat !== "yt");
    $("ind-yt").classList.toggle("on", state.plat !== "sp");

    RS = rows();
    renderFilters();
    updateCounter(true);
    if (state.page === "charts") { renderKpis(RS, RS.find(r => r.id === state.sel)); renderList(RS); renderDetail(RS); }
    if ((!state.sel || state.page !== "charts") && document.body.classList.contains("sheet")) openSheet(false);
    lcdIdle();
  }

  // ------------------------------------------------------------ filters: one pane, two lines
  /* A row of buttons where exactly one is on (a radio group); arrow keys move between them. */
  function segGroup(box, items, cur, onPick) {
    box.replaceChildren();
    for (const [k, name, title] of items) {
      const b = make("button", "sbtn", name);
      b.setAttribute("role", "radio"); b.setAttribute("aria-checked", String(k === cur)); b.tabIndex = k === cur ? 0 : -1;
      b.dataset.k = k;
      if (title) b.title = title;
      b.onclick = () => { if (k !== cur) onPick(k); };
      box.appendChild(b);
    }
  }
  function renderFilters() {
    segGroup($("seg-view"), VIEWS, state.view, k => set({ view: k }));
    segGroup($("seg-win"), WINDOWS.map(([k, n]) => [k, n, k === "trend" ? "Today's plays, boosted for songs that are rising, new or Shazamed a lot" : `Plays ${WIN_NOUN[k]}`]),
      state.win, k => set({ win: k }));
    const nm = (list, k) => (list.find(x => x[0] === k) || [, k])[1];
    $("ftoggle-sum").textContent = [nm(VIEWS, state.view), nm(WINDOWS, state.win), state.plat === "both" ? "" : nm([["sp", "Spotify"], ["yt", "YouTube"]], state.plat),
      { week: "this week", month: "this month", year: "this year", decade: "this decade", all: "any year" }[state.rel] || (state.rel === "range" ? `${relRange().join("–")}` : "")]
      .filter(Boolean).join(" · ");
    // Released: one row of keys. The last one opens the year slider and, once a range is set, shows it.
    const [f, t] = relRange(), yrs = f === t ? String(f) : `${f}–${t}`;
    segGroup($("seg-rel"), [["week", "Week", "Released in the past 7 days"], ["month", "Month", "Released in the past 30 days"],
      ["year", "Year", "Released in the past 12 months"], ["decade", "Decade", `Released since ${decadeStart()}`], ["all", "Any", "Any release year"],
      ["range", state.rel === "range" ? `${yrs} ▾` : "Years ▾", "Pick release years with a slider"]],
      state.rel, k => set({ rel: k, eqOn: true }));
    const rk = $("seg-rel").querySelector('[data-k="range"]');
    rk.setAttribute("aria-haspopup", "true"); rk.setAttribute("aria-expanded", String(!$("rel-pop").hidden));
    rk.onclick = e => { e.stopPropagation(); toggleRelPop(); };
    $("rel-min").textContent = String(minYear); $("rel-max").textContent = String(curYear);
    for (const [id, v] of [["y-from", f], ["y-to", t]]) { const el = $(id); el.min = minYear; el.max = curYear; el.value = v; }
    const span = curYear - minYear || 1;
    $("dual-fill").style.left = ((f - minYear) / span) * 100 + "%";
    $("dual-fill").style.width = ((t - f) / span) * 100 + "%";
    for (const [id, v] of [["y-from-n", f], ["y-to-n", t]]) {   // the typed boxes follow the slider, except the one being typed in
      const el = $(id); el.min = minYear; el.max = curYear;
      if (document.activeElement !== el) { el.value = v; el.classList.remove("bad"); }
    }

    segGroup($("seg-plat"), [["both", "Both"], ["sp", "Spotify"], ["yt", "YouTube"]], state.plat, k => set({ plat: k }));
    segGroup($("seg-ytch"), [["official", "Official", "Only videos on the artist's own channel"], ["music", "+ Music", "Plus YouTube Music audio uploads"],
      ["all", "All", "All channels: plus remixes, lyric videos and edits on other channels"]], state.ytch, k => set({ ytch: k }));
    $("g-ytch").classList.toggle("dim", state.plat === "sp");

    // Versions: one switch per type; the thin bar under each shows its share of plays in view (log scale)
    const sums = {}; let tot = 0;
    for (const r of songRows({ vers: VTYPES, split: false })) for (const k in r.types) { sums[k] = (sums[k] || 0) + r.types[k]; tot += r.types[k]; }
    const present = new Set(D.songs.flatMap(x => x.v.map(v => v.type)));
    const vb = $("seg-vers"); vb.replaceChildren();
    for (const k of VTYPES.filter(x => present.has(x))) {
      const on = versOn().includes(k), share = tot ? (sums[k] || 0) / tot : 0;
      const b = make("button", "sbtn vt", VSHORT[k]); b.setAttribute("aria-pressed", String(on));
      b.title = `${k}: ${pctText(share)} of plays in view. Click to ${on ? "hide" : "show"}.`;
      b.style.setProperty("--lvl", share > 0 ? Math.max(0.06, Math.min(1, (Math.log10(share * 100) + 2) / 4)).toFixed(3) : "0");
      b.onclick = () => {
        let vs = state.vers.includes(k) ? state.vers.filter(x => x !== k) : state.vers.concat(k);
        if (!vs.length) vs = [k];
        set({ vers: VTYPES.filter(x => vs.includes(x)), eqOn: true });
      };
      vb.appendChild(b);
    }
    $("split").setAttribute("aria-pressed", String(state.split));

    // Only: genre / country / artist pickers and their chips
    const gs = [...new Set(Object.values(D.artists).map(a => a.genre))].sort();
    fillSelect($("f-genre"), "Any genre", gs.filter(g => !state.genres.includes(g)).map(g => [g, g]));
    const cs = [...new Set(Object.values(D.artists).map(a => a.country || "??"))]
      .map(c => [c, c === "??" ? "Unknown" : country(c)]).sort((a, b) => a[1].localeCompare(b[1]));
    fillSelect($("f-country"), "Any country", cs.filter(c => !state.countries.includes(c[0])));
    const chips = $("active-filters"); chips.replaceChildren();
    const chip = (label, cc, remove, title) => {
      const c = make("span", "fchip"); if (title) c.title = title;
      const fl = flag(cc); if (fl) c.appendChild(fl);
      c.append(label); const x = make("button", null, "✕"); x.setAttribute("aria-label", `Remove ${label}`); x.onclick = remove; c.appendChild(x); chips.appendChild(c);
    };
    if (!state.eqOn) chip("Filters off", null, () => set({ eqOn: true }), "This link turned every filter off");
    state.genres.forEach(g => chip(g, null, () => set({ genres: state.genres.filter(x => x !== g) })));
    state.countries.forEach(c => chip(c === "??" ? "Unknown country" : country(c), c, () => set({ countries: state.countries.filter(x => x !== c) })));
    state.artists.forEach(a => D.artists[a] && chip(D.artists[a].name, D.artists[a].country, () => set({ artists: state.artists.filter(x => x !== a) })));
    $("addf-btn").textContent = "+ Add filter";
    $("addf-btn").title = "Only show certain genres, countries or artists";

    const dirty = ["win", "view", "rel", "plat", "ytch", "split", "eqOn"].some(k => state[k] !== DEFAULTS[k]) ||
      state.vers.length !== VTYPES.length || state.genres.length || state.countries.length || state.artists.length;
    $("fs-reset").hidden = !dirty;
  }
  function toggleRelPop(open) {   // the year slider, in a small pop-up under the Years key
    const rp = $("rel-pop"), k = $("seg-rel").querySelector('[data-k="range"]');
    open = open == null ? rp.hidden : open;
    if (open && k) rp.style.left = k.offsetLeft + "px";   // the key's offsetParent is the Released group, as is the pop-up's
    rp.hidden = !open; if (k) k.setAttribute("aria-expanded", String(open));
    if (open) { $("y-from-n").focus(); $("y-from-n").select(); }
  }
  function fillSelect(sel, placeholder, opts) {
    sel.replaceChildren(); const o0 = make("option", null, placeholder); o0.value = ""; sel.appendChild(o0);
    for (const [v, t] of opts) { const o = make("option", null, t); o.value = v; sel.appendChild(o); }
    sel.value = "";
  }
  const pctText = s => (s <= 0 ? "0%" : s < 0.001 ? "<0.1%" : s < 0.1 ? (s * 100).toFixed(1) + "%" : Math.round(s * 100) + "%");

  function bindFilters() {
    // arrow keys inside the one-of-many groups (the group is rebuilt on each pick, so refocus the new button)
    for (const id of ["seg-view", "seg-win", "seg-rel", "seg-plat", "seg-ytch"]) {
      $(id).addEventListener("keydown", e => {
        const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return;
        e.preventDefault();
        const bs = [...$(id).children], i = bs.findIndex(b => b.getAttribute("aria-checked") === "true");
        const k = bs[(i + d + bs.length) % bs.length].dataset.k;
        bs[(i + d + bs.length) % bs.length].click();
        const nb = [...$(id).children].find(b => b.dataset.k === k); if (nb) nb.focus();
      });
    }
    let yt = 0;
    const onYear = which => () => {
      let f = +$("y-from").value, t = +$("y-to").value;
      if (f > t) { if (which === "from") t = f; else f = t; }
      clearTimeout(yt); yt = setTimeout(() => set({ rel: "range", yFrom: f, yTo: t, eqOn: true }), 40);
    };
    $("y-from").addEventListener("input", onYear("from")); $("y-to").addEventListener("input", onYear("to"));
    // typing a year: applied on Enter or on leaving the box; out-of-range years are pulled into range, and a
    // "from" after the "to" moves the other end with it
    const applyTyped = which => {
      const el = $(which === "from" ? "y-from-n" : "y-to-n"), raw = el.value.trim();
      if (!/^\d{4}$/.test(raw)) { el.classList.toggle("bad", raw !== ""); return; }
      const y = Math.min(curYear, Math.max(minYear, +raw));
      let [f, t] = relRange();
      if (which === "from") { f = y; if (t < f) t = f; } else { t = y; if (f > t) f = t; }
      el.classList.remove("bad");
      set({ rel: "range", yFrom: f, yTo: t, eqOn: true });
    };
    for (const which of ["from", "to"]) {
      const el = $(which === "from" ? "y-from-n" : "y-to-n");
      el.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); applyTyped(which); el.select(); } });
      el.addEventListener("change", () => applyTyped(which));
      el.addEventListener("input", () => el.classList.remove("bad"));
    }
    const rp = $("rel-pop");
    document.addEventListener("click", e => { if (!rp.hidden && !rp.contains(e.target)) toggleRelPop(false); });
    rp.addEventListener("keydown", e => { if (e.key === "Escape") { toggleRelPop(false); const k = $("seg-rel").querySelector('[data-k="range"]'); if (k) k.focus(); } });
    $("f-genre").onchange = e => e.target.value && set({ genres: state.genres.concat(e.target.value), eqOn: true });
    $("f-country").onchange = e => e.target.value && set({ countries: state.countries.concat(e.target.value), eqOn: true });
    $("f-artist").addEventListener("change", e => {
      const v = e.target.value.trim().toLowerCase(); e.target.value = "";
      const id = Object.keys(D.artists).find(k => D.artists[k].name.toLowerCase() === v);
      if (id && !state.artists.includes(id)) set({ artists: state.artists.concat(id), eqOn: true });
    });
    $("split").onclick = () => set({ split: !state.split });
    $("more").onchange = e => { state.limit = +e.target.value; save(); render(); };
    $("cmp").onchange = e => { state.cmp = e.target.value; save(); render(); };
    $("fs-reset").onclick = () => set(JSON.parse(JSON.stringify(DEFAULTS)));
    const am = $("addf-menu"), ab = $("addf-btn");
    const closeAdd = () => { am.hidden = true; ab.setAttribute("aria-expanded", "false"); };
    ab.onclick = e => { e.stopPropagation(); am.hidden = !am.hidden; ab.setAttribute("aria-expanded", String(!am.hidden)); if (!am.hidden) $("f-genre").focus(); };
    document.addEventListener("click", e => { if (!am.contains(e.target) && e.target !== ab) closeAdd(); });
    am.addEventListener("keydown", e => { if (e.key === "Escape") { closeAdd(); ab.focus(); } });
    const menu = $("preset-menu"), pb = $("preset-btn");
    for (const [name, patch] of PRESETS) {
      const b = make("button", null, name); b.setAttribute("role", "menuitem");
      b.onclick = () => { closeMenu(); set(Object.assign(JSON.parse(JSON.stringify(DEFAULTS)), patch)); };
      menu.appendChild(b);
    }
    const closeMenu = () => { menu.hidden = true; pb.setAttribute("aria-expanded", "false"); };
    pb.onclick = e => { e.stopPropagation(); menu.hidden = !menu.hidden; pb.setAttribute("aria-expanded", String(!menu.hidden)); if (!menu.hidden) menu.querySelector("button").focus(); };
    document.addEventListener("click", e => { if (!menu.contains(e.target)) closeMenu(); });
    menu.addEventListener("keydown", e => {
      const items = [...menu.querySelectorAll("button")], i = items.indexOf(document.activeElement);
      if (e.key === "Escape") { closeMenu(); pb.focus(); }
      if (e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length].focus(); }
      if (e.key === "ArrowUp") { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
    });
  }

  // ------------------------------------------------------------ KPIs and the ranking list
  function kpi(label, value, sub, opts = {}) {
    const d = make("div", "kpi"), v = make("div", "kpi-value");
    if (value instanceof Node) v.appendChild(value); else v.appendChild(seg7((opts.est ? "≈" : "") + value));
    d.append(make("div", "kpi-label", label), v, make("div", "kpi-sub", sub)); return d;
  }
  function renderKpis(all, selRow) {
    const rs = selRow ? [selRow] : all;
    const sp = rs.reduce((a, r) => a + r.sp, 0), yt = rs.reduce((a, r) => a + r.yt, 0);
    const total = plat(sp, yt), orig = rs.reduce((a, r) => a + (r.types.Original || 0), 0);
    const nSongs = new Set(rs.flatMap(r => r.songs.map(s => s.id))).size;
    const split = make("span");
    if (sp + yt) {
      const p = Math.round((sp / (sp + yt)) * 100);
      split.append(make("span", "sp", `${p}%`), make("small", null, "/"), make("span", "yt", `${100 - p}%`));
      split.title = `Spotify ${p}% · YouTube ${100 - p}%`;
    } else split.textContent = "–";
    $("kpis-label").textContent = selRow ? `Totals · ${selRow.label}` : "Totals · everything in view";
    const where = selRow ? (selRow.kind === "song" ? "of this song's plays" : `of plays for ${selRow.label}`) : "of plays in this view";
    const fourth = selRow
      ? kpi("Rank in view", `${all.indexOf(selRow) + 1}`, `of ${plural(all.length, state.view.replace(/s$/, ""))}${selRow.kind === "song" ? "" : " · " + plural(nSongs, "song")}`)
      : kpi("Songs in view", nSongs.toLocaleString(), `of ${plural(D.songs.length, "song")} from ${plural(Object.keys(D.artists).length, "artist")}`);
    $("kpis").replaceChildren(
      kpi("Counted plays", fmt(total), WIN_NOUN[state.win], { est: rs.some(r => r.est) && estWin() }),
      kpi("Platform split", split, "Spotify / YouTube" + (selRow ? (selRow.kind === "song" ? " · this song" : " · " + selRow.label) : "")),
      kpi("Remixes & alt versions", total ? Math.round(((total - orig) / total) * 100) + "%" : "-", where),
      fourth,
    );
  }

  function legend(box, items) {
    box.replaceChildren();
    for (const [name, c, cls] of items) { const s = make("span", "lg"); const k = make("i", cls); k.style.background = c; s.append(k, make("span", null, name)); box.appendChild(s); }
  }

  function nameCell(r) {
    const name = make("span", "name");
    const sub = make("span", "sub");
    if (r.kind === "song") {
      const fl = flag(r.cc); if (fl) sub.appendChild(fl);
      sub.appendChild(make("span", "sub-txt", r.sub));
      name.append(sub, make("span", "sep", " - "));
      const t = make("span", "t", r.label); name.appendChild(t);
      return { name, t };
    }
    const t = make("span", "t");
    const fl = flag(r.cc); if (fl) t.appendChild(fl);
    t.append(r.label);
    const s2 = make("span", "badge", r.sub);
    name.append(t, s2);
    return { name, t };
  }

  /* The change column: plays in the compare period vs the period just before it, summed only over
     sources that have real data for the earlier period (see prev_windows in the crawler). */
  // Auto: the window's own comparison (all-time: last 7 days), falling back to yesterday while too few
  // of the rows in view have that period on record yet (week and month need weeks of snapshots first)
  // Plays: All-time, Today and Trending compare with yesterday (Trending ranks by the day's plays and
  // their day-over-day growth); Week, Month and Year with the 7 / 30 / 365 days before.
  const autoWant = () => ["all", "day", "trend"].includes(state.win) ? "day" : state.win;
  let autoP = null;
  const cmpPeriod = () => state.cmp !== "auto" ? state.cmp : autoP || autoWant();
  function pickAuto(rows) {
    autoP = null;
    if (state.cmp !== "auto" || autoWant() === "day") return;
    const want = autoWant(), sample = rows.slice(0, 40);
    autoP = want;
    const ok = sample.filter(r => change(r)).length;
    if (sample.length && ok < sample.length * 0.25) autoP = "day";
  }
  const CMP_NOUN = { day: "yesterday", week: "the 7 days before", month: "the 30 days before", year: "the 12 months before" };
  function slotsOn() {
    const yt = state.ytch === "official" ? [1, 2] : state.ytch === "music" ? [1, 2, 3] : [1, 2, 3, 4];
    return state.plat === "sp" ? [0] : state.plat === "yt" ? yt : [0, ...yt];
  }
  function change(r) {
    const P = cmpPeriod(), slots = slotsOn();
    let cur = 0, prev = 0, all = 0;
    for (const v of r.vers) for (const i of slots) {
      all += v.m[P][i] || 0;
      const pv = v.p && v.p[P] ? v.p[P][i] : null;
      // pc: this period measured the same way as p (same source, same method); older data has no pc
      if (pv != null) { cur += v.pc && v.pc[P] ? v.pc[P][i] || 0 : v.m[P][i] || 0; prev += pv; }
    }
    if (!all || cur < all * 0.5 || (!cur && !prev)) return null;   // less than half of the plays have an earlier period to compare with
    return { cur, prev, pct: prev > 0 ? cur / prev - 1 : null };
  }
  const pctStr = p => Math.abs(p) >= 999 ? (p > 0 ? "+999%" : "−99%") : `${p >= 0 ? "+" : "−"}${Math.abs(p) < 10 ? Math.abs(p).toFixed(1) : Math.round(Math.abs(p))}%`;
  function changeCell(r) {
    const c = change(r), el = make("span", "chg");
    if (!c) { el.textContent = "–"; el.title = "No earlier data to compare with yet. This fills in as daily snapshots build up."; return el; }
    if (c.pct == null) { el.textContent = "new"; el.classList.add("new"); }
    else {
      const p = c.pct * 100;
      el.textContent = pctStr(p); el.classList.add(p >= 0.05 ? "up" : p <= -0.05 ? "down" : "flat");
    }
    const P = cmpPeriod();
    el.title = `${P === "day" ? "Latest day" : "Last " + { week: "7 days", month: "30 days", year: "12 months" }[P]}: ${fmt(c.cur)} · ${CMP_NOUN[P]}: ${fmt(c.prev)}`;
    return el;
  }
  /* Every counted upload of a row's versions, with its plays in the current window and its share of them:
     shows which version is carrying the song right now (a new live video, a remix, a sped-up edit). */
  const WIX = { day: 0, trend: 0, week: 1, month: 2, year: 3 };
  function uploadsOf(r) {
    const wi = WIX[state.win], out = [];
    const winOf = (wv, total) => state.win === "all" ? total : (wv ? wv[wi] : null);
    for (const v of r.vers) {
      if (state.plat !== "yt") for (const [id, title, n, wv] of v.sp) out.push({ where: "Spotify", cls: "sp", type: v.type, title, channel: "Spotify", total: n || 0, win: winOf(wv, n || 0), href: `https://open.spotify.com/track/${id}` });
      if (state.plat === "sp") continue;
      for (const [id, title, n, wv] of v.yt) out.push({ where: "YouTube", cls: "yt", type: v.type, title, channel: "Official channel", total: n || 0, win: winOf(wv, n || 0), href: `https://www.youtube.com/watch?v=${id}` });
      for (const [id, title, channel, kind, n, wv] of v.yx || []) {
        if ((kind === "topic" && state.ytch === "official") || (kind === "other" && state.ytch !== "all")) continue;
        out.push({ where: kind === "topic" ? "YT Music" : "YouTube", cls: kind === "topic" ? "ytm" : "yt", type: v.type, title, channel, total: n || 0, win: winOf(wv, n || 0), href: `https://www.youtube.com/watch?v=${id}` });
      }
    }
    const tot = out.reduce((a, u) => a + (u.win || 0), 0);
    for (const u of out) u.share = tot && u.win != null ? u.win / tot : null;
    out.sort((a, b) => (b.win ?? -1) - (a.win ?? -1) || b.total - a.total);
    return { list: out, tot, hasWin: out.some(u => u.win != null) };
  }
  let listToken = 0;
  const shortYear = y => "’" + String(y).slice(2);
  function yearText(r) {
    const ys = r.songs.map(year).filter(Boolean);
    if (!ys.length) return "–";
    const lo = Math.min(...ys), hi = Math.max(...ys);
    return r.kind === "song" || lo === hi ? String(lo) : `${shortYear(lo)}–${shortYear(hi)}`;
  }
  function renderList(rs) {
    const viewName = VIEWS.find(v => v[0] === state.view)[1].toLowerCase();
    const lim = state.limit || rs.length;
    $("list-title").textContent = state.win === "trend" ? `Trending ${viewName}` :
      lim >= rs.length && rs.length > 40 ? `All ${rs.length.toLocaleString()} ${viewName} · ${WIN_NOUN[state.win]}` : `Top ${Math.min(lim, rs.length)} ${viewName} · ${WIN_NOUN[state.win]}`;
    const cSp = color("--c-sp"), cYt = color("--c-yt");
    pickAuto(rs);
    const cm = $("cmp"), P = cmpPeriod();
    const PN = { day: "yesterday", week: "prev. 7 days", month: "prev. 30 days", year: "prev. 12 months" };
    cm.replaceChildren(...CMPS.map(([k, n]) => { const o = make("option", null, k === "auto" ? (P === autoWant() ? `Auto (${PN[P]})` : `Auto (${PN[P]}: no ${PN[autoWant()].replace("prev. ", "")} history yet)`) : n); o.value = k; return o; }));
    cm.value = state.cmp;
    legend($("list-legend"), state.plat === "sp" ? [["Spotify", cSp]] : state.plat === "yt" ? [["YouTube", cYt]] : [["Spotify", cSp], ["YouTube", cYt]]);
    const list = $("list"); list.replaceChildren(); list.setAttribute("role", "list");
    const shown = rs.slice(0, lim);
    const token = ++listToken;
    const max = Math.max(1, ...shown.map(r => plat(r.sp, r.yt)));
    if (!shown.length) list.appendChild(make("p", "empty", state.q ? `Nothing matches “${state.q}” with these filters. Try Released: Any year, or press Reset on the equalizer.` :
      "Nothing matches these filters. Try Released: Any year, or press Reset on the equalizer."));
    const addRow = (r, i) => {
      const row = make("div", "row" + (state.sel === r.id ? " sel" : "") + (player.rowId === r.id ? " playing" : "") +
        (player.rowId === r.id && performance.now() - lastPlay.t < 600 ? " hit" : ""));
      row.setAttribute("role", "listitem"); row.dataset.id = r.id;
      const main = make("button", "row-main"); main.setAttribute("aria-pressed", String(state.sel === r.id));
      const { name, t } = nameCell(r);
      if (r.kind === "song") {
        const s = r.songs[0], extra = r.vers.filter(v => v.type !== "Original").length;
        if (!state.split && extra) { const b = make("span", "badge", `+${extra} ver.`); b.title = `${extra} more version${extra > 1 ? "s" : ""}: ` + r.vers.filter(v => v.type !== "Original").map(v => v.type).join(", "); t.after(b); }
        if (state.win === "trend" && s.sig.spotify && s.sig.spotify.change) {
          const up = s.sig.spotify.change > 0, a = make("span", "move " + (up ? "up" : "down"), up ? "▲" : "▼");
          a.title = `Spotify daily streams ${up ? "up" : "down"} ${fmt(Math.abs(s.sig.spotify.change))} on the day`; name.appendChild(a);
        }
      }
      const bar = make("span", "bar");
      for (const [k, v] of state.plat === "sp" ? [["sp", r.sp]] : state.plat === "yt" ? [["yt", r.yt]] : [["sp", r.sp], ["yt", r.yt]]) {
        if (v <= 0) continue; const seg = make("i", "seg-" + k); seg.style.width = (v / max) * 100 + "%"; bar.appendChild(seg);
      }
      if (r.kind === "song" && state.win !== "all") {   // a version other than the original carrying this period
        const L = uploadsOf(r), top = L.hasWin && L.list[0];
        if (top && top.type !== "Original" && top.share > 0.4) { const tg = make("span", "lead-tag", top.type); tg.title = `${top.title} (${top.where}) has ${pctText(top.share)} of this song's plays ${WIN_NOUN[state.win]}`; name.appendChild(tg); }
      }
      const yr = make("span", "yr", yearText(r));
      if (r.kind === "song" && r.songs[0].rel) yr.title = `Released ${r.songs[0].rel} (earliest version)`;
      main.append(make("span", "rank", `${i + 1}.`), name, yr, changeCell(r), bar, make("span", "val", (r.est && estWin() ? "≈" : "") + fmt(plat(r.sp, r.yt))));
      main.onclick = () => {   // one click picks the song (Track Info, and the LCD); a second click straight after plays it
        const now = performance.now(), dbl = lastClick.id === r.id && now - lastClick.t < 550;
        lastClick = { id: r.id, t: dbl ? 0 : now };
        lcdPicked = true; hoverRow = null; clearTimeout(sheetT);
        if (dbl) { state.sel = r.id; playRow(r); render(); return; }
        state.sel = state.sel === r.id ? null : r.id; cueId = state.sel;
        render();
        if (state.sel && isPhone()) sheetT = setTimeout(() => { if (state.sel === r.id) openSheet(true); }, 560);   // after the double-tap window
      };
      main.ondblclick = () => { clearTimeout(sheetT); if (player.rowId === r.id && performance.now() - lastPlay.t < 900) return; state.sel = r.id; playRow(r); render(); };
      const ps = songOfRow(r), onYt = ps && videosFor(ps.s).length > 0;
      const pb = make("button", "row-play " + (onYt ? "yt" : "sp"));
      pb.title = onYt ? "Play on YouTube (the most-viewed upload)" : "No YouTube upload tracked: play on Spotify";
      pb.setAttribute("aria-label", `Play ${r.label} on ${onYt ? "YouTube" : "Spotify"}`);
      pb.onclick = () => playRow(r);
      row.append(main, pb);
      let tipRows = null;
      row.addEventListener("pointerenter", e => { if (e.pointerType !== "mouse") return; setHover(r); tipRows = null; });
      row.addEventListener("pointermove", e => {
        if (e.pointerType !== "mouse") return;   // a finger gets the Track Info instead of a tooltip
        if (!tipRows) {
          const tot = r.sp + r.yt, both = state.plat === "both", t = [];
          if (state.plat !== "yt") t.push({ color: cSp, label: `Spotify streams${both && tot ? " · " + pctText(r.sp / tot) + " of plays" : ""}`, value: fmt(r.sp) });
          if (state.plat !== "sp") t.push({ color: cYt, label: `YouTube views${both && tot ? " · " + pctText(r.yt / tot) + " of plays" : ""}`, value: fmt(r.yt) });
          if (both) t.push({ label: "Total plays", value: fmt(tot) });
          const c = change(r), P = cmpPeriod();
          if (c) t.push({ label: `vs ${CMP_NOUN[P]} (${fmt(c.prev)})`, value: c.pct == null ? "new" : `${c.cur >= c.prev ? "+" : "−"}${fmt(Math.abs(c.cur - c.prev))} · ${pctStr(c.pct * 100)}` });
          else t.push({ label: `vs ${CMP_NOUN[P]}`, value: "no earlier data yet" });
          if (r.kind === "song") {
            const L = uploadsOf(r), top = L.list[0];
            if (top && top.share != null) t.push({ color: top.cls === "sp" ? cSp : cYt, label: `top upload: ${top.type} on ${top.where}`, value: pctText(top.share) });
            if (r.songs[0].rel) t.push({ label: "released", value: r.songs[0].rel });
          } else t.push({ label: r.sub, value: "" });
          tipRows = t;
        }
        showTip(e, tipRows, `${r.label}${r.kind === "song" ? " · " + r.sub : ""} · ${WIN_NOUN[state.win]}`);
      });
      row.addEventListener("pointerleave", hideTip);
      list.appendChild(row);
    };
    // Long lists are built in chunks so the page stays responsive; a newer render cancels the rest.
    let i = Math.min(shown.length, 150);
    for (let k = 0; k < i; k++) addRow(shown[k], k);
    const pump = () => {
      if (token !== listToken) return;
      const end = Math.min(shown.length, i + 400);
      for (; i < end; i++) addRow(shown[i], i);
      if (i < shown.length) setTimeout(pump, 0);
    };
    if (i < shown.length) setTimeout(pump, 0);
    list.onpointerleave = () => setHover(null);
    const more = $("more");
    $("more-wrap").hidden = rs.length <= 40;
    const opts = [[40, "Top 40"], [100, "Top 100"], [500, "Top 500"]].filter(([n]) => n < rs.length).concat([[0, `All ${rs.length.toLocaleString()}`]]);
    more.replaceChildren(...opts.map(([n, t]) => { const o = make("option", null, t); o.value = String(n); return o; }));
    more.value = String(opts.some(([n]) => n === state.limit) ? state.limit : 0);
    $("list-time").textContent = `${rs.length.toLocaleString()} ${viewName}`;
  }

  // ------------------------------------------------------------ track info
  function monthly(songs, vers) {
    const yt = {}, sp = {};
    const allowed = new Set(vers.map(v => v.type));
    for (const s of songs) {
      if (!s.h || !allowed.has("Original")) continue;
      for (const [m, n] of Object.entries(s.h.ytm || {})) yt[m] = (yt[m] || 0) + n;
      for (const [d, n] of Object.entries(s.h.spd || {})) { const m = d.slice(0, 7); sp[m] = (sp[m] || 0) + n; }
      for (const [m, n] of Object.entries(s.h.spm || {})) sp[m] = (sp[m] || 0) + n;
    }
    const cur = D.today.slice(0, 7);
    const pts = o => Object.entries(o).filter(([m]) => m < cur).sort();
    return { yt: pts(yt), sp: pts(sp) };
  }
  function completeFrom() {
    const first = D.snapshot_days[0]; if (!first) return null;
    const [y, m, d] = first.split("-").map(Number);
    if (d === 1) return first.slice(0, 7);
    return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  }
  const monthName = m => { const [y, mm] = m.split("-"); return MONTHS[+mm - 1] + " " + y; };
  function spCoverage(songs) {
    let hist = 0, total = 0;
    for (const s of songs) {
      for (const v of s.v) total += v.m.all[0];
      if (!s.h) continue;
      for (const n of Object.values(s.h.spd || {})) hist += n;
      for (const n of Object.values(s.h.spm || {})) hist += n;
    }
    return total ? Math.min(1, hist / total) : null;
  }
  function stat(label, value) { const d = make("div", "stat"); d.append(make("b", null, value), make("span", null, label)); return d; }
  const sectionTitle = text => make("h3", null, text);
  function vbars(entries, tot) {
    const max = Math.max(1, ...entries.map(x => x[1])), wrap = make("div", "vbars");
    for (const [t, v] of entries) {
      const row = make("div", "vbar"), b = make("span", "vtrack"), f = make("i"); f.style.width = (v / max) * 100 + "%"; b.appendChild(f);
      row.append(make("span", null, t), b, make("b", null, fmt(v) + (tot ? ` · ${pctText(v / tot)}` : ""))); wrap.appendChild(row);
    }
    return wrap;
  }
  function topItem(text, sub, value, onClick, cc) {
    const li = make("li"), b = make("button", "tl"), t = make("span");
    const fl = flag(cc); if (fl) t.appendChild(fl);
    t.append(text); if (sub) t.appendChild(make("small", null, sub));
    b.append(t, make("b", null, value)); b.onclick = onClick; li.appendChild(b); return li;
  }
  const linkish = (text, onClick, cc) => { const b = make("button", "linkish"); const fl = flag(cc); if (fl) b.appendChild(fl); b.append(text); b.onclick = onClick; return b; };

  let detailCounter = null;   // {el, all, day} for the live per-item counter
  function renderDetail(rs) {
    const box = $("detail"); box.replaceChildren();
    let r = rs.find(x => x.id === state.sel);
    const overall = !r;
    if (overall) {
      r = { label: "Everything in this view", sub: plural(rs.length, state.view.replace(/s$/, "")), sp: 0, yt: 0, types: {}, songs: [], vers: [], kind: "all" };
      for (const x of rs) { r.sp += x.sp; r.yt += x.yt; r.songs.push(...x.songs); r.vers.push(...x.vers); for (const t in x.types) r.types[t] = (r.types[t] || 0) + x.types[t]; }
      r.songs = [...new Set(r.songs)];
    }
    const btns = make("div", "detail-btns");
    const whoId = r.kind === "song" ? r.songs[0].a : r.kind === "artists" ? r.key : null, who = whoId && D.artists[whoId];
    let head, info;
    if (who) {   // the artist on the left (photo + name), the track and its details on the right
      head = make("div", "detail-top");
      const left = make("div", "dt-artist");
      if (who.img) {
        const pic = pixelScreen(who.img, 40, 40, "portrait", `${who.name} (photo: Deezer). Click for the sharp photo.`);
        pic.addEventListener("click", () => pic.classList.toggle("clear"));
        left.appendChild(pic);
      } else left.appendChild(make("div", "dt-noimg", who.name.slice(0, 1)));
      left.appendChild(linkish(who.name, () => set({ artists: [whoId], eqOn: true, rel: "all", view: "songs" }), who.country));
      info = make("div", "dt-info");
      info.appendChild(make("h2", null, r.kind === "song" ? r.label : who.name));
      if (r.kind === "song" && r.songs[0].alb) {
        const s = r.songs[0], al = make("p", "dt-album");
        al.append(s.alb.toLowerCase() === s.t.toLowerCase() ? "Single" : "from ", ...(s.alb.toLowerCase() === s.t.toLowerCase() ? [] : [make("i", null, s.alb)]),
          s.rel ? ` · ${s.rel.slice(0, 4)}` : "");
        info.appendChild(al);
      }
      head.append(left, info);
    } else {
      head = make("div", "detail-head");
      head.append(make("h2", null, r.label), btns);
    }
    if (r.songs.length) {
      const p = make("button", "btn", "▶ Play"); p.title = "Play the most-viewed YouTube video" + (r.kind === "song" ? "" : " of the top song");
      p.onclick = () => playRow(overall ? rs[0] : r); btns.appendChild(p);
    }
    if (!overall) { const x = make("button", "btn", "Back to all"); x.onclick = () => { state.sel = null; render(); }; btns.appendChild(x); }
    box.appendChild(head);

    const meta = make("p", "meta");
    if (r.kind === "song") {
      const s = r.songs[0], a = D.artists[s.a];
      meta.append(linkish(country(a.country), () => set({ countries: [a.country || "??"], eqOn: true }), a.country), " · ",
        linkish(a.genre, () => set({ genres: [a.genre], eqOn: true })),
        `${a.genres.length ? " (" + a.genres.slice(0, 3).join(", ") + ")" : ""} · released ${s.rel || "unknown"}`);
      if (a.yt === false) meta.append(" · YouTube not tracked for this artist");
    } else if (r.kind === "artists") {
      const a = D.artists[r.key];
      meta.append(linkish(country(a.country), () => set({ countries: [a.country || "??"], eqOn: true }), a.country), " · ",
        linkish(a.genre, () => set({ genres: [a.genre], eqOn: true })), ` · ${plural(r.songs.length, "song")} · `,
        linkish("Only this artist", () => set({ artists: [r.key], eqOn: true, view: "songs" })));
    } else meta.textContent = r.sub;
    if (info) { info.append(meta, btns); } else box.appendChild(meta);

    const all = r.vers.reduce((a, v) => a + plat(v.m.all[0], ytv(v.m.all)), 0);
    const day = r.vers.reduce((a, v) => a + plat(v.m.day[0], ytv(v.m.day)), 0);
    const ctr = make("div", "song-counter"); const odo = make("span", "odo odo-sm");
    ctr.append(make("span", null, "Hits so far (est.)"), odo); ctr.title = `At the last crawl: ${Math.round(all).toLocaleString()}. Ticks up at the latest daily rate since then.`; box.appendChild(ctr);
    detailCounter = { el: odo, all, day };

    const win = make("div", "stats");
    const sums = k => r.vers.reduce((a, v) => a + plat(v.m[k][0], ytv(v.m[k])), 0);
    const ests = k => r.vers.some(v => v.est[k]);
    win.append(stat("since release", fmt(sums("all"))), stat("past year", (ests("year") ? "≈" : "") + fmt(sums("year"))),
      stat("past month", (ests("month") ? "≈" : "") + fmt(sums("month"))), stat("past week", (ests("week") ? "≈" : "") + fmt(sums("week"))), stat("per day now", fmt(sums("day"))));
    box.appendChild(win);

    box.appendChild(sectionTitle(`By platform · ${WIN_NOUN[state.win]}`));
    const tot = r.sp + r.yt, split = make("div", "split");
    for (const [k, name, v] of [["sp", "Spotify", r.sp], ["yt", "YouTube", r.yt]]) {
      if (!tot) break;
      const seg = make("div", "split-seg seg-" + k); seg.style.flexGrow = String(Math.max(v, tot * 0.001));
      seg.appendChild(make("span", null, `${name} ${fmt(v)} · ${Math.round((v / tot) * 100)}%`)); split.appendChild(seg);
    }
    box.appendChild(split);
    const ch = [0, 0, 0];
    for (const v of r.vers) { const a = v.m[w()]; ch[0] += (a[1] || 0) + (a[2] || 0); ch[1] += a[3] || 0; ch[2] += a[4] || 0; }
    const chTot = ch[0] + ch[1] + ch[2];
    if (chTot && state.plat !== "sp") {
      const pc = x => Math.round((x / chTot) * 100) + "%";
      box.appendChild(make("p", "chsplit", `YouTube by channel: official ${fmt(ch[0])} (${pc(ch[0])}) · YouTube Music audio ${fmt(ch[1])} (${pc(ch[1])}) · other channels ${fmt(ch[2])} (${pc(ch[2])})` +
        (state.ytch === "all" ? "" : ". The YouTube uploads slider hides some of these")));
    }
    if (r.kind === "song") {
      const sig = r.songs[0].sig, others = make("div", "others");
      const chip = (name, text, on) => { const c = make("span", "sig" + (on ? "" : " off")); c.append(make("b", null, name), make("span", null, text)); return c; };
      others.append(
        chip("Spotify chart", sig.spotify ? `#${sig.spotify.rank} global · ${plural(sig.spotify.days, "day")} · peak #${sig.spotify.peak}` : "not in global top 200", sig.spotify),
        chip("Apple Music", sig.apple ? `#${sig.apple.rank} worldwide` : "not charting", sig.apple),
        chip("Shazam", sig.shazam ? `#${sig.shazam.rank} worldwide this week` : "not in top 200", sig.shazam),
        chip("Deezer", sig.deezer ? `popularity ${fmt(sig.deezer.rank)}` : "no match", sig.deezer),
        chip("Last.fm", sig.lastfm ? `${fmt(sig.lastfm.playcount)} scrobbles` : "no match", sig.lastfm),
        chip("TikTok · IG · Snap", "no public counts", false));
      box.appendChild(others);
    }
    const vt = Object.entries(r.types).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    if (vt.length > 1 || (vt.length && vt[0][0] !== "Original")) {
      box.appendChild(sectionTitle(`By version · ${WIN_NOUN[state.win]}`));
      box.appendChild(vbars(vt, vt.reduce((a, x) => a + x[1], 0)));
    }

    box.appendChild(sectionTitle("Plays per month"));
    const lg = make("div", "legend"), chart = make("div", "chart"); box.append(lg, chart);
    const mo = monthly(r.songs, r.vers), cf = completeFrom(), series = [];
    if (state.plat !== "yt" && mo.sp.length) series.push({ name: cf ? `Spotify streams (chart days only before ${monthName(cf)}, every day from then)` : "Spotify streams (global chart days only)", color: color("--c-sp"), points: mo.sp });
    if (state.plat !== "sp" && mo.yt.length) series.push({ name: "YouTube views (kworb monthly estimate)", color: color("--c-yt"), points: mo.yt });
    legend(lg, series.map(s => [s.name, s.color]));
    requestAnimationFrame(() => lineChart(chart, series, { height: 180, label: "Plays per month", empty: "No monthly history for this selection yet. History is fetched for the biggest songs each crawl.",
      xfmt: m => { const [y, mm] = m.split("-"); return MONTHS[+mm - 1] + " " + y.slice(2); } }));
    const cov = state.plat !== "yt" && r.vers.some(v => v.type === "Original") ? spCoverage(r.songs) : null;
    box.appendChild(make("p", "note fine",
      (cov != null ? `The monthly line accounts for ${cov < 0.01 ? "less than 1" : Math.round(cov * 100)}% of ${r.kind === "song" ? "this song's" : "these songs'"} lifetime Spotify streams. ` : "") +
      "Before the daily crawl started, Spotify history exists only for days a track was in the global top 200 (kworb records nothing below #200), so older or smaller songs show gaps there. " +
      (cf ? `From ${monthName(cf)} on, each day's crawl snapshot fills in the off-chart days, so months are complete for every song. ` : "") +
      "kworb's YouTube estimates start when it began tracking each video."));

    if (r.kind !== "song") {
      box.appendChild(sectionTitle(overall ? "Biggest songs here" : "Top songs"));
      const top = r.songs.map(s => ({ s, v: s.v.filter(v => versOn().includes(v.type)).reduce((a, v) => a + plat(v.m[w()][0], ytv(v.m[w()])), 0) }))
        .sort((a, b) => b.v - a.v).slice(0, 10);
      const ol = make("ol", "toplist");
      for (const { s, v } of top) ol.appendChild(topItem(s.t, D.artists[s.a].name, fmt(v), () => { state.q = ""; $("q").value = ""; set({ view: "songs", sel: s.id }); }, D.artists[s.a].country));
      box.appendChild(ol);
    } else {
      const L = uploadsOf(r), per = state.win !== "all" && L.hasWin;
      box.appendChild(sectionTitle(per ? `Counted uploads · who's carrying it ${WIN_NOUN[state.win]}` : "Counted uploads"));
      const tbl = make("table", "uploads"), cg = make("colgroup");
      const cols = per ? ["70px", "62px", "", "20%", "58px", "44px", "58px"] : ["70px", "62px", "", "22%", "58px", "44px"];
      for (const wd of cols) { const c = make("col"); if (wd) c.style.width = wd; cg.appendChild(c); }
      const hr = make("tr");
      const heads = per ? [["Where"], ["Version"], ["Title"], ["Channel"], [state.win === "trend" ? "Today" : WIN_NOUN[state.win].replace("past ", "").replace("per day (latest)", "Today"), "n"], ["Share", "n"], ["All-time", "n"]]
        : [["Where"], ["Version"], ["Title"], ["Channel"], ["Plays", "n"], ["Share", "n"]];
      for (const [h, cls] of heads) hr.appendChild(make("th", cls || null, h));
      const th = make("thead"); th.appendChild(hr); const tb = make("tbody");
      L.list.forEach((u, i) => {
        const tr = make("tr", i === 0 && per && u.share > 0.4 && L.list.length > 1 ? "lead" : null), a = make("a", null, u.title);
        a.href = u.href; a.target = "_blank"; a.rel = "noopener noreferrer"; a.title = u.title;
        const tdW = make("td"); tdW.appendChild(make("span", "pchip " + u.cls, u.where));
        const tdT = make("td"); tdT.appendChild(a);
        const tdC = make("td", null, u.channel); tdC.title = u.channel;
        const share = per ? u.share : (L.tot ? u.total / L.list.reduce((x, y) => x + y.total, 0) : null);
        tr.append(tdW, make("td", null, u.type), tdT, tdC);
        if (per) tr.append(make("td", "n", u.win != null ? fmt(u.win) : "–"));
        else tr.append(make("td", "n", u.total ? fmt(u.total) : "–"));
        tr.append(make("td", "n sh", share != null ? pctText(share) : "–"));
        if (per) tr.append(make("td", "n", u.total ? fmt(u.total) : "–"));
        tb.appendChild(tr);
      });
      tbl.append(cg, th, tb); box.appendChild(tbl);
      if (per) box.appendChild(make("p", "note fine", "Each upload's plays for the period come from its own daily figures: exact where the crawl has them, otherwise estimated from its latest daily rate like the rest of the dashboard."));
    }
  }
  function link(href, where, title, type, views) {
    const li = make("li"), a = make("a", null, title); a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer";
    li.append(make("span", "where", `${where} · ${type}${views ? " · " + fmt(views) : ""}`), a); return li;
  }

  // ------------------------------------------------------------ Sources
  function renderSources() {
    const box = $("sources"); box.replaceChildren();
    const icon = { counted: "●", signal: "◐", metadata: "◆", "needs key": "○", unavailable: "✕" };
    const what = { counted: "plays added into the totals", signal: "rank or trend only, not added", metadata: "dates, tempo, photos, countries", "needs key": "works once an API key is set", unavailable: "publishes no play counts" };
    const lg = $("src-legend"); lg.replaceChildren(make("span", "src-lg-title", "Status"));
    for (const k of Object.keys(icon)) if (D.sources.some(x => x.status === k)) {
      const it = make("span", "src-lg src-" + k.replace(" ", "-")); it.append(make("b", "src-pill", `${icon[k]} ${k}`), make("span", null, what[k])); lg.appendChild(it);
    }
    for (const s of D.sources) {
      const d = make("section", "win src src-" + s.status.replace(" ", "-"));
      const wt = make("div", "wtitle"); wt.setAttribute("aria-hidden", "true"); const sp = make("span", null, s.name); const wb = make("span", "wb"); wb.append(make("i"), make("i")); wt.append(sp, wb);
      const h = make("div", "src-head"); h.append(make("b", null, s.name), make("span", "src-status src-pill", `${icon[s.status] || "·"} ${s.status}`));
      d.append(wt, h, make("p", null, s.what + (s.via ? ` (via ${s.via})` : ""))); box.appendChild(d);
    }
  }

  // ------------------------------------------------------------ live hit counter
  const loadedAt = Date.now();
  let counterBase = { all: 0, day: 0, n: 0 };
  function updateCounter(recompute) {
    if (!D) return;
    if (recompute) {
      let all = 0, day = 0; const ids = new Set();
      for (const r of songRows({ win: "all" })) { all += plat(r.sp, r.yt); ids.add(r.sid); }
      for (const r of songRows({ win: "day" })) day += plat(r.sp, r.yt);
      counterBase = { all, day, n: ids.size };
    }
    const since = (Date.now() - Date.parse(D.generated)) / 864e5;
    const val = counterBase.all + counterBase.day * Math.max(0, since);
    odometer($("odo"), val, 13);
    const arrived = counterBase.day * (Date.now() - loadedAt) / 864e5;
    const g = new Date(D.generated);
    const when = isNaN(g) ? D.generated : g.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    if (recompute) $("counter-crawl").textContent = `crawled ${when}`;
    if (recompute || Date.now() % 5000 < 250) $("counter").title =   // the detail lives in the tooltip, so the counter stays on one line
      `Live hits (estimated): all-time plays of the ${plural(counterBase.n, "song")} in this view, ticking up at each song's latest daily rate.
` +
      `Exact at the last crawl (${when}): ${Math.round(counterBase.all).toLocaleString()}.
+${Math.floor(arrived).toLocaleString()} since you arrived.`;
    if (detailCounter && detailCounter.el.isConnected) odometer(detailCounter.el, detailCounter.all + detailCounter.day * Math.max(0, since), 12);
  }
  setInterval(() => { if (state.motion === "on" || Date.now() % 3000 < 250) updateCounter(false); }, 250);

  // ------------------------------------------------------------ player: YouTube embed + LCD + analyzer
  const player = { rowId: null, sid: null, cands: [], ci: 0, vid: null, state: "stop", time: 0, tAt: 0, dur: 0, frame: null, mode: null, spId: null, queue: [], qi: -1 };
  const SP = { ctrl: null, loading: null };
  function spotifyTrack(s, vtype) {   // the song's most-streamed Spotify track (of that version if given)
    let best = null;
    for (const v of s.v) {
      if (vtype && v.type !== vtype) continue;
      for (const [id, title, n] of v.sp) if (!best || (n || 0) > best.n) best = { id, title, n: n || 0 };
    }
    return best || (vtype ? spotifyTrack(s, null) : null);
  }
  function spotifyApi() {   // Spotify's official embed API, loaded the first time a song needs it
    if (!SP.loading) SP.loading = new Promise((ok, no) => {
      window.onSpotifyIframeApiReady = api => ok(api);
      const sc = make("script"); sc.src = "https://open.spotify.com/embed/iframe-api/v1"; sc.async = true; sc.onerror = no; document.head.appendChild(sc);
    });
    return SP.loading;
  }
  function setSrc(cls, text) { const el = $("vsrc"); el.className = "vsrc " + (cls || ""); el.textContent = text || ""; el.title = text || ""; }
  function loadSpotify(tr) {
    player.mode = "sp"; player.frame = null; player.vid = null; player.spId = tr.id; player.time = 0; player.dur = 0; player.tAt = performance.now();
    SP.ctrl = null; $("video-box").classList.remove("idle");
    const box = $("video"); box.replaceChildren();
    const host = make("div"); box.appendChild(host);
    setSrc("sp", `Spotify · ${tr.title}`);
    setPState("load"); $("seek").disabled = false;
    spotifyApi().then(api => {
      if (player.mode !== "sp" || player.spId !== tr.id || !host.isConnected) return;
      api.createController(host, { uri: `spotify:track:${tr.id}`, width: "100%", height: "100%" }, ctrl => {
        SP.ctrl = ctrl;
        ctrl.addListener("ready", () => { try { ctrl.play(); } catch (e) { /* autoplay refused: ▶ starts it */ } });
        ctrl.addListener("playback_update", e => {
          if (SP.ctrl !== ctrl) return;
          const d = e.data || {};
          player.time = (d.position || 0) / 1000; player.tAt = performance.now();
          if (d.duration) player.dur = d.duration / 1000;
          const ended = d.isPaused && d.duration && d.position >= d.duration - 400;
          const st = d.isPaused ? (player.state === "stop" || player.state === "load" || !d.position ? "stop" : "pause") : "play";   // a Stop stays a stop
          if (st !== player.state) setPState(st);
          showTime();
          if (ended) { setPState("stop"); next(); }
        });
      });
    }).catch(() => videoMessage("Spotify's player didn't load here.", `https://open.spotify.com/track/${tr.id}`, "Open on Spotify"));
  }
  const pctl = {
    play() { if (player.mode === "yt") cmd("playVideo"); else if (SP.ctrl) SP.ctrl.resume(); },
    pause() { if (player.mode === "yt") cmd("pauseVideo"); else if (SP.ctrl) SP.ctrl.pause(); },
    stop() { if (player.mode === "yt") cmd("stopVideo"); else if (SP.ctrl) { SP.ctrl.pause(); SP.ctrl.seek(0); } },
    seek(t) { if (player.mode === "yt") cmd("seekTo", [t, true]); else if (SP.ctrl) SP.ctrl.seek(t); },
  };
  const YT_ORIGIN = "https://www.youtube-nocookie.com";

  function videosFor(s, vtype) {
    const out = [], seen = new Set();
    for (const v of s.v) {
      if (vtype && v.type !== vtype) continue;
      for (const [id, title, views] of v.yt) if (!seen.has(id)) { seen.add(id); out.push({ id, title, views: views || 0 }); }
      for (const [id, title, , , views] of v.yx || []) if (!seen.has(id)) { seen.add(id); out.push({ id, title, views: views || 0 }); }
    }
    return out.sort((a, b) => b.views - a.views);
  }
  function songOfRow(r) {
    if (r.kind === "song") return { s: r.songs[0], vtype: r.vtype, rowId: r.id };
    const top = r.songs.slice().sort((a, b) => b.v.reduce((x, v) => x + v.m.all[0] + v.m.all[1], 0) - a.v.reduce((x, v) => x + v.m.all[0] + v.m.all[1], 0))[0];
    return top ? { s: top, vtype: null, rowId: r.id } : null;
  }
  function buildQueue() {
    const src = state.view === "songs" ? RS : songRows({ split: false }).sort((a, b) => b.score - a.score);
    return src.filter(r => r.kind === "song").map(r => ({ sid: r.songs[0].id, vtype: r.vtype, rowId: r.id }));
  }
  let lastPlay = { id: null, t: 0 };
  function playRow(r) {
    const x = r && songOfRow(r); if (!x) return;
    const now = performance.now();
    if (lastPlay.id === x.rowId && now - lastPlay.t < 900) return;   // one double-click, however it arrives, starts it once
    lastPlay = { id: x.rowId, t: now };
    audioCtx();   // a click: the moment browsers allow the visualizer's audio to start
    clickSound();
    player.queue = buildQueue();
    player.qi = player.queue.findIndex(q => q.rowId === x.rowId || q.sid === x.s.id);
    playSong(x.s, x.vtype, x.rowId);
  }
  function playSong(s, vtype, rowId) {
    player.sid = s.id; player.rowId = rowId || s.id;
    lcdPicked = true; cueId = null; hoverRow = null;
    player.cands = videosFor(s, vtype); player.ci = 0;
    if (!player.cands.length) player.cands = videosFor(s, null);
    document.querySelectorAll("#list .row").forEach(el => el.classList.toggle("playing", el.dataset.id === player.rowId));
    AUD.bpm = s.bpm || 120; AUD.bpmKnown = !!s.bpm; vizModeLabel();
    lcdShow(s, false);
    setVisTarget(shapeOf(s), true);
    openSheet(false);
    if (player.cands.length) { loadVideo(); return; }
    const tr = spotifyTrack(s, vtype);
    if (tr) { loadSpotify(tr); return; }
    videoMessage(`No YouTube or Spotify upload is tracked for “${s.t}”.`); setPState("stop");
  }
  function loadVideo() {
    const c = player.cands[player.ci]; player.vid = c.id; player.time = 0; player.dur = 0; player.tAt = performance.now();
    player.mode = "yt"; SP.ctrl = null; player.spId = null; $("video-box").classList.remove("idle");
    setSrc("yt", `YouTube · ${c.title}`);
    const box = $("video"); box.replaceChildren();
    const f = make("iframe");
    f.src = `${YT_ORIGIN}/embed/${encodeURIComponent(c.id)}?enablejsapi=1&autoplay=1&playsinline=1&rel=0&modestbranding=1&origin=${encodeURIComponent(location.origin)}`;
    f.title = `YouTube video: ${c.title}`;
    f.allow = "autoplay; encrypted-media; picture-in-picture";
    f.referrerPolicy = "strict-origin-when-cross-origin";
    f.addEventListener("load", () => post({ event: "listening", id: 1, channel: "widget" }));
    box.appendChild(f); player.frame = f;
    setPState("load"); $("seek").disabled = false;
  }
  function videoMessage(text, href, linkText = "Open on YouTube") {
    const box = $("video"); box.replaceChildren(); player.frame = null; player.mode = null; SP.ctrl = null; setSrc(); $("video-box").classList.remove("idle");
    const p = make("p", "video-idle", text);
    if (href) { p.append(" "); const a = make("a", null, linkText); a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer"; p.appendChild(a); }
    box.appendChild(p);
  }
  function post(msg) { if (player.frame && player.frame.contentWindow) player.frame.contentWindow.postMessage(JSON.stringify(msg), YT_ORIGIN); }
  const cmd = (func, args = []) => post({ event: "command", func, args });
  addEventListener("message", e => {
    if (e.origin !== YT_ORIGIN || !player.frame || e.source !== player.frame.contentWindow) return;
    let d; try { d = typeof e.data === "string" ? JSON.parse(e.data) : e.data; } catch { return; }
    if (!d || !d.event) return;
    if (d.event === "onReady" || d.event === "initialDelivery") cmd("setVolume", [state.vol]);
    if (d.event === "onError") {   // 101/150: the owner doesn't allow embedding; 100: removed. Try the next most-viewed upload.
      if (player.ci + 1 < player.cands.length) { player.ci++; loadVideo(); }
      else {
        const s = SONG.get(player.sid), tr = s && spotifyTrack(s, null);
        if (tr) loadSpotify(tr);   // no YouTube upload will embed: Spotify instead
        else { videoMessage("YouTube won't play this song's videos embedded here.", `https://www.youtube.com/watch?v=${player.cands[0].id}`); player.vid = player.cands[0].id; setPState("stop"); }
      }
      return;
    }
    const info = d.info || {};
    if (d.event === "onStateChange" && typeof d.info === "number") onYtState(d.info);
    if (typeof info.playerState === "number") onYtState(info.playerState);
    if (typeof info.currentTime === "number") { player.time = info.currentTime; player.tAt = performance.now(); }
    if (typeof info.duration === "number" && info.duration > 0) player.dur = info.duration;
    showTime();
  });
  function onYtState(s) {
    if (s === 1) setPState("play"); else if (s === 2) setPState("pause"); else if (s === 0) { setPState("stop"); next(); }
  }
  let loadT = 0, playerInView = true;
  function updateMini() {   // phones: the bottom bar shows while something is loaded and the main player is off screen
    const m = $("mini"), show = isPhone() && !!player.mode && !playerInView && !document.body.classList.contains("sheet");
    m.hidden = !show;
    if (!show) return;
    const s = player.sid && SONG.get(player.sid);
    $("mini-title").textContent = s ? `${D.artists[s.a].name} - ${s.t}` : "";
    const on = player.state === "play" || player.state === "load";
    $("mini-play").dataset.state = on ? "play" : "pause"; $("mini-play").setAttribute("aria-label", on ? "Pause" : "Play");
  }
  function setPState(s) {
    player.state = s; $("pstate").dataset.state = s;
    updateMini();
    $("vsrc").classList.toggle("loading", s === "load");
    clearTimeout(loadT);
    if (s === "load") loadT = setTimeout(() => {   // still silent: autoplay may have been refused, or the video has a long quiet start
      if (player.state === "load") $("vsrc").dataset.hint = "Not started? Click the video or press ▶";
    }, 7000);
    else delete $("vsrc").dataset.hint;
    if (s === "play") kickVis();
    kickViz();
  }
  function showTime() {
    const t = Math.floor(player.time), mm = String(Math.floor(t / 60) % 100).padStart(2, "0"), ss = String(t % 60).padStart(2, "0");
    $("ptime").replaceChildren(seg7(`${mm}:${ss}`));
    if (player.dur && !seeking) $("seek").value = String(Math.round((player.time / player.dur) * 1000));
  }
  let seeking = false;
  function next(step = 1) {
    if (!player.queue.length) player.queue = buildQueue();
    if (!player.queue.length) return;
    player.qi = state.shuffle ? Math.floor(Math.random() * player.queue.length) : (player.qi + step + player.queue.length) % player.queue.length;
    const q = player.queue[player.qi]; const s = SONG.get(q.sid); if (s) playSong(s, q.vtype, q.rowId);
  }
  /* A mouse-button click (synthesized, nothing copied): a crisp press with a little body, then a faint release
     75 ms later. It makes starting a song obvious even when the video opens with silence. It follows the volume
     slider (0 = silent) and goes straight to the speakers, not into the visualizer. */
  function clickSound() {
    const c = audioCtx(), v = state.vol / 100; if (!c || v <= 0) return;
    const t = c.currentTime + 0.005;
    const burst = (at, dur, freq, q, gain) => {   // a filtered tick of noise that dies away fast
      const b = c.createBuffer(1, Math.max(1, Math.round(c.sampleRate * dur)), c.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 2);
      const n = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
      f.type = "bandpass"; f.frequency.value = freq; f.Q.value = q; g.gain.value = gain * v;
      n.buffer = b; n.connect(f).connect(g).connect(c.destination); n.start(at);
    };
    burst(t, 0.003, 3500, 0.8, 0.9);   // the press
    const o = c.createOscillator(), g = c.createGain();   // the plastic's thump under it
    o.frequency.setValueAtTime(180, t); o.frequency.exponentialRampToValueAtTime(120, t + 0.0105);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25 * v, t + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.015);
    o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.035);
    burst(t + 0.075, 0.002, 5200, 1, 0.35);   // the release
  }
  function bindPlayer() {
    $("t-play").onclick = () => {
      audioCtx();
      const sel = RS.find(x => x.id === state.sel), same = !sel || (songOfRow(sel) || {}).s?.id === player.sid;
      if (player.mode && same && player.state !== "play") { clickSound(); pctl.play(); return; }
      if (player.mode && same) return;
      const r = sel || RS[0]; if (r) playRow(r);
    };
    $("t-pause").onclick = () => { if (!player.mode) return; clickSound(); if (player.state === "pause") pctl.play(); else pctl.pause(); };
    $("t-stop").onclick = () => { if (!player.mode) return; clickSound(); pctl.stop(); player.time = 0; showTime(); setPState("stop"); };
    $("t-next").onclick = () => { audioCtx(); clickSound(); next(1); };
    $("t-prev").onclick = () => { audioCtx(); clickSound(); next(-1); };
    $("t-eject").onclick = () => {
      if (player.mode === "sp" && player.spId) { window.open(`https://open.spotify.com/track/${player.spId}`, "_blank", "noopener"); return; }
      const top = RS[0] && songOfRow(RS[0]).s, id = player.vid || (top && videosFor(top)[0] || {}).id;
      if (id) window.open(`https://www.youtube.com/watch?v=${id}`, "_blank", "noopener");
      else if (top && spotifyTrack(top)) window.open(`https://open.spotify.com/track/${spotifyTrack(top).id}`, "_blank", "noopener");
    };
    $("t-shuffle").onclick = () => { state.shuffle = !state.shuffle; save(); render(); };
    $("mini-play").onclick = () => { if (!player.mode) return; clickSound(); if (player.state === "play" || player.state === "load") pctl.pause(); else pctl.play(); };
    $("mini-next").onclick = () => { audioCtx(); clickSound(); next(1); };
    $("mini-up").onclick = () => document.querySelector(".player").scrollIntoView({ behavior: "smooth", block: "start" });
    if ("IntersectionObserver" in window) new IntersectionObserver(es => { playerInView = es[0].isIntersecting; updateMini(); }, { threshold: 0 }).observe(document.querySelector(".transport"));
    $("sheet-close").onclick = () => openSheet(false);
    document.addEventListener("click", e => {   // a tap on the dimmed list behind the sheet closes it
      if (document.body.classList.contains("sheet") && !e.target.closest(".detail-win")) openSheet(false);
    });
    $("ftoggle").onclick = () => { const on = !document.body.classList.contains("f-open"); document.body.classList.toggle("f-open", on); $("ftoggle").setAttribute("aria-expanded", String(on)); };
    if (!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia)) $("viz-sync").hidden = true;   // phones can't share a tab's sound
    if (matchMedia("(pointer: coarse)").matches) $("q").placeholder = "Song, artist, genre…";
    $("t-vis").onclick = () => { state.visShow = !state.visShow; save(); render(); kickViz(); };
    $("vol").value = String(state.vol);
    $("vol").addEventListener("input", e => { state.vol = +e.target.value; cmd("setVolume", [state.vol]); save(); });
    $("seek").addEventListener("input", () => { seeking = true; });
    $("seek").addEventListener("change", e => { seeking = false; if (player.dur) pctl.seek((+e.target.value / 1000) * player.dur); });
  }

  /* LCD title and fields. Until you pick a song this visit (a click or a play), hovering a row previews it here.
     After that, hovering leaves the LCD alone: a click shows the clicked song (▶ plays it), a double-click plays it,
     and otherwise it shows what's playing. */
  let hoverRow = null, lcdPicked = false, cueId = null, lastClick = { id: null, t: 0 }, sheetT = 0;
  function openSheet(on) {   // phones: Track Info as a sheet over the list
    document.body.classList.toggle("sheet", on);
    if (on) { $("detail").scrollTop = 0; $("sheet-close").focus({ preventScroll: true }); }
    updateMini();
  }
  function setTitle(text, light) {   // the LCD title; too long to fit, it scrolls like an old player's display
    const el = $("ptitle");
    el.classList.toggle("hover", !!light);
    if (el.dataset.text === text) return;
    el.dataset.text = text; el.title = text;
    el.classList.remove("mq"); el.textContent = text;
    requestAnimationFrame(() => {
      if (el.dataset.text !== text || el.scrollWidth <= el.clientWidth + 1 || state.motion !== "on") return;
      const inner = make("span", "mq-in"), a = make("span", null, text), gap = make("span", "mq-gap", "   ***   "), b = make("span", null, text);
      gap.setAttribute("aria-hidden", "true"); b.setAttribute("aria-hidden", "true");
      inner.append(a, gap, b); el.replaceChildren(inner); el.classList.add("mq");
      const dist = b.offsetLeft - a.offsetLeft;
      inner.style.setProperty("--mq-d", `-${dist}px`); inner.style.animationDuration = `${Math.max(5, dist / 34).toFixed(1)}s`;
    });
  }
  function rankOf(sid) { const i = RS.findIndex(r => r.kind === "song" ? r.songs[0].id === sid : r.songs.some(s => s.id === sid)); return i >= 0 ? i + 1 : null; }
  function lcdShow(s, isHover, label) {
    const a = D.artists[s.a];
    const day = s.v.reduce((x, v) => x + plat(v.m.day[0], ytv(v.m.day)), 0);
    const r = rankOf(s.id);
    setTitle(label || `${r ? r + ". " : ""}${a.name} - ${s.t}`, isHover);
    $("f-rank").textContent = r ? String(r) : "--";
    $("f-day").textContent = fmt(day);
  }
  let idleVid;
  function idleVideo(s) {   // before anything plays: the selected (or top) song's thumbnail as a pixel screen
    if (player.mode || !s) return;
    $("video-box").classList.add("idle");
    const v = videosFor(s)[0], id = v ? v.id : null;
    if (id === idleVid && $("video").firstChild) return;
    idleVid = id;
    const box = $("video"); box.replaceChildren();
    if (id) box.appendChild(pixelScreen(`https://i.ytimg.com/vi/${id}/mqdefault.jpg`, 96, 54, "thumb"));
    box.appendChild(make("p", "video-idle", id ? `Press ▶ to play “${s.t}”` : spotifyTrack(s) ? `No YouTube upload tracked: ▶ plays “${s.t}” on Spotify` : `Nothing playable is tracked for “${s.t}”.`));
    setSrc(id ? "yt" : spotifyTrack(s) ? "sp" : "", id ? "Ready · YouTube" : spotifyTrack(s) ? "Ready · Spotify" : "");
  }
  function lcdIdle() {
    if (!D) return;
    const selR = RS.find(x => x.id === state.sel);
    idleVideo((selR && songOfRow(selR) || {}).s || (RS[0] && songOfRow(RS[0]) || {}).s);
    if (hoverRow) return;
    const cue = cueId && RS.find(x => x.id === cueId), cs = cue && songOfRow(cue);
    if (cs && cs.s.id !== player.sid) {   // a song you clicked: shown (dimmer while another plays) until ▶ plays it
      const light = !!player.sid;
      if (cue.kind === "song") lcdShow(cs.s, light); else lcdShow(cs.s, light, `${cue.label} · ${fmt(plat(cue.sp, cue.yt))} plays`);
      return;
    }
    const s = player.sid ? SONG.get(player.sid) : ((selR && songOfRow(selR)) || (RS[0] && songOfRow(RS[0])) || {}).s;
    if (!s) { setTitle("Nothing matches these filters"); return; }
    lcdShow(s, false);
    if (player.state === "stop" && !player.mode) { setVisTarget(shapeOf(s), false); $("ptime").replaceChildren(seg7("00:00")); }
  }
  function setHover(r) {
    if (lcdPicked) { hoverRow = null; return; }   // a song's been picked this visit: hovering no longer changes the LCD
    hoverRow = r;
    if (!r) { lcdIdle(); if (player.state !== "play") { const s = player.sid && SONG.get(player.sid); setVisTarget(s ? shapeOf(s) : (RS[0] ? shapeOf(songOfRow(RS[0]).s) : null), false); } return; }
    const x = songOfRow(r); if (!x) return;
    if (r.kind === "song") lcdShow(x.s, true); else { lcdShow(x.s, true, `${r.label} · ${fmt(plat(r.sp, r.yt))} plays`); }
    if (player.state !== "play") setVisTarget(shapeOf(x.s), false);
  }

  // analyzer: bar heights follow the song's last 20 months of plays; they bounce only while it plays
  const NBARS = 20;
  const vis = { bars: [], cur: new Array(NBARS).fill(0.04), target: new Array(NBARS).fill(0.04), bounce: false, raf: 0, audio: null };
  function shapeOf(s) {
    if (!s) return null;
    const mo = monthly([s], s.v), m = {};
    for (const [k, n] of mo.sp) m[k] = (m[k] || 0) + (state.plat !== "yt" ? n : 0);
    for (const [k, n] of mo.yt) m[k] = (m[k] || 0) + (state.plat !== "sp" ? n : 0);
    let vals = Object.keys(m).sort().slice(-NBARS).map(k => m[k]);
    if (vals.length < 4) {   // no history: use the windows (year, month, week, day rates) as a coarse shape
      const r = k => s.v.reduce((x, v) => x + plat(v.m[k][0], ytv(v.m[k])), 0);
      const y = r("year") / 365, mth = r("month") / 30, wk = r("week") / 7, d = r("day");
      vals = Array.from({ length: NBARS }, (_, i) => { const t = i / (NBARS - 1); return t < 0.5 ? y + (mth - y) * t * 2 : t < 0.8 ? mth + (wk - mth) * (t - 0.5) / 0.3 : wk + (d - wk) * (t - 0.8) / 0.2; });
    }
    while (vals.length < NBARS) vals.unshift(0);
    const max = Math.max(1, ...vals);
    return vals.map(v => Math.max(0.05, v / max));
  }
  function setVisTarget(shape, bounce) {
    vis.target = shape || new Array(NBARS).fill(0.04); vis.bounce = bounce; kickVis();
  }
  function kickVis() { if (!vis.raf) vis.raf = requestAnimationFrame(stepVis); }
  function stepVis(ts) {
    vis.raf = 0;
    const playing = player.state === "play";   // hovering other rows never stops the bars
    let moving = false;
    for (let i = 0; i < NBARS; i++) {
      let t = vis.target[i];
      if (playing && vis.audio) t = 0.05 + vis.audio[i] * 0.95;   // while the visualizer runs, the bars show the same sound it hears
      else if (playing && state.motion === "on") t = t * (0.45 + 0.55 * Math.abs(Math.sin(ts / (170 + i * 23) + i * 1.7))) + 0.04 * Math.random();
      const next = state.motion === "on" ? vis.cur[i] + (t - vis.cur[i]) * 0.3 : t;
      if (Math.abs(next - vis.cur[i]) > 0.002) moving = true;
      vis.cur[i] = next;
      vis.bars[i].style.transform = `scaleY(${Math.max(0.04, Math.min(1, next)).toFixed(3)})`;
    }
    if (moving || (playing && state.motion === "on")) vis.raf = requestAnimationFrame(stepVis);
  }

  // ------------------------------------------------------------ visualizer
  /* MilkDrop presets run through Butterchurn (web/vendor, MIT), drawn with WebGL 2 at the screen's full
     resolution. It listens to the tab's own audio once "Sync audio" shares it, else to a silent drum machine at
     the song's tempo (Deezer's BPM) locked to the player's clock: a page can't read sound from an embedded
     YouTube or Spotify player any other way. It only runs while a song plays, and only the playing song drives
     it: hovering other rows changes nothing. */
  const VIZ = { raf: 0, ready: false, switched: performance.now(), drawn: 0 };
  const CYCLE_SECS = [[10, "10 s"], [15, "15 s"], [20, "20 s"], [30, "30 s"], [45, "45 s"], [60, "1 min"], [120, "2 min"], [300, "5 min"]];

  // ---- audio the visualizer listens to
  const AUD = { ctx: null, an: null, freq: null, mode: "beat", tab: null, tabTrack: null, synth: null, bpm: 120, bpmKnown: false };
  function audioCtx() {
    if (!AUD.ctx) {
      const C = window.AudioContext || window.webkitAudioContext; if (!C) return null;
      AUD.ctx = new C(); AUD.an = AUD.ctx.createAnalyser(); AUD.an.fftSize = 1024; AUD.an.smoothingTimeConstant = 0.72;
      AUD.freq = new Uint8Array(AUD.an.frequencyBinCount);
      const mute = AUD.ctx.createGain(); mute.gain.value = 0; AUD.an.connect(mute); mute.connect(AUD.ctx.destination);   // keeps the graph running, silently
    }
    if (AUD.ctx.state === "suspended") AUD.ctx.resume().catch(() => {});
    return AUD.ctx;
  }
  function synth() {   // the silent drum machine: kick on the beat, hats off it, a bass line, a blip each fourth bar
    if (AUD.synth) return AUD.synth;
    const c = audioCtx(); if (!c) return null;
    const out = c.createGain(), voice = (type, f) => { const o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.value = f; g.gain.value = 0; o.connect(g).connect(out); o.start(); return [o, g]; };
    const [, gk] = voice("sine", 52), [bass, gb] = voice("sawtooth", 110), [lead, gl] = voice("square", 660);
    const nb = c.createBuffer(1, c.sampleRate, c.sampleRate), d = nb.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const noise = c.createBufferSource(), hp = c.createBiquadFilter(), gh = c.createGain(); noise.buffer = nb; noise.loop = true; hp.type = "highpass"; hp.frequency.value = 6500; gh.gain.value = 0;
    noise.connect(hp).connect(gh).connect(out); noise.start();
    return (AUD.synth = { out, gk, gb, gl, gh, bass, lead });
  }
  const songClock = () => player.state === "play" ? player.time + (performance.now() - player.tAt) / 1000 : player.time;
  function driveSynth() {
    const sy = AUD.synth; if (!sy || AUD.mode !== "beat") return;
    const beats = songClock() * AUD.bpm / 60, ph = ((beats % 1) + 1) % 1, bar = Math.floor(beats / 4) % 4, now = AUD.ctx.currentTime;
    sy.gk.gain.setTargetAtTime(Math.exp(-ph * 7), now, 0.008);
    sy.gh.gain.setTargetAtTime(0.4 * Math.exp(-(((ph + 0.5) % 1) * 16)), now, 0.008);
    sy.gb.gain.setTargetAtTime(0.22 * (0.45 + 0.55 * Math.exp(-ph * 3)), now, 0.02);
    sy.gl.gain.setTargetAtTime(bar === 3 && ph < 0.3 ? 0.12 : 0.015, now, 0.02);
    sy.bass.frequency.setTargetAtTime([110, 98, 87, 123][bar], now, 0.04);
    sy.lead.frequency.setTargetAtTime([660, 587, 523, 740][bar], now, 0.04);
  }
  let srcIn = null, srcBC = null;
  function connectSource() {
    const src = AUD.mode === "tab" && AUD.tab ? AUD.tab : (synth() || {}).out; if (!src) return;
    if (src !== srcIn) { if (srcIn) try { srcIn.disconnect(AUD.an); } catch (e) {} src.connect(AUD.an); srcIn = src; }
    if (BC.vis && src !== srcBC) { if (srcBC) try { BC.vis.disconnectAudio(srcBC); } catch (e) {} BC.vis.connectAudio(src); srcBC = src; }
  }
  async function syncToTab() {
    if (AUD.mode === "tab") { stopTab(); vizNote("Back to the beat at the song's tempo"); return; }
    const md = navigator.mediaDevices;
    if (!md || !md.getDisplayMedia) { vizNote("This browser can't share a tab's sound. Chrome or Edge can."); return; }
    try {
      const st = await md.getDisplayMedia({ video: true, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false },
        preferCurrentTab: true, selfBrowserSurface: "include", systemAudio: "include", surfaceSwitching: "exclude" });
      const at = st.getAudioTracks()[0];
      st.getVideoTracks().forEach(t => t.stop());
      if (!at) { vizNote("No sound came through: pick this tab and turn on “Also share tab audio”."); return; }
      audioCtx();
      AUD.tab = AUD.ctx.createMediaStreamSource(new MediaStream([at])); AUD.tabTrack = at; AUD.mode = "tab";
      at.addEventListener("ended", stopTab);
      connectSource(); vizModeLabel(); vizNote("Synced: the visuals now follow this tab's sound");
    } catch (e) { vizNote(e && e.name === "NotAllowedError" ? "Sharing was cancelled." : "This browser didn't share the tab's sound."); }
  }
  function stopTab() {
    if (AUD.tabTrack) try { AUD.tabTrack.stop(); } catch (e) {}
    if (AUD.tab) try { AUD.tab.disconnect(); } catch (e) {}
    AUD.tab = AUD.tabTrack = null; AUD.mode = "beat"; srcIn = srcBC = null;
    if (AUD.ctx) connectSource();
    vizModeLabel();
  }
  function bands(n) {   // log-spaced bands, 0..1
    const f = AUD.freq, out = new Array(n), lo = 2, hi = Math.min(f.length - 1, 360);
    for (let i = 0; i < n; i++) {
      const a = Math.floor(lo * Math.pow(hi / lo, i / n)), b = Math.max(a + 1, Math.floor(lo * Math.pow(hi / lo, (i + 1) / n)));
      let m = 0; for (let k = a; k < b; k++) m = Math.max(m, f[k]); out[i] = m / 255;
    }
    return out;
  }

  // ---- Butterchurn
  const BC = { lib: null, presets: {}, names: [], vis: null, loading: null, canvas: null, failed: false, w: 0, h: 0, big: false };
  /* Quality that adapts to the machine. Measured: the cost is almost all JavaScript running each preset's
     motion equations on the warp mesh (48 x 36 about 8 ms a frame, 64 x 48 about 11, 96 x 72 about 19), while
     the render size barely matters. So it renders at the screen's full resolution, starts on MilkDrop's own
     48 x 36 mesh, and watches what each frame costs: over budget, it steps the mesh (then the size) down;
     with room to spare for a while, it steps up, as far as 64 x 48. */
  const QL = [{ m: [64, 48], s: 1 }, { m: [48, 36], s: 1 }, { m: [40, 30], s: 1 }, { m: [32, 24], s: 0.85 }, { m: [24, 18], s: 0.7 }];
  const Q = { lvl: 1, n: 0, cpu: 0, dt: 0, last: 0, good: 0, need: 3, upAt: -1, fps: 0, ms: 0 };
  const meshFor = () => ({ meshWidth: QL[Q.lvl].m[0], meshHeight: QL[Q.lvl].m[1] });
  function tuneQuality(now, cpu) {
    if (Q.last && now - Q.last < 250) { Q.dt += now - Q.last; Q.cpu += cpu; Q.n++; }   // longer gaps are pauses, not slow frames
    Q.last = now;
    if (Q.n < 45) return;
    const ms = Q.cpu / Q.n, dt = Q.dt / Q.n; Q.n = Q.cpu = Q.dt = 0;
    Q.ms = ms; Q.fps = 1000 / dt;
    const slow = ms > 9.5 || (dt > 22 && ms > 6 && document.visibilityState === "visible");
    if (slow && Q.lvl < QL.length - 1) {
      if (Q.upAt >= 0) Q.need = Math.min(48, Q.need * 2);   // a step up that didn't hold: wait longer before trying again
      Q.lvl++; Q.good = 0; Q.upAt = -1;
    } else if (!slow && ms < 6 && Q.lvl > 0 && ++Q.good >= Q.need) { Q.lvl--; Q.good = 0; Q.upAt = 0; }
    else if (!slow) Q.upAt = -1;
    $("viz").title = `Rendering ${BC.w} x ${BC.h}, mesh ${QL[Q.lvl].m.join(" x ")}: about ${ms.toFixed(1)} ms a frame${document.visibilityState === "visible" ? `, ${Math.round(Q.fps)} fps` : ""}. Click for the next preset.`;
  }
  function loadBC() {
    if (BC.loading) return BC.loading;
    const load = src => new Promise((ok, no) => { const sc = make("script"); sc.src = src; sc.onload = ok; sc.onerror = () => no(new Error(src)); document.head.appendChild(sc); });
    BC.loading = load("vendor/butterchurn.min.js").then(() => load("vendor/butterchurnPresets.min.js")).then(() => {
      BC.lib = window.butterchurn.default || window.butterchurn;
      const P = window.butterchurnPresets.default || window.butterchurnPresets;
      BC.presets = P.getPresets(); BC.names = Object.keys(BC.presets).sort((a, b) => a.replace(/^[^a-z0-9]+/i, "").localeCompare(b.replace(/^[^a-z0-9]+/i, "")));
    }).catch(() => { BC.failed = true; });
    return BC.loading;
  }
  function bcVis(W, H, big) {
    if (BC.vis) return BC.vis;
    if (!BC.lib || BC.failed || !audioCtx()) return null;
    try {
      BC.canvas.width = W; BC.canvas.height = H;   // W x H are device pixels already, so pixelRatio stays 1
      BC.vis = BC.lib.createVisualizer(AUD.ctx, BC.canvas, { width: W, height: H, pixelRatio: 1, textureRatio: 1, outputFXAA: true, ...meshFor() });
      BC.w = W; BC.h = H; BC.big = big; BC.lvl = Q.lvl; srcBC = null; connectSource();
      const p = curPreset(); if (p) BC.vis.loadPreset(BC.presets[p.name], 0);
    } catch (e) { console.warn("Butterchurn unavailable", e); BC.failed = true; BC.vis = null; fillPresetSelect(); }
    return BC.vis;
  }

  // ---- presets
  function presetList() {
    return BC.failed ? [] : BC.names.map(n => ({ key: "bc:" + n, name: n, kind: "bc" }));
  }
  function curPreset() {
    const L = presetList();
    return L.find(x => x.key === state.vizPreset) || L[0] || null;
  }
  function showVizName(text) { const nm = $("viz-name"); nm.textContent = text; nm.classList.remove("show"); void nm.offsetWidth; nm.classList.add("show"); }
  function setVizPreset(key, blend = 2.7) {
    state.vizPreset = key; save(); VIZ.switched = performance.now();
    const p = curPreset(); if (!p) return;
    $("viz-preset").value = p.key;
    if (BC.vis) BC.vis.loadPreset(BC.presets[p.name], blend);
    showVizName(p.name); kickViz();
  }
  function stepPreset(d) {
    const L = presetList(); if (!L.length) return;
    const i = Math.max(0, L.findIndex(x => x.key === curPreset().key));
    setVizPreset(L[(i + d + L.length) % L.length].key);
  }
  function fillPresetSelect() {
    const sel = $("viz-preset"); sel.replaceChildren();
    const group = (label, items) => { const g = document.createElement("optgroup"); g.label = label; for (const p of items) { const o = make("option", null, p.name); o.value = p.key; g.appendChild(o); } sel.appendChild(g); };
    const L = presetList();
    if (!L.length) { const o = make("option", null, BC.failed ? "Needs WebGL 2" : "Loading presets…"); o.value = ""; sel.appendChild(o); return; }
    group(`MilkDrop presets (${L.length}, via Butterchurn)`, L);
    sel.value = curPreset().key;
  }
  function vizNote(text) {
    const old = $("viz").querySelector(".viz-note"); if (old) old.remove();
    const n = make("span", "viz-note", text); $("viz").appendChild(n); setTimeout(() => n.remove(), 4500);
  }
  function vizModeLabel() {
    const el = $("viz-mode");
    if (AUD.mode === "tab") { el.textContent = "synced to tab sound"; el.className = "viz-mode tab"; el.title = "Reacting to this tab's audio"; }
    else {
      el.textContent = player.sid ? `beat · ${AUD.bpm} BPM${AUD.bpmKnown ? "" : " (guess)"}` : "";
      el.className = "viz-mode";
      el.title = AUD.bpmKnown ? "Keeping time at the song's tempo (Deezer's BPM). Sync to audio makes it react to the actual sound." : "No tempo on record for this song, so 120 BPM. Sync to audio makes it react to the actual sound.";
    }
    $("viz-sync").setAttribute("aria-pressed", String(AUD.mode === "tab"));
  }

  // ---- frames
  function vizSize() {   // the canvas at the screen's real pixel density, capped so a 4K screen doesn't render 4K every frame
    const big = $("vis-win").classList.contains("big"), r = $("viz").getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    const rw = r.width || 300, rh = r.height || 188;
    const W = Math.max(200, Math.round(Math.min(big ? 2560 : 960, rw * dpr) * QL[Q.lvl].s)), H = Math.max(120, Math.round(W * rh / rw));
    if (BC.vis && (BC.w !== W || BC.h !== H || BC.big !== big || BC.lvl !== Q.lvl)) {
      BC.canvas.width = W; BC.canvas.height = H; BC.vis.setRendererSize(W, H, meshFor()); BC.w = W; BC.h = H; BC.big = big; BC.lvl = Q.lvl;
    }
    return { W, H, big };
  }
  function vizFrame(now) {
    VIZ.raf = 0;
    if (!state.visShow || $("vis-win").hidden) { vis.audio = null; return; }
    const playing = player.state === "play", el = $("viz");
    el.classList.toggle("stopped", !player.mode || player.state === "stop");
    if (!playing) { el.classList.remove("playing"); vis.audio = null; return; }   // paused: the last frame stays; stopped: dark
    if (state.vizCycle && now - VIZ.switched > state.vizCycleSec * 1000) stepPreset(1);
    const sz = vizSize();
    let spec = new Array(NBARS).fill(0.15);
    if (audioCtx() && AUD.ctx.state === "running") { connectSource(); driveSynth(); AUD.an.getByteFrequencyData(AUD.freq); spec = bands(NBARS); }
    vis.audio = spec; kickVis();
    const ok = !BC.failed && BC.lib && bcVis(sz.W, sz.H, sz.big);
    el.classList.toggle("playing", !!ok);
    if (ok) {
      // MilkDrop ran at 60 fps; on a faster screen, skip frames rather than run the equations 120-144 times a second
      if (now - VIZ.drawn < 12) { if (state.motion === "on") VIZ.raf = requestAnimationFrame(vizFrame); return; }
      VIZ.drawn = now;
      const t0 = performance.now(); BC.vis.render(); tuneQuality(now, performance.now() - t0);
    }
    else $("viz-idle").textContent = BC.failed ? "The visualizer needs WebGL 2, which this browser doesn't offer." : "Loading the visualizer…";
    if (state.motion === "on") VIZ.raf = requestAnimationFrame(vizFrame);
  }
  function kickViz() { if (!VIZ.raf && VIZ.ready) VIZ.raf = requestAnimationFrame(vizFrame); }
  function setVizBig(on) {
    if (on) setVideoBig(false);
    $("vis-win").classList.toggle("big", on); const b = $("viz-big"); b.setAttribute("aria-pressed", String(on)); b.textContent = on ? "Small" : "Big"; kickViz();
  }
  function setVideoBig(on) {   // only CSS changes, so the playing iframe isn't reloaded
    if (on) setVizBig(false);
    $("video-box").classList.toggle("big", on); const b = $("video-big"); b.setAttribute("aria-pressed", String(on)); b.textContent = on ? "Small" : "Big";
  }
  function bindViz() {
    VIZ.ready = true;
    BC.canvas = $("viz-gl");
    if (typeof state.vizPreset !== "string" || !state.vizPreset.startsWith("bc:")) state.vizPreset = "bc:";   // the old home-made presets are gone
    fillPresetSelect();
    $("viz-preset").onchange = e => setVizPreset(e.target.value);
    $("viz-prev").onclick = () => stepPreset(-1);
    $("viz-next").onclick = () => stepPreset(1);
    $("viz").onclick = e => { if (!e.target.closest(".viz-note")) stepPreset(1); };
    const cyc = $("viz-cycle"); cyc.setAttribute("aria-pressed", String(state.vizCycle));
    cyc.onclick = () => { state.vizCycle = !state.vizCycle; VIZ.switched = performance.now(); cyc.setAttribute("aria-pressed", String(state.vizCycle)); save(); };
    const per = $("viz-period");
    per.replaceChildren(...CYCLE_SECS.map(([n, t]) => { const o = make("option", null, t); o.value = String(n); return o; }));
    if (!CYCLE_SECS.some(([n]) => n === state.vizCycleSec)) state.vizCycleSec = 20;
    per.value = String(state.vizCycleSec);
    per.onchange = () => { state.vizCycleSec = +per.value; VIZ.switched = performance.now(); save(); };
    $("viz-sync").onclick = () => syncToTab();
    $("viz-big").onclick = () => setVizBig(!$("vis-win").classList.contains("big"));
    $("video-big").onclick = () => setVideoBig(!$("video-box").classList.contains("big"));
    addEventListener("keydown", e => { if (e.key === "Escape") { setVizBig(false); setVideoBig(false); if (document.body.classList.contains("sheet")) openSheet(false); } });
    setTimeout(() => loadBC().then(() => { fillPresetSelect(); kickViz(); }), 600);
    vizModeLabel(); kickViz();
  }

  // ------------------------------------------------------------ loading skeleton
  function skeleton() {
    const k = $("kpis"); k.replaceChildren();
    for (let i = 0; i < 4; i++) { const d = make("div", "kpi"); d.append(make("span", "skel s"), make("span", "skel k"), make("span", "skel s")); k.appendChild(d); }
    const l = $("list"); l.replaceChildren();
    for (let i = 0; i < 16; i++) { const r = make("div", "skel-row"); r.setAttribute("aria-hidden", "true"); const b = make("span", "skel"); b.style.width = (95 - i * 5) + "%"; r.append(make("span", "skel s"), make("span", "skel t"), b, make("span", "skel s")); l.appendChild(r); }
    $("page-charts").hidden = false; $("more-wrap").hidden = true;
  }

  // ------------------------------------------------------------ boot
  for (let i = 0; i < NBARS; i++) { const b = make("i"); $("vis").appendChild(b); vis.bars.push(b); }
  $("ptime").replaceChildren(seg7("00:00"));
  let qt; $("q").addEventListener("input", e => { clearTimeout(qt); qt = setTimeout(() => { state.q = e.target.value.trim(); state.sel = null; render(); }, 150); });
  $("q").addEventListener("keydown", e => { if (e.key === "Escape") { e.target.value = ""; state.q = ""; render(); } });
  addEventListener("keydown", e => {
    if (e.key === "/" && !/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName)) { e.preventDefault(); $("q").focus(); }
  });
  addEventListener("hashchange", () => { readHash(); render(); });
  let rt; addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => D && render(), 200); });
  bindFilters(); bindPlayer(); bindViz();
  readHash();
  if (state.sel) { lcdPicked = true; cueId = state.sel; }   // a link that already picks a song
  render();
  if (state.page === "charts") skeleton();

  fetch("data/dashboard.json", { cache: "no-store" }).then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); }).then(d => {
    D = d; SONG = new Map(D.songs.map(s => [s.id, s]));
    const ys = D.songs.map(year).filter(Boolean); minYear = Math.max(1950, Math.min(...ys)); curYear = +D.today.slice(0, 4);
    const dl = $("artist-list"); for (const a of Object.values(D.artists).sort((x, y) => x.name.localeCompare(y.name))) { const o = make("option"); o.value = a.name; dl.appendChild(o); }
    renderSources(); render();
  }).catch(err => {
    console.error(err);
    for (const name in PAGES) $("page-" + name).hidden = true;
    $("fpane").hidden = true; $("page-error").hidden = false;
    setTitle(`No crawl data (${err.message}): run python -m crawler.run`);
  });
})();
