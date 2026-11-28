/* Dive call scoring. Works in the browser (window.DiveScore) and in node (module.exports).
   Based on prototype/score.js. Changes: hourly rows, clarity looks back 24 hours by time,
   water temperature notes, configurable sessions and tiers, sunrise/sunset aware daylight. */
(function (root) {
  const DEFAULTS = {
    tiers: { fair: 40, good: 55, great: 70, exceptional: 88, exceptionalMinComponent: 80 },
    sessions: [{ name: 'Morning', from: 6, to: 12 }, { name: 'Afternoon', from: 12, to: 18 }],
    water: { coldBelowC: 13, dropInDayC: 2 },
    windUnit: 'kt' // 'kt' or 'kmh'. Only changes the words; scoring always works in knots.
  };
  const HOUR = 3600e3;
  const DIRS = ['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rad = d => d * Math.PI / 180;
  // Smallest angle between two compass bearings, 0 to 180
  const diff = (a, b) => { const d = Math.abs(((a - b) % 360 + 360) % 360); return d > 180 ? 360 - d : d; };
  const dirName = d => DIRS[Math.round(((d % 360) + 360) % 360 / 22.5) % 16];
  // Forecast times are Cape Town local time with no offset ("2026-11-28T05:00"). Compare them as if UTC.
  const ms = t => Date.parse(t.slice(0, 16) + ':00Z');
  const hourOf = r => +r.t.slice(11, 13);
  const minsOf = t => +t.slice(11, 13) * 60 + +t.slice(14, 16);
  // Wind speeds are stored in knots; this writes them in the chosen unit
  const speed = (kt, unit, withUnit = true) => {
    const v = unit === 'kmh' ? Math.round(kt * 1.852) : Math.round(kt);
    return withUnit ? `${v} ${unit === 'kmh' ? 'km/h' : 'kt'}` : String(v);
  };

  function makeTiers(cfg) {
    const t = { ...DEFAULTS.tiers, ...(cfg || {}) };
    return [
      { key: 'poor', name: 'Poor', min: 0 },
      { key: 'fair', name: 'Fair', min: t.fair },
      { key: 'good', name: 'Good', min: t.good },
      { key: 'great', name: 'Great', min: t.great },
      { key: 'exceptional', name: 'Exceptional', min: t.exceptional, minComponent: t.exceptionalMinComponent }
    ];
  }
  const TIERS = makeTiers();
  const tierOf = (s, tiers = TIERS) => { let t = tiers[0]; for (const x of tiers) if (s >= x.min) t = x; return t; };
  // Exceptional only when nothing is holding it back
  const gate = (score, worst, tiers = TIERS) => {
    let t = tierOf(score, tiers);
    if (t.key === 'exceptional' && worst < t.minComponent) t = tiers[3];
    return t;
  };

  // Daylight: the middle of the hour falls between sunrise and sunset. Without sun times, 05:00 to 18:59.
  function isDay(r, sun) {
    const s = sun && sun[r.t.slice(0, 10)];
    if (!s) { const h = hourOf(r); return h >= 5 && h <= 18; }
    const mid = hourOf(r) * 60 + 30;
    return mid >= minsOf(s.rise) && mid <= minsOf(s.set);
  }

  // rel: 0 = wind blowing straight onto the shore, 180 = straight offshore
  const rel = (spot, r) => diff(r.wd, spot.facing);
  const relWord = x => x >= 115 ? 'offshore' : x > 55 ? 'cross-shore' : 'onshore';
  const effSwell = (spot, r) => {
    const exposure = 0.35 + 0.65 * Math.max(0, Math.cos(rad(diff(r.vd, spot.facing))));
    return r.h * spot.shelter * exposure;
  };

  function windScore(spot, r) {
    const x = rel(spot, r);
    const k = 1 - 0.5 * (x / 180);
    const gustExtra = Math.max(0, r.g - r.w - 5) * 0.5;
    let s = 100 - Math.max(0, r.w * k + gustExtra - 3) * 9;
    if (r.w > 10) s -= (r.w - 10) * 3;
    if (r.w > 15) s -= (r.w - 15) * 4;
    return clamp(s, 0, 100);
  }
  function swellScore(spot, r) {
    const hp = effSwell(spot, r) * Math.sqrt(r.p / 9);
    return clamp(100 - Math.max(0, hp - 0.5) * 55, 0, 100);
  }

  // Rows in the 24 hours before row i (by time, so it works for hourly or 3-hourly data)
  function lookBack(rows, i) {
    const t0 = ms(rows[i].t), out = [];
    for (let j = i - 1; j >= 0; j--) {
      const dt = t0 - ms(rows[j].t);
      if (dt > 24 * HOUR) break;
      if (dt > 0) out.unshift(rows[j]);
    }
    return out;
  }

  // Water temperature: very cold, or a sharp drop over the last day, usually means upwelling
  function waterCheck(rows, i, prev, water) {
    const now = rows[i].sst;
    if (now == null) return { sst: null, cold: false };
    const temps = prev.map(p => p.sst).filter(v => v != null);
    const peak = temps.length ? Math.max(...temps) : now;
    const drop = peak - now;
    const cold = now < water.coldBelowC || drop >= water.dropInDayC;
    return { sst: now, drop, cold };
  }

  // Clarity proxy from the 24 h before the slot: onshore wind and big swell stir it up, offshore cleans it
  function clarity(spot, rows, i, water) {
    const prev = lookBack(rows, i);
    const wt = waterCheck(rows, i, prev, water);
    if (!prev.length || ms(rows[i].t) - ms(prev[0].t) < 9 * HOUR)
      return { score: 65, onshore: 0, offshore: 0, maxSwell: 0, thin: true, ...wt };
    let on = 0, off = 0, maxS = 0;
    for (const p of prev) {
      const c = Math.cos(rad(rel(spot, p)));
      if (c > 0) on += p.w * c; else off += p.w * -c;
      maxS = Math.max(maxS, effSwell(spot, p));
    }
    on /= prev.length; off /= prev.length;
    const s = 86 - on * 5 - Math.max(0, maxS - 1.1) * 25 + (off > 4 ? 4 : 0);
    return { score: clamp(s, 0, 100), onshore: on, offshore: off, maxSwell: maxS, thin: false, ...wt };
  }

  function clarityText(c, unit) {
    let t;
    if (c.thin) t = 'Not enough history in this forecast to judge';
    else if (c.onshore > 6) t = `Onshore wind over the last day (avg ${speed(c.onshore, unit)}), expect it stirred up`;
    else if (c.onshore > 3.5) t = 'Light onshore breeze over the last day, may be a little stirred';
    else if (c.maxSwell > 1.6) t = `Swell up to ${c.maxSwell.toFixed(1)} m in the last day, likely some milkiness`;
    else if (c.offshore > 8) t = 'Steady offshore wind over the last day, should be clean';
    else if (c.offshore > 4) t = 'Offshore wind over the last day has been cleaning it up';
    else t = 'Settled over the last day, no big stir-up';
    if (c.cold) t += `. Cold, likely upwelling (${c.sst.toFixed(1)} °C` + (c.drop >= 1 ? `, down ${c.drop.toFixed(1)} °C in a day)` : ')');
    return t;
  }
  function clarityBrief(c) {
    const base = c.thin ? 'visibility unknown' : c.score >= 75 ? 'clean water' : c.score >= 60 ? 'fair visibility' : 'stirred up';
    return c.cold ? `${base}, cold upwelling` : base;
  }

  function rateSlot(spot, rows, i, o) {
    const r = rows[i];
    const w = windScore(spot, r), s = swellScore(spot, r), c = clarity(spot, rows, i, o.water);
    const weighted = 0.4 * w + 0.35 * s + 0.25 * c.score;
    const worst = Math.min(w, s, c.score);
    const score = Math.round(Math.min(weighted, worst + 28));
    const tier = gate(score, worst, o.tiers);
    const x = rel(spot, r), eff = effSwell(spot, r), u = o.windUnit;
    const ws = `${dirName(r.wd)} ${speed(r.w, u)}`;
    const parts = [
      { key: 'wind', label: 'Wind', score: w,
        text: r.w <= 4 ? `${ws}, barely a breath` : `${ws}, ${relWord(x)}` + (r.g - r.w >= 6 ? `, gusting ${speed(r.g, u, false)}` : ''),
        brief: r.w <= 4 ? `${ws}, calm` : `${ws} ${relWord(x)}` },
      { key: 'swell', label: 'Swell', score: s,
        text: `About ${eff.toFixed(1)} m at the spot` + (Math.abs(eff - r.h) > 0.25 ? ` (${r.h.toFixed(1)} m offshore)` : '') + `, ${r.p} s`,
        brief: `${eff.toFixed(1)} m swell` },
      { key: 'clarity', label: 'Clarity', score: c.score, text: clarityText(c, u), brief: clarityBrief(c) }
    ];
    return { r, i, score, tier, parts, day: isDay(r, spot.sun), sst: c.sst, cold: c.cold };
  }

  function verdict(parts) {
    const worst = parts.slice().sort((a, b) => a.score - b.score)[0];
    if (worst.score >= 72) return 'Nothing major holding it back';
    if (worst.score >= 60) return `Decent all round, ${worst.label.toLowerCase()} is the weak spot`;
    const why = { wind: 'Wind is the problem', swell: 'Swell is the problem', clarity: 'Visibility is the worry' };
    return why[worst.key];
  }

  // spot: { facing, shelter, rows, sun? }. opts: { tiers, sessions, water } from settings.json
  function rateSpot(spot, opts = {}) {
    const o = {
      tiers: makeTiers(opts.tiers),
      sessions: opts.sessions || DEFAULTS.sessions,
      water: { ...DEFAULTS.water, ...(opts.water || {}) },
      windUnit: opts.windUnit || DEFAULTS.windUnit
    };
    const slots = spot.rows.map((_, i) => rateSlot(spot, spot.rows, i, o));
    const days = [...new Set(spot.rows.map(r => r.t.slice(0, 10)))];
    const sessions = [];
    for (const d of days) for (const se of o.sessions) {
      const ss = slots.filter(x => x.day && x.r.t.slice(0, 10) === d && hourOf(x.r) >= se.from && hourOf(x.r) < se.to);
      if (!ss.length) continue;
      const score = Math.round(ss.reduce((a, x) => a + x.score, 0) / ss.length);
      const best = ss.slice().sort((a, b) => b.score - a.score)[0];
      const parts = ['wind', 'swell', 'clarity'].map((k, j) => ({
        ...best.parts[j], score: Math.round(ss.reduce((a, x) => a + x.parts[j].score, 0) / ss.length)
      }));
      sessions.push({ date: d, name: se.name, from: se.from, to: se.to, start: ss[0].r.t, end: ss[ss.length - 1].r.t,
        score, tier: gate(score, Math.min(...parts.map(p => p.score)), o.tiers), best, parts, why: verdict(parts) });
    }
    return { spot, slots, sessions, tiers: o.tiers };
  }

  const api = { speed, TIERS, makeTiers, rateSpot, tierOf, gate, dirName, hourOf, diff, rel, relWord, effSwell, lookBack, isDay, ms };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.DiveScore = api;
})(this);
