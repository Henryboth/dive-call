#!/usr/bin/env node
// Fetches the Open-Meteo forecast for every spot in spots.json, scores it and writes
// web/data/ratings.json (what the page shows) and web/data/raw.json (for debugging).
// Node 20+, no dependencies. Run: node scripts/update.mjs
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const Score = require('../lib/score.js');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TZ = 'Africa/Johannesburg';
const WEATHER = 'https://api.open-meteo.com/v1/forecast';
const MARINE = 'https://marine-api.open-meteo.com/v1/marine';
const STEPS_KM = [2, 3, 4, 5]; // how far out to sea to try when the marine grid is null at the coast

const readJson = async f => JSON.parse(await readFile(path.join(ROOT, f), 'utf8'));
const writeJson = async (f, v, pretty = true) => {
  await mkdir(path.dirname(path.join(ROOT, f)), { recursive: true });
  await writeFile(path.join(ROOT, f), JSON.stringify(v, null, pretty ? 2 : 0) + '\n');
};
const round = (v, dp = 0) => v == null ? null : Math.round(v * 10 ** dp) / 10 ** dp;

async function getJson(url, tries = 3) {
  for (let n = 1; ; n++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      return await res.json();
    } catch (e) {
      if (n >= tries) throw new Error(`${url}\n  ${e.message}`);
      await new Promise(r => setTimeout(r, 2000 * n));
    }
  }
}

const query = (base, lat, lon, extra) => `${base}?` + new URLSearchParams({
  latitude: lat.toFixed(4), longitude: lon.toFixed(4), timezone: TZ, past_days: '1', forecast_days: '5', ...extra
});

// Point `km` kilometres from (lat, lon) along compass bearing `deg`
export function stepOut(lat, lon, deg, km) {
  const R = 6371, d = km / R, b = deg * Math.PI / 180;
  const p1 = lat * Math.PI / 180, l1 = lon * Math.PI / 180;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return { lat: round(p2 * 180 / Math.PI, 4), lon: round(l2 * 180 / Math.PI, 4) };
}

const share = arr => arr.length ? arr.filter(v => v != null).length / arr.length : 0;

// Try the coast first, then step out to sea along the "coast faces" bearing until the marine grid has data
async function fetchMarine(spot) {
  const tried = [];
  const candidates = [];
  if (spot.marine) candidates.push({ ...spot.marine });
  candidates.push({ lat: spot.lat, lon: spot.lon, offsetKm: 0 });
  for (const km of STEPS_KM) candidates.push({ ...stepOut(spot.lat, spot.lon, spot.facing, km), offsetKm: km });
  let fallback = null;
  for (const c of candidates) {
    if (tried.some(t => t.lat === c.lat && t.lon === c.lon)) continue;
    tried.push(c);
    const data = await getJson(query(MARINE, c.lat, c.lon, {
      hourly: 'wave_height,wave_direction,wave_period,sea_surface_temperature'
    }));
    const waves = share(data.hourly.wave_height), sst = share(data.hourly.sea_surface_temperature);
    if (waves >= 0.8 && sst >= 0.8) return { point: c, data };
    if (waves >= 0.8 && !fallback) fallback = { point: c, data };
  }
  if (fallback) return fallback;
  throw new Error(`No marine data for ${spot.name} at the coast or up to ${STEPS_KM.at(-1)} km out`);
}

// Join weather and marine hours into the prototype row shape (t, wd, w, g, vd, h, p) plus sst
export function buildRows(weather, marine) {
  const m = new Map(marine.hourly.time.map((t, i) => [t, i]));
  const rows = [];
  weather.hourly.time.forEach((t, i) => {
    const j = m.get(t);
    if (j == null) return;
    const H = weather.hourly, M = marine.hourly;
    const row = {
      t,
      wd: round(H.wind_direction_10m[i]), w: round(H.wind_speed_10m[i]), g: round(H.wind_gusts_10m[i]),
      vd: round(M.wave_direction[j]), h: round(M.wave_height[j], 2), p: round(M.wave_period[j]),
      sst: round(M.sea_surface_temperature[j], 1)
    };
    if (['wd', 'w', 'g', 'vd', 'h', 'p'].some(k => row[k] == null)) return; // incomplete hour, skip it
    rows.push(row);
  });
  return rows;
}

export function sunTimes(weather) {
  const out = {};
  (weather.daily?.time || []).forEach((d, i) => { out[d] = { rise: weather.daily.sunrise[i], set: weather.daily.sunset[i] }; });
  return out;
}

// Cape Town "YYYY-MM-DD" for a Date
export function localDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

// Compact, page-ready version of a rateSpot() result
export function packSpot(spot, res, fromDate) {
  return {
    id: spot.id, name: spot.name, area: spot.area, note: spot.note || '', warning: spot.warning || '',
    facing: spot.facing, marine: spot.marine || null, sun: spot.sun,
    slots: res.slots.filter(x => x.r.t.slice(0, 10) >= fromDate).map(x => ({
      t: x.r.t, score: x.score, tier: x.tier.key, day: x.day, sst: x.sst, cold: x.cold,
      parts: x.parts.map(p => Math.round(p.score)), text: x.parts.map(p => p.text)
    })),
    sessions: res.sessions.filter(s => s.date >= fromDate).map(s => ({
      date: s.date, name: s.name, from: s.from, to: s.to, start: s.start, end: s.end,
      score: s.score, tier: s.tier.key, why: s.why, best: { t: s.best.r.t, score: s.best.score, sst: s.best.sst },
      parts: s.parts.map(p => ({ key: p.key, label: p.label, score: p.score, text: p.text, brief: p.brief }))
    }))
  };
}

async function main() {
  const cfg = await readJson('spots.json');
  const settings = await readJson('settings.json');
  const now = new Date();
  const today = localDate(now);
  const raw = { generated: now.toISOString(), spots: [] };
  const out = [];
  let spotsChanged = false;

  for (const spot of cfg.spots) {
    process.stdout.write(`${spot.name}: `);
    const weather = await getJson(query(WEATHER, spot.lat, spot.lon, {
      hourly: 'wind_speed_10m,wind_direction_10m,wind_gusts_10m', daily: 'sunrise,sunset', wind_speed_unit: 'kn'
    }));
    const { point, data: marine } = await fetchMarine(spot);
    const used = { lat: point.lat, lon: point.lon, offsetKm: point.offsetKm };
    if (JSON.stringify(spot.marine) !== JSON.stringify(used)) { spot.marine = used; spotsChanged = true; }
    const rows = buildRows(weather, marine);
    if (rows.length < 24) throw new Error(`Only ${rows.length} usable hours for ${spot.name}`);
    const sun = sunTimes(weather);
    const res = Score.rateSpot({ ...spot, rows, sun }, settings);
    out.push(packSpot({ ...spot, sun }, res, today));
    raw.spots.push({
      id: spot.id, weatherGrid: { lat: weather.latitude, lon: weather.longitude },
      marineAsked: used, marineGrid: { lat: marine.latitude, lon: marine.longitude }, sun, rows
    });
    console.log(`${rows.length} hours, marine point ${used.offsetKm ? used.offsetKm + ' km out' : 'at the coast'}, ` +
      `${res.sessions.filter(s => s.date >= today).length} sessions`);
  }

  const times = out.flatMap(s => s.slots.map(x => x.t)).sort();
  const ratings = {
    generated: now.toISOString(),
    source: 'Open-Meteo (weather and marine models), hourly',
    range: { from: times[0], to: times.at(-1) },
    staleAfterHours: settings.staleAfterHours ?? 12,
    tiers: Score.makeTiers(settings.tiers).map(({ key, name, min }) => ({ key, name, min })),
    spots: out
  };
  await writeJson('web/data/ratings.json', ratings, false);
  await writeJson('web/data/raw.json', raw, false);
  if (spotsChanged) await writeJson('spots.json', cfg);

  console.log(`\nWrote web/data/ratings.json (${ratings.range.from} to ${ratings.range.to})`);
  for (const s of out) {
    console.log(`\n${s.name}`);
    for (const se of s.sessions) console.log(`  ${se.date} ${se.name.padEnd(9)} ${String(se.score).padStart(3)}  ${se.tier.padEnd(11)} ${se.why}`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch(e => { console.error('\nUpdate failed:', e.message); process.exit(1); });
}
