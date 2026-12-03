/* Small hand-rolled SVG charts: a line chart with crosshair, and grouped vertical bars.
   Labels are always inserted with textContent (data comes from crawled pages). */
(function () {
  const NS = "http://www.w3.org/2000/svg";
  const tip = () => document.getElementById("tip");

  function el(tag, attrs, parent) {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs || {}) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }

  function fmt(n) {
    if (n == null || isNaN(n)) return "–";
    const a = Math.abs(n);
    if (a >= 1e12) return (n / 1e12).toFixed(2) + "T";
    if (a >= 1e9) return (n / 1e9).toFixed(a >= 1e10 ? 1 : 2) + "B";
    if (a >= 1e6) return (n / 1e6).toFixed(a >= 1e8 ? 0 : 1) + "M";
    if (a >= 1e3) return (n / 1e3).toFixed(a >= 1e5 ? 0 : 1) + "K";
    return String(Math.round(n));
  }

  function niceMax(v) {
    if (v <= 0) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
    return 10 * p;
  }

  function showTip(evt, rows, title) {
    const t = tip();
    t.replaceChildren();
    if (title) { const h = document.createElement("div"); h.className = "tip-title"; h.textContent = title; t.appendChild(h); }
    for (const r of rows) {
      const row = document.createElement("div"); row.className = "tip-row";
      const key = document.createElement("span"); key.className = "tip-key"; key.style.background = r.color || "transparent";
      const v = document.createElement("b"); v.textContent = r.value;
      const l = document.createElement("span"); l.className = "tip-label"; l.textContent = r.label;
      row.append(key, v, l); t.appendChild(row);
    }
    t.hidden = false;
    const pad = 14, w = t.offsetWidth, h = t.offsetHeight;
    let x = evt.clientX + pad, y = evt.clientY + pad;
    if (x + w > innerWidth - 8) x = evt.clientX - w - pad;
    if (y + h > innerHeight - 8) y = evt.clientY - h - pad;
    t.style.left = x + "px"; t.style.top = y + "px";
  }
  function hideTip() { tip().hidden = true; }

  /* series: [{name, color, points: [[label, value], ...]}] sharing the same x labels (sorted). */
  function lineChart(container, series, opts = {}) {
    container.replaceChildren();
    const xs = [...new Set(series.flatMap(s => s.points.map(p => p[0])))].sort();
    if (xs.length < 2) {
      const p = document.createElement("p"); p.className = "empty";
      p.textContent = opts.empty || "Not enough history for a chart yet.";
      container.appendChild(p); return;
    }
    const W = container.clientWidth || 520, H = opts.height || 220;
    const m = { l: 48, r: 14, t: 12, b: 26 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const maxV = niceMax(Math.max(...series.flatMap(s => s.points.map(p => p[1]))));
    const X = i => m.l + (xs.length === 1 ? iw / 2 : (i / (xs.length - 1)) * iw);
    const Y = v => m.t + ih - (v / maxV) * ih;
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: "svg-chart", role: "img",
      "aria-label": opts.label || "Line chart" }, container);

    for (let i = 0; i <= 4; i++) {
      const v = (maxV / 4) * i, y = Y(v);
      el("line", { x1: m.l, x2: W - m.r, y1: y, y2: y, class: i ? "grid" : "axis" }, svg);
      const t = el("text", { x: m.l - 6, y: y + 4, "text-anchor": "end", class: "tick" }, svg); t.textContent = fmt(v);
    }
    const step = Math.max(1, Math.ceil(xs.length / 7));
    xs.forEach((x, i) => {
      if (i % step && i !== xs.length - 1) return;
      const t = el("text", { x: X(i), y: H - 8, "text-anchor": "middle", class: "tick" }, svg);
      t.textContent = opts.xfmt ? opts.xfmt(x) : x;
    });
    const idx = Object.fromEntries(xs.map((x, i) => [x, i]));
    for (const s of series) {
      const pts = s.points.map(p => [X(idx[p[0]]), Y(p[1])]);
      if (!pts.length) continue;
      // Break the line where x positions are missing (no data that month), don't bridge the gap.
      const d = s.points.map((p, i) => (i && idx[p[0]] - idx[s.points[i - 1][0]] === 1 ? "L" : "M") + pts[i].join(",")).join("");
      el("path", { d, class: "line", stroke: s.color }, svg);
      s.points.forEach((p, i) => {
        const lone = (i === 0 || idx[p[0]] - idx[s.points[i - 1][0]] > 1) &&
          (i === s.points.length - 1 || idx[s.points[i + 1][0]] - idx[p[0]] > 1);
        if (lone) el("circle", { cx: pts[i][0], cy: pts[i][1], r: 2.5, fill: s.color }, svg);
      });
      const last = pts[pts.length - 1];
      el("circle", { cx: last[0], cy: last[1], r: 4, fill: s.color, class: "dot" }, svg);
    }
    const cross = el("line", { y1: m.t, y2: m.t + ih, class: "crosshair", visibility: "hidden" }, svg);
    const hit = el("rect", { x: m.l, y: m.t, width: iw, height: ih, fill: "transparent", tabindex: 0 }, svg);
    const maps = series.map(s => Object.fromEntries(s.points));
    const move = (evt, i) => {
      if (i == null) {
        const r = svg.getBoundingClientRect();
        const px = (evt.clientX - r.left) * (W / r.width);
        i = Math.round(((px - m.l) / iw) * (xs.length - 1));
      }
      i = Math.max(0, Math.min(xs.length - 1, i));
      cross.setAttribute("x1", X(i)); cross.setAttribute("x2", X(i)); cross.setAttribute("visibility", "visible");
      showTip(evt, series.map((s, k) => ({ color: s.color, label: s.name, value: maps[k][xs[i]] != null ? fmt(maps[k][xs[i]]) : "–" })),
        opts.xfmt ? opts.xfmt(xs[i]) : xs[i]);
      hit._i = i;
    };
    hit.addEventListener("pointermove", e => move(e));
    hit.addEventListener("pointerleave", () => { cross.setAttribute("visibility", "hidden"); hideTip(); });
    hit.addEventListener("keydown", e => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const r = hit.getBoundingClientRect();
      const i = (hit._i ?? xs.length - 1) + (e.key === "ArrowRight" ? 1 : -1);
      move({ clientX: r.left + (X(Math.max(0, Math.min(xs.length - 1, i))) - m.l) * (r.width / iw), clientY: r.top + 20 }, i);
    });
    hit.addEventListener("blur", () => { cross.setAttribute("visibility", "hidden"); hideTip(); });
  }

  /* cats: ["2019", ...]; series: [{name, color, values: [..]}]; values are 0..1 when opts.percent */
  function groupedBars(container, cats, series, opts = {}) {
    container.replaceChildren();
    if (!cats.length) { const p = document.createElement("p"); p.className = "empty"; p.textContent = "No data."; container.appendChild(p); return; }
    const W = container.clientWidth || 520, H = opts.height || 230;
    const m = { l: 40, r: 10, t: 16, b: 26 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const maxV = opts.max || niceMax(Math.max(...series.flatMap(s => s.values)));
    const Y = v => m.t + ih - (v / maxV) * ih;
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: "svg-chart", role: "img",
      "aria-label": opts.label || "Bar chart" }, container);
    const f = opts.percent ? v => Math.round(v * 100) + "%" : fmt;
    for (let i = 0; i <= 4; i++) {
      const v = (maxV / 4) * i, y = Y(v);
      el("line", { x1: m.l, x2: W - m.r, y1: y, y2: y, class: i ? "grid" : "axis" }, svg);
      const t = el("text", { x: m.l - 6, y: y + 4, "text-anchor": "end", class: "tick" }, svg); t.textContent = f(v);
    }
    const band = iw / cats.length, gap = 2;
    const bw = Math.max(3, Math.min(22, (band * 0.72 - gap * (series.length - 1)) / series.length));
    cats.forEach((c, ci) => {
      const x0 = m.l + ci * band + (band - (bw * series.length + gap * (series.length - 1))) / 2;
      series.forEach((s, si) => {
        const v = s.values[ci]; if (v == null) return;
        const x = x0 + si * (bw + gap), y = Y(v), h = Math.max(1, m.t + ih - y), r = Math.min(4, bw / 2, h);
        const d = `M${x},${m.t + ih}V${y + r}Q${x},${y} ${x + r},${y}H${x + bw - r}Q${x + bw},${y} ${x + bw},${y + r}V${m.t + ih}Z`;
        const bar = el("path", { d, fill: s.color, class: "bar", tabindex: 0 }, svg);
        const show = e => showTip(e, series.map(ss => ({ color: ss.color, label: ss.name, value: ss.values[ci] == null ? "–" : f(ss.values[ci]) }))
          .concat(opts.extra ? opts.extra(ci) : []), c);
        bar.addEventListener("pointermove", show);
        bar.addEventListener("pointerleave", hideTip);
        bar.addEventListener("focus", e => { const r = bar.getBoundingClientRect(); show({ clientX: r.right, clientY: r.top }); });
        bar.addEventListener("blur", hideTip);
      });
      if (cats.length <= 14 || ci % 2 === 0) {
        const t = el("text", { x: m.l + ci * band + band / 2, y: H - 8, "text-anchor": "middle", class: "tick" }, svg);
        t.textContent = c;
      }
    });
  }

  /* 100%-stacked Spotify (bottom) / YouTube (top) bars per category.
     groups: [{name, sp: [share 0..1 or null per cat], hatch?}]; opts.colors {sp, yt}. */
  function splitBars(container, cats, groups, opts = {}) {
    container.replaceChildren();
    if (!cats.length) { const p = document.createElement("p"); p.className = "empty"; p.textContent = opts.empty || "No data for these filters."; container.appendChild(p); return; }
    const W = container.clientWidth || 520, H = opts.height || 230;
    const m = { l: 40, r: 10, t: 12, b: 26 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const Y = v => m.t + ih - v * ih;
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: "svg-chart", role: "img",
      "aria-label": opts.label || "Split bar chart" }, container);
    const defs = el("defs", {}, svg);
    const uid = "h" + Math.random().toString(36).slice(2, 8);
    for (const k of ["sp", "yt"]) {
      const p = el("pattern", { id: `${uid}-${k}`, width: 5, height: 5, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, defs);
      el("rect", { width: 5, height: 5, fill: opts.colors[k], opacity: 0.45 }, p);
      el("line", { x1: 0, y1: 0, x2: 0, y2: 5, stroke: opts.colors[k], "stroke-width": 3 }, p);
    }
    const band = iw / cats.length, gap = 2;
    const bw = Math.max(3, Math.min(20, (band * 0.76 - gap * (groups.length - 1)) / groups.length));
    const pct = v => Math.round(v * 100) + "%";
    cats.forEach((c, ci) => {
      const x0 = m.l + ci * band + (band - (bw * groups.length + gap * (groups.length - 1))) / 2;
      groups.forEach((g, gi) => {
        const s = g.sp[ci]; if (s == null) return;
        const x = x0 + gi * (bw + gap), ySp = Y(s);
        const fill = k => (g.hatch ? `url(#${uid}-${k})` : opts.colors[k]);
        const gEl = el("g", { class: "bar", tabindex: 0 }, svg);
        el("rect", { x, y: m.t, width: bw, height: Math.max(0, ySp - m.t), fill: fill("yt") }, gEl);
        el("rect", { x, y: ySp, width: bw, height: Math.max(0, m.t + ih - ySp), fill: fill("sp") }, gEl);
        const show = e => showTip(e, groups.flatMap(gg => gg.sp[ci] == null ? [] : [
          { color: opts.colors.sp, label: `${gg.name}: Spotify`, value: pct(gg.sp[ci]) },
          { color: opts.colors.yt, label: `${gg.name}: YouTube`, value: pct(1 - gg.sp[ci]) }]).concat(opts.extra ? opts.extra(ci) : []), c);
        gEl.addEventListener("pointermove", show);
        gEl.addEventListener("pointerleave", hideTip);
        gEl.addEventListener("focus", () => { const r = gEl.getBoundingClientRect(); show({ clientX: r.right, clientY: r.top }); });
        gEl.addEventListener("blur", hideTip);
      });
      if (cats.length <= 14 || ci % 2 === 0) {
        const t = el("text", { x: m.l + ci * band + band / 2, y: H - 8, "text-anchor": "middle", class: "tick" }, svg);
        t.textContent = c;
      }
    });
    for (let i = 0; i <= 4; i++) {   // drawn last so the 50% line reads over the bars
      const v = i / 4, y = Y(v);
      el("line", { x1: m.l, x2: W - m.r, y1: y, y2: y, class: i ? (i === 2 ? "grid mid" : "grid") : "axis" }, svg);
      const t = el("text", { x: m.l - 6, y: y + 4, "text-anchor": "end", class: "tick" }, svg); t.textContent = pct(v);
    }
  }

  window.Charts = { lineChart, groupedBars, splitBars, fmt, showTip, hideTip };
})();
