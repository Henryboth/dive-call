#!/usr/bin/env node
// Alerts for Great/Exceptional sessions in the next 48 hours, plus "Called off" if an alerted
// session drops to Fair or worse. Remembers what it sent in state/notified.json.
//
// Sends through whichever channels are set up (either, both, or none):
//   Phone push:  PUSH_API, PUSH_ADMIN_TOKEN, VAPID_PRIVATE_KEY  (set by scripts/push-setup.mjs)
//   Telegram:    TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID
//
//   node scripts/notify.mjs             normal run
//   node scripts/notify.mjs --dry-run   print what would be sent, send nothing, save nothing
//   node scripts/notify.mjs --test      send one test alert through every channel that's set up
//   node scripts/notify.mjs --find-chat list the Telegram chats the bot has seen
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { sendPush } from '../lib/webpush.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TZ = 'Africa/Johannesburg';
const HOUR = 3600e3;
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const TIER_NAME = { poor: 'Poor', fair: 'Fair', good: 'Good', great: 'Great', exceptional: 'Exceptional' };
const ms = t => Date.parse(t.slice(0, 16) + ':00Z'); // local times compared as if UTC
const hh = n => String(n).padStart(2, '0');

// Cape Town local time as "YYYY-MM-DDTHH:MM"
export function localNow(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(now).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

const dayName = d => DAY[new Date(d + 'T12:00:00Z').getUTCDay()];
const when = (spot, s) => `${spot.name}, ${dayName(s.date)} ${s.name.toLowerCase()}`;

// Each alert has a short title and body (phone notification) and a one-line text (Telegram)
export function alertMessage(spot, s) {
  const b = Object.fromEntries(s.parts.map(p => [p.key, p.brief]));
  const title = `${when(spot, s)}: ${TIER_NAME[s.tier]} (${s.score})`;
  const body = `${b.wind}, ${b.swell}, ${b.clarity}.`;
  return { title, body };
}
export function callOffMessage(spot, s) {
  return { title: `${when(spot, s)}: Called off`, body: `Now ${TIER_NAME[s.tier]} (${s.score}). ${s.why}.` };
}
const lineFor = (m, link) => `${m.title}. ${m.body}` + (link ? ` ${link}` : '');
export const alertText = (spot, s, link) => lineFor(alertMessage(spot, s), link);
export const callOffText = (spot, s, link) => lineFor(callOffMessage(spot, s), link);

// Pure: decide what to send. Returns messages plus the state to save once they're sent.
export function planAlerts(ratings, state, rules, nowKey, link) {
  const next = structuredClone(state || {});
  const now = ms(nowKey);
  const out = [];
  for (const spot of ratings.spots) {
    for (const s of spot.sessions) {
      const key = `${spot.id}:${s.date}:${s.name}`;
      const start = ms(`${s.date}T${hh(s.from)}:00`);
      if (start <= now || start - now > rules.lookAheadHours * HOUR) continue;
      const prev = next[key];
      let m = null;
      if (!prev && rules.alertTiers.includes(s.tier)) {
        m = { kind: 'alert', ...alertMessage(spot, s) };
        next[key] = { tier: s.tier, score: s.score, alerted: nowKey };
      } else if (prev && !prev.calledOff && rules.callOffTiers.includes(s.tier)) {
        m = { kind: 'calloff', ...callOffMessage(spot, s) };
        next[key] = { ...prev, calledOff: nowKey, tier: s.tier, score: s.score };
      }
      if (m) out.push({ key, start, ...m, text: lineFor(m, link), url: link + (link ? `#${spot.id}` : '') });
    }
  }
  // Forget sessions more than three days old so the file stays small
  const cutoff = new Date(now - 3 * 24 * HOUR).toISOString().slice(0, 10);
  for (const k of Object.keys(next)) if (k.split(':')[1] < cutoff) delete next[k];
  out.sort((a, b) => a.start - b.start);
  return { messages: out, state: next };
}

export function pageLink(settings, env = process.env) {
  if (settings.alerts?.pageUrl) return settings.alerts.pageUrl;
  if (env.PAGE_URL) return env.PAGE_URL;
  if (env.GITHUB_REPOSITORY) {
    const [owner, repo] = env.GITHUB_REPOSITORY.split('/');
    return repo.toLowerCase() === `${owner.toLowerCase()}.github.io`
      ? `https://${owner.toLowerCase()}.github.io/` : `https://${owner.toLowerCase()}.github.io/${repo}/`;
  }
  return '';
}

async function telegram(token, method, body) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}),
    signal: AbortSignal.timeout(20000)
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) throw new Error(`Telegram ${method} failed: ${data.description || res.status}`);
  return data.result;
}

// Channels that are set up. Each has send(message) -> throws if it couldn't deliver at all.
async function channels(env, link) {
  const list = [];
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    list.push({ name: 'Telegram', send: m => telegram(env.TELEGRAM_BOT_TOKEN, 'sendMessage', {
      chat_id: env.TELEGRAM_CHAT_ID, text: m.text, disable_web_page_preview: true }) });
  }
  if (env.PUSH_API && env.PUSH_ADMIN_TOKEN && env.VAPID_PRIVATE_KEY) {
    const cfg = JSON.parse(await readFile(path.join(ROOT, 'web/push-config.json'), 'utf8'));
    const vapid = { publicKey: cfg.vapidPublicKey, privateKey: env.VAPID_PRIVATE_KEY.trim() };
    const base = env.PUSH_API.replace(/\/$/, '');
    const auth = { Authorization: `Bearer ${env.PUSH_ADMIN_TOKEN}` };
    let subs = null;
    list.push({ name: 'Phone push', send: async m => {
      if (!subs) {
        const res = await fetch(`${base}/subscriptions`, { headers: auth, signal: AbortSignal.timeout(20000) });
        if (!res.ok) throw new Error(`Push subscription list failed: HTTP ${res.status}`);
        subs = await res.json();
      }
      let sent = 0, failed = 0;
      for (const sub of [...subs]) {
        const r = await sendPush(sub, { title: m.title, body: m.body, url: m.url || link, tag: m.key }, vapid, link || 'https://github.com/')
          .catch(e => ({ ok: false, status: e.message }));
        if (r.ok) sent++;
        else if (r.gone) {
          await fetch(`${base}/subscriptions/${sub.id}`, { method: 'DELETE', headers: auth }).catch(() => {});
          subs = subs.filter(x => x.id !== sub.id);
        } else { failed++; console.warn(`Push to one phone failed: ${r.status}`); }
      }
      return `${sent} phone${sent === 1 ? '' : 's'}` + (failed ? `, ${failed} failed` : '');
    } });
  }
  return list;
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const read = async f => JSON.parse(await readFile(path.join(ROOT, f), 'utf8'));
  const settings = await read('settings.json');
  const env = process.env;
  const link = pageLink(settings);

  if (args.has('--find-chat')) {
    if (!env.TELEGRAM_BOT_TOKEN) return console.log('Set TELEGRAM_BOT_TOKEN first.');
    const updates = await telegram(env.TELEGRAM_BOT_TOKEN, 'getUpdates');
    const chats = new Map();
    for (const u of updates) {
      const c = (u.message || u.my_chat_member || u.channel_post || u.edited_message)?.chat;
      if (c) chats.set(c.id, `${c.title || c.username || c.first_name} (${c.type})`);
    }
    if (!chats.size) return console.log('No chats yet. Send a message in the group (after adding the bot), then run this again.');
    for (const [id, name] of chats) console.log(`${id}  ${name}`);
    return;
  }

  const chans = args.has('--dry-run') ? [] : await channels(env, link);

  if (args.has('--test')) {
    if (!chans.length) return console.log('No alert channels are set up, nothing to test.');
    const m = { key: 'test', title: 'Dive Call test alert', body: 'Alerts are working. You’ll hear from us when a spot looks Great or better.', url: link };
    m.text = lineFor(m, link);
    for (const c of chans) {
      try { console.log(`${c.name}: test sent${await c.send(m).then(r => typeof r === 'string' ? ` to ${r}` : '')}`); }
      catch (e) { console.error(`${c.name}: ${e.message}`); process.exitCode = 1; }
    }
    return;
  }

  const ratings = await read('web/data/ratings.json');
  const state = await read('state/notified.json').catch(() => ({}));
  const { messages, state: next } = planAlerts(ratings, state, settings.alerts, localNow(), link);

  if (args.has('--dry-run')) {
    console.log(messages.length ? messages.map(m => m.text).join('\n') : 'Nothing to send.');
    return;
  }
  if (!chans.length) {
    console.log(`No alert channels set up, skipping (${messages.length} would have been sent).`);
    return;
  }
  // Save state after each alert that got through somewhere, so a failure doesn't cause repeats or gaps
  const saved = structuredClone(state);
  for (const m of messages) {
    let delivered = false;
    for (const c of chans) {
      try { const r = await c.send(m); delivered = true; console.log(`${c.name}${typeof r === 'string' ? ` (${r})` : ''}: ${m.text}`); }
      catch (e) { console.error(`${c.name} failed: ${e.message}`); }
    }
    if (delivered) saved[m.key] = next[m.key];
  }
  for (const k of Object.keys(saved)) if (!(k in next)) delete saved[k];
  await mkdir(path.join(ROOT, 'state'), { recursive: true });
  await writeFile(path.join(ROOT, 'state/notified.json'), JSON.stringify(saved, null, 2) + '\n');
  if (!messages.length) console.log('Nothing new to send.');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch(e => { console.error(e.message); process.exit(1); });
}
