/* Dive call scoring. Works in the browser (window.DiveScore) and in node (module.exports). */
(function (root) {
  const TIERS = [
    { key: 'poor', name: 'Poor', min: 0 },
    { key: 'fair', name: 'Fair', min: 40 },
    { key: 'good', name: 'Good', min: 55 },
    { key: 'great', name: 'Great', min: 70 },
    { key: 'exceptional', name: 'Exceptional', min: 88 }
  ];
  const DIRS = ['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rad = d => d * Math.PI / 180;
  const diff = (a, b) => { const d = Math.abs(((a - b) % 360 + 360) % 360); return d > 180 ? 360 - d : d; };
  const dirName = d => DIRS[Math.round(((d % 360) + 360) % 360 / 22.5) % 16];
  const tierOf = s => { let t = TIERS[0]; for (const x of TIERS) if (s >= x.min) t = x; return t; };
  // Exceptional only when nothing is holding it back
  const gate = (score, worst) => {
    let t = tierOf(score);
    if (t.key === 'exceptional' && worst < 80) t = TIERS[3];
    return t;
  };
  const hourOf = r => +r.t.slice(11, 13);
  const isDay = r => { const h = hourOf(r); return h >= 5 && h <= 18; };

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
  // Clarity proxy from the 24 h before the slot: onshore wind and big swell stir it up, offshore cleans it
  function clarity(spot, rows, i) {
    const prev = rows.slice(Math.max(0, i - 8), i);
    if (prev.length < 3) return { score: 65, onshore: 0, offshore: 0, maxSwell: 0, thin: true };
    let on = 0, off = 0, maxS = 0;
    for (const p of prev) {
      const c = Math.cos(rad(rel(spot, p)));
      if (c > 0) on += p.w * c; else off += p.w * -c;
      maxS = Math.max(maxS, effSwell(spot, p));
    }
    on /= prev.length; off /= prev.length;
    let s = 86 - on * 5 - Math.max(0, maxS - 1.1) * 25 + (off > 4 ? 4 : 0);
    return { score: clamp(s, 0, 100), onshore: on, offshore: off, maxSwell: maxS, thin: false };
  }

  function rateSlot(spot, rows, i) {
    const r = rows[i];
    const w = windScore(spot, r), s = swellScore(spot, r), c = clarity(spot, rows, i);
    const weighted = 0.4 * w + 0.35 * s + 0.25 * c.score;
    const score = Math.round(Math.min(weighted, Math.min(w, s, c.score) + 28));
    const tier = gate(score, Math.min(w, s, c.score));
    const x = rel(spot, r), eff = effSwell(spot, r);
    const parts = [
      { key: 'wind', label: 'Wind', score: w,
        text: r.w <= 4 ? `${dirName(r.wd)} ${r.w} kt, barely a breath` : `${dirName(r.wd)} ${r.w} kt, ${relWord(x)}` + (r.g - r.w >= 6 ? `, gusting ${r.g}` : '') },
      { key: 'swell', label: 'Swell', score: s,
        text: `About ${eff.toFixed(1)} m at the spot` + (Math.abs(eff - r.h) > 0.25 ? ` (${r.h.toFixed(1)} m offshore)` : '') + `, ${r.p} s` },
      { key: 'clarity', label: 'Clarity', score: c.score, text: clarityText(spot, c) }
    ];
    return { r, i, score, tier, parts, day: isDay(r) };
  }

  function clarityText(spot, c) {
    if (c.thin) return 'Not enough history in this forecast to judge';
    if (c.onshore > 6) return `Onshore wind over the last day (avg ${c.onshore.toFixed(0)} kt), expect it stirred up`;
    if (c.onshore > 3.5) return 'Light onshore breeze over the last day, may be a little stirred';
    if (c.maxSwell > 1.6) return `Swell up to ${c.maxSwell.toFixed(1)} m in the last day, likely some milkiness`;
    if (c.offshore > 4) return spot.facing === 270 && c.offshore > 8
      ? 'Steady offshore wind: clean, but probably upwelling and cold'
      : 'Offshore wind over the last day has been cleaning it up';
    return 'Settled over the last day, no big stir-up';
  }

  function verdict(parts) {
    const worst = parts.slice().sort((a, b) => a.score - b.score)[0];
    if (worst.score >= 72) return 'Nothing major holding it back';
    if (worst.score >= 60) return `Decent all round, ${worst.label.toLowerCase()} is the weak spot`;
    const why = { wind: 'Wind is the problem', swell: 'Swell is the problem', clarity: 'Visibility is the worry' };
    return why[worst.key];
  }

  const SESSIONS = [{ name: 'Morning', hours: [5, 8, 11] }, { name: 'Afternoon', hours: [14, 17] }];

  function rateSpot(spot) {
    const slots = spot.rows.map((_, i) => rateSlot(spot, spot.rows, i));
    const days = [...new Set(spot.rows.map(r => r.t.slice(0, 10)))];
    const sessions = [];
    for (const d of days) for (const se of SESSIONS) {
      const ss = slots.filter(x => x.r.t.slice(0, 10) === d && se.hours.includes(hourOf(x.r)));
      if (!ss.length) continue;
      const score = Math.round(ss.reduce((a, x) => a + x.score, 0) / ss.length);
      const best = ss.slice().sort((a, b) => b.score - a.score)[0];
      const parts = ['wind', 'swell', 'clarity'].map((k, j) => ({
        ...best.parts[j], score: Math.round(ss.reduce((a, x) => a + x.parts[j].score, 0) / ss.length)
      }));
      sessions.push({ date: d, name: se.name, start: ss[0].r.t, end: ss[ss.length - 1].r.t,
        score, tier: gate(score, Math.min(...parts.map(p => p.score))), best, parts, why: verdict(parts) });
    }
    return { spot, slots, sessions };
  }

  const api = { TIERS, rateSpot, tierOf, dirName, hourOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.DiveScore = api;
})(this);
