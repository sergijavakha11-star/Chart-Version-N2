/* Kraken-style chart prototype — portfolio + stock detail.
   Interactions modelled on the Kraken app:
   · touch-and-drag scrub: crosshair + dot, everything after the finger greys out,
     the header shows the value, change and time at that point; light haptic tick
   · release: header rolls back to the live value
   · timeframe switch: the line morphs into the new range, colour follows the period's sign
   · live ticks: last point moves, price digits roll up/down with a brief tint, end dot pulses
   · dashed line level with the current price (moves with live ticks and the morph)
   · compact price in the navbar once the big price scrolls away
   · session pill → sheet with session price + market hours; bell → price alert sheet; star → favourite */
(function () {
  "use strict";

  var NOW = new Date(2026, 11, 17, 15, 30).getTime();
  var H = 3600e3, D = 24 * H;
  var RANGES = {
    "1h":  { n: 60,  span: H,          when: "ბოლო საათში" },
    "1d":  { n: 120, span: D,          when: "დღეს" },
    "1w":  { n: 140, span: 7 * D,      when: "ამ კვირაში" },
    "1m":  { n: 120, span: 30 * D,     when: "ამ თვეში" },
    "1y":  { n: 180, span: 365 * D,    when: "ერთ წელში" },
    "all": { n: 200, span: 12 * 365 * D, when: "სულ" }
  };
  var ASSETS = {
    aapl: { price: 328.30, seed: 11, vol: 0.0045,
            chg: { "1h": 0.12, "1d": 0.55, "1w": -3.52, "1m": 4.10, "1y": 22.80, "all": 1840 } },
    portfolio: { price: 1468.31, seed: 5, vol: 0.006,
            chg: { "1h": 0.08, "1d": 1.25, "1w": -1.40, "1m": 3.20, "1y": 14.60, "all": 31.20 } }
  };
  var MONTHS = ["იან", "თებ", "მარ", "აპრ", "მაი", "ივნ", "ივლ", "აგვ", "სექ", "ოქტ", "ნოე", "დეკ"];
  var SHARES = 3.25, AVG = 290.10;

  var phone = document.querySelector(".phone");
  var reduceMotion = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- helpers ---------- */
  function money(v) { return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function pct(v) { return Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "%"; }
  function rng(seed) { var s = seed % 2147483647; if (s <= 0) s += 2147483646; return function () { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; }
  function gauss(r) { var u = 1 - r(), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function fmtTime(ts, range) {
    var d = new Date(ts), now = new Date(NOW);
    var hm = pad2(d.getHours()) + ":" + pad2(d.getMinutes());
    if (range === "1h" || range === "1d") {
      if (d.toDateString() === now.toDateString()) return "დღეს, " + hm;
      if (now - d > 2 * D) return d.getDate() + " " + MONTHS[d.getMonth()] + ", " + hm;
      return "გუშინ, " + hm;
    }
    if (range === "1w") return d.getDate() + " " + MONTHS[d.getMonth()] + ", " + pad2(d.getHours()) + ":00";
    if (range === "all") return MONTHS[d.getMonth()] + " " + d.getFullYear();
    return d.getDate() + " " + MONTHS[d.getMonth()] + " " + d.getFullYear();
  }
  function haptic(ms) { if (navigator.vibrate) try { navigator.vibrate(ms); } catch (e) {} }
  function toast(o) { if (window.BOG && BOG.toast) BOG.toast(Object.assign({ host: phone }, o)); }

  /* Brownian bridge from start to end with a few Kraken-like spikes */
  function makeSeries(asset, range, cfg) {
    cfg = cfg || RANGES[range];
    var a = ASSETS[asset], n = cfg.n;
    var end = cfg.end != null ? cfg.end : a.price, t1 = cfg.t1 || NOW, start = cfg.start != null ? cfg.start : end / (1 + a.chg[range] / 100);
    var r = rng(a.seed * 97 + n * 13 + range.length * 7);
    var sigma = a.vol * Math.sqrt(cfg.span / D) * (range === "all" ? 0.35 : 1) / Math.sqrt(n) * 3.2;
    var w = [0];
    for (var i = 1; i < n; i++) {
      var step = gauss(r) * sigma;
      if (r() < 0.05 && i < n * 0.92) step *= 3;  // occasional spike, never right before "now"
      w.push(w[i - 1] + step);
    }
    var pts = [];
    for (i = 0; i < n; i++) {
      var t = i / (n - 1);
      var bridge = w[i] - t * w[n - 1];
      var base = range === "all" ? start * Math.pow(end / start, Math.pow(t, 1.6)) : start + (end - start) * t;
      pts.push({ v: Math.max(base * (1 + bridge), 0.01), t: t1 - cfg.span * (1 - t) });
    }
    pts[0].v = start; pts[n - 1].v = end;
    return pts;
  }

  /* ---------- rolling digits ---------- */
  function setRolling(el, text, dir) {
    var old = el.dataset.text || el.textContent;
    el.dataset.text = text;
    clearTimeout(el._odoT);
    if (!dir || reduceMotion || old.length !== text.length || old === text) { el.classList.remove("odo"); el.textContent = text; return; }
    el.classList.add("odo"); el.dataset.dir = dir;
    var html = "";
    for (var i = 0; i < text.length; i++) {
      if (old[i] === text[i]) html += "<span>" + text[i] + "</span>";
      else html += '<span class="odo__d"><span class="odo__old">' + old[i] + '</span><span class="odo__new">' + text[i] + "</span></span>";
    }
    el.innerHTML = html;
    el._odoT = setTimeout(function () { el.classList.remove("odo"); el.textContent = text; }, 360);
  }
  function tint(el, dir) {
    el.classList.remove("is-tick-up", "is-tick-down");
    void el.offsetWidth;
    el.classList.add(dir === "up" ? "is-tick-up" : "is-tick-down");
    clearTimeout(el._tintT);
    el._tintT = setTimeout(function () { el.classList.remove("is-tick-up", "is-tick-down"); }, 650);
  }

  /* ---------- chart ---------- */
  var NS = "http://www.w3.org/2000/svg";
  function svgEl(tag, attrs, parent) { var e = document.createElementNS(NS, tag); for (var k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; }

  function Chart(root) {
    var self = this;
    this.root = root;
    this.asset = root.dataset.chart;
    this.range = root.querySelector('.kc__range [aria-checked="true"]').dataset.range;
    this.series = {};
    this.box = root.querySelector(".kc__chart");
    this.valueEl = root.querySelector(".kc__value");
    this.changeEl = root.querySelector(".kc__change");
    this.deltaEl = root.querySelector(".kc__delta");
    this.whenEl = root.querySelector(".kc__when");
    this.hiEl = root.querySelector(".kc__hi .kc__hilo-value");
    this.loEl = root.querySelector(".kc__lo .kc__hilo-value");
    this.scrubIdx = -1;
    this.build();
    this.box.tabIndex = 0;
    this.box.setAttribute("role", "img");

    root.querySelectorAll(".kc__range .bog-segment").forEach(function (b) {
      b.addEventListener("click", function () { self.setRange(b.dataset.range); });
    });
    this.cal = root.querySelector(".kc__cal");
    this.cal.addEventListener("click", function () {
      setTimeout(function () { self.cal.setAttribute("aria-pressed", String(self.range === "custom")); }, 0);
      openDateSheet(self, self.cal);
    });
    this.bindScrub();
    window.addEventListener("resize", function () { self.draw(); });
  }
  Chart.prototype.data = function (range) {
    range = range || this.range;
    if (!this.series[range]) this.series[range] = makeSeries(this.asset, range, this.cfg(range));
    return this.series[range];
  };
  Chart.prototype.cfg = function (range) { return range === "custom" ? this.custom : RANGES[range]; };
  /* value at a past moment, read off the longest cached history so a custom range agrees with the others */
  Chart.prototype.valueAt = function (ts) {
    var age = NOW - ts, keys = ["1d", "1w", "1m", "1y", "all"], k = keys[keys.length - 1];
    for (var j = 0; j < keys.length; j++) if (RANGES[keys[j]].span >= age) { k = keys[j]; break; }
    var s = this.data(k), f = (ts - s[0].t) / (s[s.length - 1].t - s[0].t) * (s.length - 1);
    f = Math.max(0, Math.min(s.length - 1, f));
    var a = Math.floor(f), b = Math.min(a + 1, s.length - 1);
    return s[a].v + (s[b].v - s[a].v) * (f - a);
  };
  /* custom range: start date → end date (an end of today stays live) */
  function fmtDay(d, withYear) { return d.getDate() + " " + MONTHS[d.getMonth()] + (withYear ? " " + d.getFullYear() : ""); }
  Chart.prototype.setCustom = function (from, to) {
    var live = to >= NOW - D;                   // end = today → keep ticking up to "now"
    var t1 = live ? NOW : to + D - 60e3;        // a past end date runs to the end of that day
    var span = t1 - from, a = new Date(from), b = new Date(to);
    this.custom = {
      n: Math.max(40, Math.min(200, Math.round(span / D) + 20)), span: span, t1: t1, live: live, from: from, to: to,
      start: this.valueAt(from), end: live ? null : this.valueAt(t1),
      when: live ? fmtDay(a, true) + "-დან" : fmtDay(a, a.getFullYear() !== b.getFullYear()) + " – " + fmtDay(b, true),
      fmt: span <= 2 * D ? "1d" : span <= 10 * D ? "1w" : span <= 400 * D ? "1m" : "all"
    };
    delete this.series.custom;
    if (this.range === "custom") this.range = "_";
    this.setRange("custom");
  };
  Chart.prototype.build = function () {
    var id = "kc" + Math.random().toString(36).slice(2, 7);
    this.id = id;
    var svg = this.svg = svgEl("svg", { "aria-hidden": "true" }, this.box);
    var defs = svgEl("defs", {}, svg);
    var g = svgEl("linearGradient", { id: id + "g", x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    svgEl("stop", { offset: "0", "stop-opacity": ".16", class: "kc__area-stop" }, g);
    svgEl("stop", { offset: "1", "stop-opacity": "0", class: "kc__area-stop" }, g);
    var c1 = svgEl("clipPath", { id: id + "a" }, defs); this.clipNow = svgEl("rect", { x: 0, y: -20, height: 260, width: 9999 }, c1);
    var c2 = svgEl("clipPath", { id: id + "b" }, defs); this.clipPast = svgEl("rect", { x: 9999, y: -20, height: 260, width: 9999 }, c2);
    this.grid = svgEl("g", { class: "kc__grid" }, svg);
    this.area = svgEl("path", { fill: "url(#" + id + "g)", "clip-path": "url(#" + id + "a)" }, svg);
    this.base = svgEl("line", { class: "kc__base" }, svg);
    this.linePast = svgEl("path", { class: "kc__line kc__line--past", "clip-path": "url(#" + id + "b)" }, svg);
    this.line = svgEl("path", { class: "kc__line", "clip-path": "url(#" + id + "a)" }, svg);
    var live = svgEl("g", { class: "kc__live-g" }, svg);
    this.pulse = svgEl("circle", { r: 5, class: "kc__pulse" }, live);
    this.halo = svgEl("circle", { r: 11, class: "kc__halo" }, live);
    this.dot = svgEl("circle", { r: 5, class: "kc__dot" }, live);
    var sg = svgEl("g", { class: "kc__scrub-g" }, svg);
    this.scrubLine = svgEl("line", { class: "kc__scrub", y1: -6, y2: 206 }, sg);
    this.scrubDot = svgEl("circle", { r: 6, class: "kc__scrub-dot" }, sg);
  };
  Chart.prototype.geom = function (pts) {
    var W = this.box.clientWidth || 375, Hh = 200, padR = 64, top = 18, bot = 18;   // padR: room for the price axis
    var mn = Infinity, mx = -Infinity;
    pts.forEach(function (p) { if (p.v < mn) mn = p.v; if (p.v > mx) mx = p.v; });
    var span = (mx - mn) || 1;
    var n = pts.length;
    return {
      W: W, mn: mn, mx: mx, plotW: W - padR,
      x: function (i) { return i * (W - padR) / (n - 1); },
      y: function (v) { return top + (1 - (v - mn) / span) * (Hh - top - bot); },
      idx: function (px) { return Math.max(0, Math.min(n - 1, Math.round(px / (W - padR) * (n - 1)))); }
    };
  };
  Chart.prototype.paths = function (ys, g) {
    var d = "";
    for (var i = 0; i < ys.length; i++) d += (i ? "L" : "M") + g.x(i).toFixed(1) + " " + ys[i].toFixed(1);
    return { line: d, area: d + "L" + g.x(ys.length - 1).toFixed(1) + " 200L0 200Z" };
  };
  Chart.prototype.draw = function (ysOverride, baseY) {
    var pts = this.data(), g = this.geom(pts), self = this;
    this.g = g;
    var ys = ysOverride || pts.map(function (p) { return g.y(p.v); });
    this.ys = ys;
    var p = this.paths(ys, g);
    this.line.setAttribute("d", p.line); this.linePast.setAttribute("d", p.line); this.area.setAttribute("d", p.area);
    var by = ys[ys.length - 1];          // Kraken: dashed line runs level with the current price
    this.base.setAttribute("x1", 0); this.base.setAttribute("x2", g.plotW); this.base.setAttribute("y1", by); this.base.setAttribute("y2", by);
    var lx = g.x(ys.length - 1), ly = ys[ys.length - 1];
    this.drawAxis(g);
    [this.dot, this.pulse, this.halo].forEach(function (c) { c.setAttribute("cx", lx); c.setAttribute("cy", ly); });
    if (this.scrubIdx >= 0) this.placeScrub(this.scrubIdx); else this.setClip(g.W + 20);
    this.hiEl.textContent = money(g.mx) + " $";
    this.loEl.textContent = money(g.mn) + " $";
    this.box.setAttribute("aria-label", this.box.getAttribute("aria-label").split(" · ")[0] + " · მაქს. " + money(g.mx) + " $, მინ. " + money(g.mn) + " $");
  };
  /* price axis (Kraken): 2–4 round levels, dotted guide + label on the right */
  Chart.prototype.drawAxis = function (g) {
    var raw = (g.mx - g.mn) / 4 || 1, mag = Math.pow(10, Math.floor(Math.log10(raw))), r = raw / mag;
    var step = (r < 1.5 ? 1 : r < 2.25 ? 2 : r < 3.5 ? 2.5 : r < 7.5 ? 5 : 10) * mag;
    var dec = step >= 1 ? 0 : step >= 0.1 ? 1 : 2, html = "";
    for (var v = Math.ceil(g.mn / step) * step; v <= g.mx + 1e-9; v += step) {
      var y = g.y(v).toFixed(1);
      if (y < 10 || y > 192) continue;
      html += '<line class="kc__gridline" x1="0" x2="' + (g.plotW + 4) + '" y1="' + y + '" y2="' + y + '"/>' +
              '<text class="kc__axis" x="' + (g.W - 16) + '" y="' + y + '" text-anchor="end" dominant-baseline="central">' +
              v.toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec }) + "</text>";
    }
    this.grid.innerHTML = html;
  };
  Chart.prototype.setClip = function (x) {
    this.clipNow.setAttribute("width", Math.max(0, x + 0.5));
    this.clipPast.setAttribute("x", x);
  };
  Chart.prototype.header = function (v, label, roll) {
    var pts = this.data(), start = pts[0].v;
    var d = v - start, pc = d / start * 100;
    var up = d >= 0;
    var dir = roll ? (roll === true ? (v >= (this._shown || v) ? "up" : "down") : roll) : null;
    setRolling(this.valueEl, money(v), dir);
    this._shown = v;
    this.changeEl.dataset.trend = up ? "positive" : "negative";
    this.root.dataset.trend = up ? "positive" : "negative";
    this.deltaEl.textContent = money(Math.abs(d)) + " $ (" + pct(pc) + ")";
    this.whenEl.textContent = label;
  };
  Chart.prototype.showLive = function (roll) {
    var pts = this.data();
    this.header(pts[pts.length - 1].v, this.cfg(this.range).when, roll);
  };

  Chart.prototype.syncSegments = function () {
    var r = this.range;
    this.root.querySelectorAll(".kc__range .bog-segment").forEach(function (b) { b.setAttribute("aria-checked", String(b.dataset.range === r)); });
  };
  /* timeframe switch: morph old line into the new one */
  Chart.prototype.setRange = function (range) {
    if (range === this.range) return;
    var self = this, oldYs = this.ys.slice(), oldBase = parseFloat(this.base.getAttribute("y1"));
    this.root.querySelectorAll(".kc__range .bog-segment").forEach(function (b) { b.setAttribute("aria-checked", String(b.dataset.range === range)); });
    this.range = range;
    this.cal.setAttribute("aria-pressed", String(range === "custom"));
    if (this.isLive(range)) this.box.removeAttribute("data-past"); else this.box.setAttribute("data-past", "");
    haptic(8);
    var pts = this.data(), g = this.geom(pts);
    var target = pts.map(function (p) { return g.y(p.v); });
    var from = target.map(function (_, i) { var f = i / (target.length - 1) * (oldYs.length - 1), a = Math.floor(f), b = Math.min(a + 1, oldYs.length - 1); return oldYs[a] + (oldYs[b] - oldYs[a]) * (f - a); });
    var toBase = g.y(pts[0].v);
    this.showLive(pts[pts.length - 1].v >= this._shown ? "up" : "down");
    if (reduceMotion) { this.draw(); return; }
    var t0 = performance.now(), dur = 420;
    cancelAnimationFrame(this._raf);
    (function frame(now) {
      var t = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - t, 3);
      var ys = target.map(function (y, i) { return from[i] + (y - from[i]) * e; });
      self.draw(ys, oldBase + (toBase - oldBase) * e);
      if (t < 1) self._raf = requestAnimationFrame(frame); else self.draw();
    })(t0);
  };

  /* scrub */
  Chart.prototype.placeScrub = function (i) {
    var g = this.g, x = g.x(i), y = this.ys[i];
    this.scrubLine.setAttribute("x1", x); this.scrubLine.setAttribute("x2", x);
    this.scrubDot.setAttribute("cx", x); this.scrubDot.setAttribute("cy", y);
    this.setClip(x);
  };
  Chart.prototype.scrubTo = function (i) {
    if (i === this.scrubIdx) return;
    var step = Math.max(1, Math.round(this.ys.length / 40));
    if (this.scrubIdx < 0 || Math.floor(i / step) !== Math.floor(this.scrubIdx / step)) haptic(4);
    this.scrubIdx = i;
    this.box.setAttribute("data-scrubbing", "");
    this.placeScrub(i);
    var p = this.data()[i];
    this.header(p.v, fmtTime(p.t, this.range === "custom" ? this.custom.fmt : this.range), null);
  };
  Chart.prototype.endScrub = function () {
    if (this.scrubIdx < 0) return;
    var shownV = this._shown;
    this.scrubIdx = -1;
    this.box.removeAttribute("data-scrubbing");
    this.setClip(this.g.W + 20);
    var pts = this.data(), live = pts[pts.length - 1].v;
    this.header(live, this.cfg(this.range).when, live >= shownV ? "up" : "down");
    if (this._pendingTick) { this._pendingTick = false; }
  };
  Chart.prototype.bindScrub = function () {
    var self = this, box = this.box, active = null;
    function idxFromEvent(e) { var r = box.getBoundingClientRect(); return self.g.idx(e.clientX - r.left); }
    box.addEventListener("pointerdown", function (e) {
      active = e.pointerId; try { box.setPointerCapture(e.pointerId); } catch (err) {}
      haptic(10);
      self.scrubTo(idxFromEvent(e));
    });
    box.addEventListener("pointermove", function (e) { if (active === e.pointerId) self.scrubTo(idxFromEvent(e)); });
    function end(e) { if (active !== e.pointerId) return; active = null; self.endScrub(); }
    box.addEventListener("pointerup", end);
    box.addEventListener("pointercancel", end);
    box.addEventListener("keydown", function (e) {
      var n = self.ys.length, i = self.scrubIdx < 0 ? n - 1 : self.scrubIdx, big = Math.round(n / 10);
      if (e.key === "ArrowLeft") i -= e.shiftKey ? big : 1;
      else if (e.key === "ArrowRight") i += e.shiftKey ? big : 1;
      else if (e.key === "Escape" || e.key === "Enter") { self.endScrub(); return; }
      else return;
      e.preventDefault();
      self.scrubTo(Math.max(0, Math.min(n - 1, i)));
    });
    box.addEventListener("blur", function () { self.endScrub(); });
  };

  /* live tick: move the last point of every cached range */
  Chart.prototype.isLive = function (r) { return r !== "custom" || (this.custom && this.custom.live); };
  Chart.prototype.pushPrice = function (price) {
    var self = this;
    ASSETS[this.asset].price = price;
    Object.keys(this.series).forEach(function (r) { if (self.isLive(r)) { var s = self.series[r]; s[s.length - 1].v = price; } });
  };
  Chart.prototype.tick = function (price) {
    var prev = ASSETS[this.asset].price;
    this.pushPrice(price);
    if (!this.isLive(this.range)) return;       // a closed past range doesn't move
    if (this.scrubIdx >= 0) { this.draw(); return; }
    this.draw();
    this.showLive(price >= prev ? "up" : "down");
    tint(this.valueEl, price >= prev ? "up" : "down");
  };

  /* ---------- custom date: Bottom Sheet with a day / month / year Wheel Picker ---------- */
  var dateSheet = document.getElementById("date-sheet"), dateChart = null;
  var wDay = document.getElementById("wh-day"), wMon = document.getElementById("wh-month"), wYear = document.getElementById("wh-year");
  // options live in the HTML (bog-ui binds them once); here we only move the selection
  function setWheel(w, sel) {
    w.querySelectorAll(".bog-wheel__option").forEach(function (o, i) { o.setAttribute("aria-selected", String(i === sel)); });
    if (BOG.wheelInit) BOG.wheelInit(w);
  }
  var YEARS = []; for (var y = 2014; y <= 2026; y++) YEARS.push(String(y));
  function selIdx(w) { var o = [].slice.call(w.querySelectorAll(".bog-wheel__option")); return Math.max(0, o.findIndex(function (x) { return x.getAttribute("aria-selected") === "true"; })); }
  function pickedTs() {
    var yr = 2014 + selIdx(wYear), mo = selIdx(wMon), dim = new Date(yr, mo + 1, 0).getDate();
    var day = Math.min(selIdx(wDay) + 1, dim);
    return new Date(yr, mo, day, 0, 0).getTime();
  }
  /* two dates edited by one wheel: the Segmented on top picks which one */
  var TODAY = new Date(2026, 11, 17).getTime();
  var pick = { from: 0, to: 0, edit: "from" }, syncing = false;
  var segFrom = dateSheet.querySelector('.bog-select[data-edit="from"]'), segTo = dateSheet.querySelector('.bog-select[data-edit="to"]');
  function showWheel(ts) {
    var d = new Date(ts);
    syncing = true;
    setWheel(wDay, d.getDate() - 1); setWheel(wMon, d.getMonth()); setWheel(wYear, d.getFullYear() - 2014);
    setTimeout(function () { syncing = false; }, 60);
  }
  function dateHint() {
    segFrom.querySelector(".bog-select__value").textContent = fmtDay(new Date(pick.from), true);
    segTo.querySelector(".bog-select__value").textContent = pick.to >= TODAY ? "დღეს" : fmtDay(new Date(pick.to), true);
    var err = pick.to > TODAY ? "დასრულების თარიღი დღევანდელზე გვიან ვერ იქნება"
            : pick.from >= pick.to ? "საწყისი თარიღი დასრულებამდე უნდა იყოს" : "";
    document.getElementById("date-apply").disabled = !!err;
    document.getElementById("date-hint").textContent = err || "ჩარტი აჩვენებს ცვლილებას ამ პერიოდში";
  }
  [wDay, wMon, wYear].forEach(function (w) {
    w.addEventListener("change", function () { if (syncing) return; pick[pick.edit] = pickedTs(); dateHint(); });
  });
  function setEdit(k) {
    pick.edit = k;
    [segFrom, segTo].forEach(function (el) { el.toggleAttribute("data-open", el.dataset.edit === k); });
  }
  // tapping a Select points the wheel below at that date (no options sheet here)
  [segFrom, segTo].forEach(function (el) {
    el.querySelector(".bog-select__box").addEventListener("click", function (e) {
      e.stopPropagation();
      setEdit(el.dataset.edit);
      showWheel(pick[pick.edit]);
    });
  });
  function openDateSheet(chart, btn) {
    dateChart = chart;
    var c = chart.range === "custom" && chart.custom;
    pick.from = c ? c.from : TODAY - 30 * D;
    pick.to = c ? Math.min(c.to, TODAY) : TODAY;
    setEdit("from");
    dateHint();
    if (BOG.openSheet) BOG.openSheet(dateSheet, btn);
    // move the wheels once the sheet is laid out, otherwise they can't scroll to the selection
    setTimeout(function () { showWheel(pick.from); }, 30);
  }
  document.getElementById("date-apply").addEventListener("click", function () {
    var from = pick.from, to = pick.to;
    BOG.closeSheet(dateSheet);
    if (dateChart) setTimeout(function () { dateChart.setCustom(from, to); }, 180);
  });

  /* ---------- screens ---------- */
  var charts = {};
  document.querySelectorAll(".kc").forEach(function (el) { charts[el.dataset.chart] = new Chart(el); });
  function renderVisible() {
    Object.keys(charts).forEach(function (k) {
      var c = charts[k];
      if (c.box.offsetParent !== null && c.box.clientWidth) { c.draw(); if (c._shown == null) c.showLive(null); }
    });
  }
  renderVisible();

  var portfolio = document.getElementById("portfolio"), stock = document.getElementById("stock");
  function push() {
    stock.hidden = false;
    charts.aapl.draw(); charts.aapl.showLive(null);
    stock.querySelector(".screen__body").scrollTop = 0;
    stock.classList.add("is-push-in"); portfolio.classList.add("is-under-out");
    setTimeout(function () { stock.classList.remove("is-push-in"); portfolio.classList.remove("is-under-out"); portfolio.hidden = true; }, 360);
  }
  function pop() {
    portfolio.hidden = false;
    charts.portfolio.draw();
    stock.classList.add("is-pop-out"); portfolio.classList.add("is-under-in");
    setTimeout(function () { stock.classList.remove("is-pop-out"); portfolio.classList.remove("is-under-in"); stock.hidden = true; }, 300);
  }

  document.addEventListener("click", function (e) {
    var t;
    if ((t = e.target.closest("[data-go]"))) { e.preventDefault(); push(); return; }
    if ((t = e.target.closest("[data-back]"))) { e.preventDefault(); pop(); return; }
    if ((t = e.target.closest("[data-expand]"))) {
      var box = document.getElementById(t.dataset.expand), open = t.getAttribute("aria-expanded") === "true";
      t.setAttribute("aria-expanded", String(!open));
      if (open) box.setAttribute("data-collapsed", ""); else box.removeAttribute("data-collapsed");
      return;
    }
    if ((t = e.target.closest(".fav-btn"))) {
      var on = t.getAttribute("aria-pressed") !== "true";
      t.setAttribute("aria-pressed", String(on));
      t.setAttribute("aria-label", on ? "ფავორიტებიდან ამოღება" : "ფავორიტებში დამატება");
      t.classList.remove("is-pop"); void t.offsetWidth; t.classList.add("is-pop");
      haptic(12);
      toast({ status: on ? "positive" : "neutral", text: on ? "Apple დაემატა ფავორიტებში" : "Apple ამოღებულია ფავორიტებიდან" });
      return;
    }
    if ((t = e.target.closest("[data-share]"))) {
      e.preventDefault();
      var url = location.href.split("#")[0] + "#aapl";
      if (navigator.clipboard) navigator.clipboard.writeText(url).catch(function () {});
      toast({ status: "positive", text: "ბმული დაკოპირდა" });
      return;
    }
    if ((t = e.target.closest(".alert-chips .bog-chip"))) {
      var v = ASSETS.aapl.price * (1 + parseFloat(t.dataset.pct) / 100);
      document.getElementById("alert-price").value = money(v).replace(/,/g, "");
      return;
    }
    if ((t = e.target.closest("#alert-save"))) {
      var val = parseFloat(document.getElementById("alert-price").value);
      if (window.BOG && BOG.closeSheet) BOG.closeSheet(document.getElementById("alert-sheet"));
      toast({ status: "positive", text: "შეგატყობინებთ, როცა Apple " + money(val) + " $-ს მიაღწევს" });
      return;
    }
    if ((t = e.target.closest("[data-toast]"))) { e.preventDefault(); toast({ status: "neutral", text: "ეს ნაბიჯი პროტოტიპში არ შედის" }); }
  });

  /* compact price in the navbar once the big price scrolls away (Kraken) */
  var nav = document.getElementById("stock-nav"), navPrice = nav.querySelector(".nav-price");
  var bigPrice = stock.querySelector(".kc .bog-amount");
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(function (en) {
      if (en[0].isIntersecting) nav.removeAttribute("data-compact"); else nav.setAttribute("data-compact", "");
    }, { root: stock.querySelector(".screen__body"), threshold: 0, rootMargin: "-8px 0px 0px 0px" }).observe(bigPrice);
  }

  /* live data */
  function liveFields(price) {
    navPrice.textContent = money(price) + " $";
    var val = price * SHARES, pl = val - AVG * SHARES, plp = pl / (AVG * SHARES) * 100;
    document.querySelectorAll('[data-live="aapl-value"], [data-live="pos-value"]').forEach(function (el) { el.textContent = money(val) + " $"; });
    document.querySelectorAll('[data-live="pos-pl"]').forEach(function (el) { el.textContent = (pl >= 0 ? "+" : "−") + money(Math.abs(pl)) + " $ (" + pct(plp) + ")"; });
    document.querySelectorAll('[data-live="pre-price"]').forEach(function (el) { el.textContent = money(price) + " $"; });
    var day = charts.aapl.data("1d"), dchg = (price - day[0].v) / day[0].v * 100;
    document.querySelectorAll('[data-live="aapl-chg"]').forEach(function (el) { el.textContent = pct(dchg); el.dataset.trend = dchg >= 0 ? "positive" : "negative"; });
  }
  liveFields(ASSETS.aapl.price);

  var tr = rng(424242);
  setInterval(function () {
    if (document.hidden) return;
    var a = ASSETS.aapl, move = gauss(tr) * 0.0007;
    var p = Math.round(a.price * (1 + move) * 100) / 100;
    if (p === a.price) p = Math.round((a.price + (tr() < 0.5 ? -0.01 : 0.01)) * 100) / 100;
    var prevA = a.price;
    if (!stock.hidden) charts.aapl.tick(p); else charts.aapl.pushPrice(p);
    liveFields(p);
    // portfolio follows Apple's move (Apple is ~73% of it)
    var pa = ASSETS.portfolio, pp = Math.round((pa.price + (p - prevA) * SHARES) * 100) / 100;
    if (!portfolio.hidden) charts.portfolio.tick(pp); else charts.portfolio.pushPrice(pp);
  }, 2400);
})();
