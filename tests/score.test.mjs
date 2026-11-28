import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const S = require('../lib/score.js');
const Proto = require('../prototype/score.js');
const protoData = require('../prototype/data.json');

const spot = (facing, shelter = 1) => ({ facing, shelter });
// n hourly rows starting at `start`, all with the same conditions unless overridden
const hourly = (n, base, start = '2026-11-28T00:00', each = () => ({})) => Array.from({ length: n }, (_, i) => {
  const t = new Date(Date.parse(start + ':00Z') + i * 3600e3).toISOString().slice(0, 16);
  return { t, wd: 300, w: 5, g: 6, vd: 220, h: 1, p: 9, sst: 16, ...base, ...each(i) };
});

test('angle difference is the short way round', () => {
  assert.equal(S.diff(350, 10), 20);
  assert.equal(S.diff(10, 350), 20);
  assert.equal(S.diff(0, 180), 180);
  assert.equal(S.diff(-90, 270), 0);
  assert.equal(S.diff(725, 5), 0);
  assert.equal(S.diff(100, 280), 180);
});

test('compass names', () => {
  assert.equal(S.dirName(0), 'N');
  assert.equal(S.dirName(359), 'N');
  assert.equal(S.dirName(337.5), 'NNW');
  assert.equal(S.dirName(135), 'SE');
  assert.equal(S.dirName(287), 'WNW');
  assert.equal(S.dirName(-45), 'NW');
});

test('onshore / offshore relative to the coast', () => {
  const millers = spot(100), bakoven = spot(270);
  assert.equal(S.relWord(S.rel(millers, { wd: 135 })), 'onshore');   // SE into False Bay
  assert.equal(S.relWord(S.rel(millers, { wd: 315 })), 'offshore');  // NW
  assert.equal(S.relWord(S.rel(millers, { wd: 270 })), 'offshore');  // W
  assert.equal(S.relWord(S.rel(bakoven, { wd: 135 })), 'offshore');  // SE on the Atlantic side
  assert.equal(S.relWord(S.rel(bakoven, { wd: 270 })), 'onshore');
  assert.equal(S.relWord(S.rel(bakoven, { wd: 0 })), 'cross-shore');
});

test('swell is cut by shelter and by facing away from it', () => {
  assert.equal(S.effSwell(spot(220, 1), { h: 2, vd: 220 }), 2);
  assert.ok(Math.abs(S.effSwell(spot(40, 1), { h: 2, vd: 220 }) - 0.7) < 1e-9);
  assert.ok(Math.abs(S.effSwell(spot(220, 0.5), { h: 2, vd: 220 }) - 1) < 1e-9);
});

test('tier thresholds', () => {
  const name = s => S.tierOf(s).key;
  assert.equal(name(0), 'poor');
  assert.equal(name(39), 'poor');
  assert.equal(name(40), 'fair');
  assert.equal(name(55), 'good');
  assert.equal(name(70), 'great');
  assert.equal(name(87), 'great');
  assert.equal(name(88), 'exceptional');
});

test('Exceptional needs every component at 80 or more', () => {
  assert.equal(S.gate(95, 79).key, 'great');
  assert.equal(S.gate(95, 80).key, 'exceptional');
  assert.equal(S.gate(72, 10).key, 'great');
  const strict = S.makeTiers({ exceptional: 92, exceptionalMinComponent: 90 });
  assert.equal(S.gate(91, 95, strict).key, 'great');
  assert.equal(S.gate(93, 89, strict).key, 'great');
  assert.equal(S.gate(93, 90, strict).key, 'exceptional');
});

test('clarity looks back 24 hours by time, not by row count', () => {
  const h = hourly(30, {});
  assert.equal(S.lookBack(h, 29).length, 24);
  assert.equal(S.lookBack(h, 29)[0].t, '2026-11-28T05:00');
  const three = h.filter((_, i) => i % 3 === 0); // 3-hourly
  assert.equal(S.lookBack(three, 9).length, 8);
  assert.equal(S.lookBack(three, 1).length, 1);
});

test('same results as the prototype on the prototype data', () => {
  for (const sp of protoData.spots) {
    const a = Proto.rateSpot(sp).slots, b = S.rateSpot(sp).slots;
    assert.equal(a.length, b.length);
    a.forEach((x, i) => {
      assert.equal(b[i].score, x.score, `${sp.id} ${x.r.t}`);
      assert.equal(b[i].tier.key, x.tier.key, `${sp.id} ${x.r.t}`);
      x.parts.forEach((p, j) => assert.equal(b[i].parts[j].score, p.score));
    });
  }
});

test('known cases from the prototype data', () => {
  const byId = Object.fromEntries(protoData.spots.map(s => [s.id, S.rateSpot(s)]));
  const slot = (id, t) => byId[id].slots.find(x => x.r.t === t);
  const m = slot('millers', '2026-11-28T08:00');
  assert.equal(m.parts[0].text, 'WNW 7 kt, offshore');
  assert.equal(m.parts[1].text, 'About 0.3 m at the spot (1.5 m offshore), 8 s');
  assert.ok(m.parts[1].score >= 95, 'Miller\'s is sheltered from the SW swell');
  // The first rows have no history, so clarity can't be judged
  assert.equal(slot('millers', '2026-11-28T02:00').parts[2].text, 'Not enough history in this forecast to judge');
  // Betty's Bay faces the swell head on, so it always rates worse on swell than Miller's
  for (const x of byId.bettys.slots) assert.ok(x.parts[1].score <= slot('millers', x.r.t).parts[1].score);
});

test('cold water adds an upwelling note to clarity', () => {
  const cold = S.rateSpot({ ...spot(270, 0.85), rows: hourly(30, { sst: 12.4 }) });
  assert.match(cold.slots[29].parts[2].text, /Cold, likely upwelling \(12\.4 °C\)/);
  assert.match(cold.slots[29].parts[2].brief, /cold upwelling/);

  const drop = S.rateSpot({ ...spot(270, 0.85), rows: hourly(30, {}, undefined, i => ({ sst: i < 10 ? 17 : 14.8 })) });
  assert.match(drop.slots[29].parts[2].text, /Cold, likely upwelling \(14\.8 °C, down 2\.2 °C in a day\)/);

  const warm = S.rateSpot({ ...spot(270, 0.85), rows: hourly(30, {}, undefined, i => ({ sst: 17 - i * 0.05 })) });
  assert.doesNotMatch(warm.slots[29].parts[2].text, /upwelling/);
  // The note doesn't change the score
  assert.equal(cold.slots[29].score, S.rateSpot({ ...spot(270, 0.85), rows: hourly(30, { sst: 16 }) }).slots[29].score);
});

test('hourly sessions use settings hours and skip the dark', () => {
  const rows = hourly(48, {});
  const sun = { '2026-11-28': { rise: '2026-11-28T07:40', set: '2026-11-28T17:50' } };
  const res = S.rateSpot({ ...spot(100, 0.6), rows, sun });
  const morning = res.sessions.find(s => s.date === '2026-11-28' && s.name === 'Morning');
  assert.equal(morning.start, '2026-11-28T08:00'); // 06:00 and 07:00 are before sunrise
  assert.equal(morning.end, '2026-11-28T11:00');
  const aft = res.sessions.find(s => s.date === '2026-11-28' && s.name === 'Afternoon');
  assert.equal(aft.end, '2026-11-28T17:00');
  const custom = S.rateSpot({ ...spot(100), rows }, { sessions: [{ name: 'Dawn', from: 5, to: 9 }] });
  assert.deepEqual(custom.sessions.map(s => s.name), ['Dawn', 'Dawn']);
});

test('wind can be shown in km/h without changing the scores', () => {
  assert.equal(S.speed(7, 'kmh'), '13 km/h');
  assert.equal(S.speed(7, 'kt'), '7 kt');
  assert.equal(S.speed(21, 'kmh', false), '39');
  const sp = protoData.spots[0];
  const kt = S.rateSpot(sp), kmh = S.rateSpot(sp, { windUnit: 'kmh' });
  const t = x => x.slots.find(s => s.r.t === '2026-11-28T08:00');
  assert.equal(t(kmh).parts[0].text, 'WNW 13 km/h, offshore');
  assert.equal(t(kmh).parts[0].brief, 'WNW 13 km/h offshore');
  assert.deepEqual(kmh.slots.map(x => x.score), kt.slots.map(x => x.score));
  const gusty = S.rateSpot({ facing: 100, shelter: 0.6, rows: hourly(30, { w: 12, g: 21, wd: 135 }) }, { windUnit: 'kmh' });
  assert.equal(gusty.slots[29].parts[0].text, 'SE 22 km/h, onshore, gusting 39');
  assert.match(gusty.slots[29].parts[2].text, /avg 18 km\/h/);
});
