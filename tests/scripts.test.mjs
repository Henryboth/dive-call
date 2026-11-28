import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepOut, buildRows, sunTimes } from '../scripts/update.mjs';
import { planAlerts, alertText, pageLink, localNow } from '../scripts/notify.mjs';

test('stepping out to sea moves the right way and distance', () => {
  const p = stepOut(-34.2313, 18.4763, 100, 3); // Miller's, out to the east
  assert.ok(p.lon > 18.4763 && Math.abs(p.lat + 34.2313) < 0.01);
  const km = Math.hypot((p.lat + 34.2313) * 111.2, (p.lon - 18.4763) * 111.2 * Math.cos(34.23 * Math.PI / 180));
  assert.ok(Math.abs(km - 3) < 0.05, `${km}`);
  const w = stepOut(-33.9604, 18.3732, 270, 2); // Bakoven, out to the west
  assert.ok(w.lon < 18.3732);
});

test('weather and marine hours are joined into rows, incomplete hours dropped', () => {
  const weather = { hourly: { time: ['2026-11-28T00:00', '2026-11-28T01:00', '2026-11-28T02:00'],
    wind_speed_10m: [7.4, 8, 9], wind_direction_10m: [315.6, 300, 290], wind_gusts_10m: [10, 12, 13] },
    daily: { time: ['2026-11-28'], sunrise: ['2026-11-28T05:31'], sunset: ['2026-11-28T19:49'] } };
  const marine = { hourly: { time: ['2026-11-28T00:00', '2026-11-28T01:00', '2026-11-28T02:00'],
    wave_height: [1.234, null, 1.3], wave_direction: [220, 221, 222], wave_period: [8.6, 9, 9], sea_surface_temperature: [16.04, 16, null] } };
  const rows = buildRows(weather, marine);
  assert.deepEqual(rows, [
    { t: '2026-11-28T00:00', wd: 316, w: 7, g: 10, vd: 220, h: 1.23, p: 9, sst: 16 },
    { t: '2026-11-28T02:00', wd: 290, w: 9, g: 13, vd: 222, h: 1.3, p: 9, sst: null }
  ]);
  assert.deepEqual(sunTimes(weather), { '2026-11-28': { rise: '2026-11-28T05:31', set: '2026-11-28T19:49' } });
});

const rules = { alertTiers: ['great', 'exceptional'], callOffTiers: ['fair', 'poor'], lookAheadHours: 48 };
const parts = [
  { key: 'wind', brief: 'NNW 7 kt offshore' }, { key: 'swell', brief: '0.3 m swell' }, { key: 'clarity', brief: 'clean water' }
];
const ratings = (sessions) => ({ spots: [{ id: 'millers', name: "Miller's Point", sessions }] });
const sess = (date, name, from, tier, score) => ({ date, name, from, to: from + 6, tier, score, why: 'Wind is the problem', parts });

test('alert message matches the house style', () => {
  assert.equal(alertText({ name: "Miller's Point" }, sess('2026-11-29', 'Morning', 6, 'exceptional', 90), 'https://x.github.io/dive-call/'),
    "Miller's Point, Sun morning: Exceptional (90). NNW 7 kt offshore, 0.3 m swell, clean water. https://x.github.io/dive-call/");
});

test('alerts once per session, only within 48 hours, only in the future', () => {
  const r = ratings([
    sess('2026-11-28', 'Morning', 6, 'exceptional', 90),   // already started
    sess('2026-11-28', 'Afternoon', 12, 'great', 75),      // alert
    sess('2026-11-29', 'Morning', 6, 'good', 60),          // not good enough
    sess('2026-12-01', 'Morning', 6, 'great', 80)          // more than 48 h away
  ]);
  const a = planAlerts(r, {}, rules, '2026-11-28T10:00', '');
  assert.deepEqual(a.messages.map(m => m.key), ['millers:2026-11-28:Afternoon']);
  const b = planAlerts(r, a.state, rules, '2026-11-28T10:30', '');
  assert.equal(b.messages.length, 0, 'no repeat');
});

test('called off when an alerted session drops to Fair or worse, once', () => {
  const state = { 'millers:2026-11-29:Morning': { tier: 'great', score: 74, alerted: '2026-11-28T04:00' } };
  const good = planAlerts(ratings([sess('2026-11-29', 'Morning', 6, 'good', 60)]), state, rules, '2026-11-28T16:00', '');
  assert.equal(good.messages.length, 0, 'Good is not a call-off');
  const fair = planAlerts(ratings([sess('2026-11-29', 'Morning', 6, 'fair', 45)]), state, rules, '2026-11-28T16:00', '');
  assert.equal(fair.messages.length, 1);
  assert.equal(fair.messages[0].text, "Miller's Point, Sun morning: Called off. Now Fair (45). Wind is the problem.");
  const again = planAlerts(ratings([sess('2026-11-29', 'Morning', 6, 'poor', 30)]), fair.state, rules, '2026-11-28T22:00', '');
  assert.equal(again.messages.length, 0);
});

test('old state is pruned', () => {
  const state = { 'millers:2026-11-20:Morning': { tier: 'great' }, 'millers:2026-11-27:Morning': { tier: 'great' } };
  const { state: next } = planAlerts(ratings([]), state, rules, '2026-11-28T10:00', '');
  assert.deepEqual(Object.keys(next), ['millers:2026-11-27:Morning']);
});

test('page link from settings or the GitHub repo name', () => {
  assert.equal(pageLink({ alerts: { pageUrl: 'https://dive.example/' } }, {}), 'https://dive.example/');
  assert.equal(pageLink({ alerts: {} }, { GITHUB_REPOSITORY: 'Henry/dive-call' }), 'https://henry.github.io/dive-call/');
  assert.equal(pageLink({ alerts: {} }, {}), '');
});

test('local time is Cape Town time', () => {
  assert.equal(localNow(new Date('2026-11-28T22:30:00Z')), '2026-11-29T00:30');
});
