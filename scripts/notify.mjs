#!/usr/bin/env node
// Sends Telegram alerts for Great/Exceptional sessions in the next 48 hours, and a "Called off"
// message if an alerted session drops to Fair or worse. Remembers what it sent in state/notified.json.
//
//   node scripts/notify.mjs             normal run (needs TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID)
//   node scripts/notify.mjs --dry-run   print what would be sent, send nothing, save nothing
//   node scripts/notify.mjs --test      send one test message to the group
//   node scripts/notify.mjs --find-chat list the chats the bot has seen, to get TELEGRAM_CHAT_ID
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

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

export function alertText(spot, s, link) {
  const b = Object.fromEntries(s.parts.map(p => [p.key, p.brief]));
  return `${when(spot, s)}: ${TIER_NAME[s.tier]} (${s.score}). ${b.wind}, ${b.swell}, ${b.clarity}.` + (link ? ` ${link}` : '');
}
export function callOffText(spot, s, link) {
  return `${when(spot, s)}: Called off. Now ${TIER_NAME[s.tier]} (${s.score}). ${s.why}.` + (link ? ` ${link}` : '');
}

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
      if (!prev && rules.alertTiers.includes(s.tier)) {
        out.push({ key, kind: 'alert', start, text: alertText(spot, s, link) });
        next[key] = { tier: s.tier, score: s.score, alerted: nowKey };
      } else if (prev && !prev.calledOff && rules.callOffTiers.includes(s.tier)) {
        out.push({ key, kind: 'calloff', start, text: callOffText(spot, s, link) });
        next[key] = { ...prev, calledOff: nowKey, tier: s.tier, score: s.score };
      }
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

async function main() {
  const args = new Set(process.argv.slice(2));
  const read = async f => JSON.parse(await readFile(path.join(ROOT, f), 'utf8'));
  const settings = await read('settings.json');
  const token = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
  const link = pageLink(settings);

  if (args.has('--find-chat')) {
    if (!token) return console.log('Set TELEGRAM_BOT_TOKEN first.');
    const updates = await telegram(token, 'getUpdates');
    const chats = new Map();
    for (const u of updates) {
      const c = (u.message || u.my_chat_member || u.channel_post || u.edited_message)?.chat;
      if (c) chats.set(c.id, `${c.title || c.username || c.first_name} (${c.type})`);
    }
    if (!chats.size) return console.log('No chats yet. Send a message in the group (after adding the bot), then run this again.');
    for (const [id, name] of chats) console.log(`${id}  ${name}`);
    return;
  }

  if (args.has('--test')) {
    if (!token || !chat) return console.log('Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID first.');
    await telegram(token, 'sendMessage', { chat_id: chat, text: `Dive Call test message. Alerts will arrive here.${link ? ' ' + link : ''}`, disable_web_page_preview: true });
    return console.log('Test message sent.');
  }

  const ratings = await read('web/data/ratings.json');
  const state = await read('state/notified.json').catch(() => ({}));
  const { messages, state: next } = planAlerts(ratings, state, settings.alerts, localNow(), link);

  if (args.has('--dry-run')) {
    console.log(messages.length ? messages.map(m => m.text).join('\n') : 'Nothing to send.');
    return;
  }
  if (!token || !chat) {
    console.log(`Telegram secrets not set, skipping alerts (${messages.length} would have been sent).`);
    return;
  }
  // Save state after each successful send, so a failure halfway doesn't cause repeats or gaps
  const saved = structuredClone(state);
  for (const m of messages) {
    await telegram(token, 'sendMessage', { chat_id: chat, text: m.text, disable_web_page_preview: true });
    saved[m.key] = next[m.key];
    console.log('Sent:', m.text);
  }
  for (const k of Object.keys(saved)) if (!(k in next)) delete saved[k];
  await mkdir(path.join(ROOT, 'state'), { recursive: true });
  await writeFile(path.join(ROOT, 'state/notified.json'), JSON.stringify(saved, null, 2) + '\n');
  if (!messages.length) console.log('Nothing new to send.');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch(e => { console.error(e.message); process.exit(1); });
}
