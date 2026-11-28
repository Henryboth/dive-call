import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../worker/index.js';

// In-memory stand-in for Cloudflare KV
function fakeKV() {
  const m = new Map();
  return {
    m,
    async get(k) { return m.has(k) ? m.get(k).value : null; },
    async put(k, value, o = {}) { m.set(k, { value, metadata: o.metadata ?? null }); },
    async delete(k) { m.delete(k); },
    async list() { return { keys: [...m].map(([name, v]) => ({ name, metadata: v.metadata })), list_complete: true }; }
  };
}
const ORIGIN = 'https://henryboth.github.io';
const env = () => ({ SUBS: fakeKV(), ADMIN_TOKEN: 'secret-token', ALLOWED_ORIGIN: ORIGIN, MAX_SUBSCRIPTIONS: '2' });
const sub = n => ({ endpoint: `https://fcm.googleapis.com/fcm/send/device${n}`, keys: { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' } });
const post = (path, body, origin = ORIGIN) => new Request(`https://w.example${path}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify(body)
});
const admin = (method, path, token = 'secret-token') => new Request(`https://w.example${path}`, { method, headers: { Authorization: `Bearer ${token}` } });

test('subscribe, list, unsubscribe', async () => {
  const e = env();
  const r = await handle(post('/subscribe', { subscription: sub(1) }), e);
  assert.equal(r.status, 201);
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  assert.equal((await handle(post('/subscribe', { subscription: sub(1) }), e)).status, 200, 'resubscribing is fine');
  const list = await (await handle(admin('GET', '/subscriptions'), e)).json();
  assert.equal(list.length, 1);
  assert.equal(list[0].endpoint, sub(1).endpoint);
  assert.match(list[0].id, /^[0-9a-f]{64}$/);
  await handle(post('/unsubscribe', { endpoint: sub(1).endpoint }), e);
  assert.equal(e.SUBS.m.size, 0);
});

test('admin delete removes a dead phone', async () => {
  const e = env();
  const { id } = await (await handle(post('/subscribe', { subscription: sub(1) }), e)).json();
  assert.equal((await handle(admin('DELETE', `/subscriptions/${id}`), e)).status, 200);
  assert.equal(e.SUBS.m.size, 0);
});

test('rejects strangers and junk', async () => {
  const e = env();
  assert.equal((await handle(post('/subscribe', { subscription: sub(1) }, 'https://evil.example'), e)).status, 403);
  assert.equal((await handle(post('/subscribe', { subscription: sub(1) }, null), e)).status, 403);
  assert.equal((await handle(post('/subscribe', { subscription: { ...sub(1), endpoint: 'https://evil.example/x' } }), e)).status, 400);
  assert.equal((await handle(post('/subscribe', { subscription: { endpoint: sub(1).endpoint, keys: { p256dh: '<x>', auth: 'y' } } }), e)).status, 400);
  assert.equal((await handle(admin('GET', '/subscriptions', 'wrong'), e)).status, 401);
  assert.equal((await handle(new Request('https://w.example/subscriptions'), e)).status, 401);
  assert.equal(e.SUBS.m.size, 0);
});

test('caps the number of phones', async () => {
  const e = env();
  assert.equal((await handle(post('/subscribe', { subscription: sub(1) }), e)).status, 201);
  assert.equal((await handle(post('/subscribe', { subscription: sub(2) }), e)).status, 201);
  assert.equal((await handle(post('/subscribe', { subscription: sub(3) }), e)).status, 507);
});

test('CORS preflight', async () => {
  const r = await handle(new Request('https://w.example/subscribe', { method: 'OPTIONS', headers: { Origin: ORIGIN } }), env());
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('Access-Control-Allow-Methods'), 'POST, OPTIONS');
});
