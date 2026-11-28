#!/usr/bin/env node
// One-time setup for phone alerts. Run it in a terminal from the dive-call folder:
//
//   node scripts/push-setup.mjs
//
// It will:
//   1. sign you in to Cloudflare (opens your browser, first time only)
//   2. create the storage and the small subscription service on Cloudflare's free plan
//   3. make the signing keys and save them as GitHub secrets (you never see or copy them)
//   4. write web/push-config.json so the page shows "Turn on alerts"
//
// Safe to run again: it reuses the keys in .secrets/push.json (never committed).
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync, mkdtempSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { makeVapidKeys } from '../lib/webpush.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKER = path.join(ROOT, 'worker');
const SECRETS = path.join(ROOT, '.secrets/push.json');
const TOML = path.join(WORKER, 'wrangler.toml');
const WRANGLER = ['--yes', 'wrangler@4'];
const NAME = 'dive-call-push';

const step = s => console.log(`\n== ${s}`);
const die = s => { console.error(`\n${s}`); process.exit(1); };
function run(cmd, args, { cwd = ROOT, input, show = false } = {}) {
  const r = spawnSync(cmd, args, { cwd, input, encoding: 'utf8', stdio: [input == null ? 'inherit' : 'pipe', show ? 'inherit' : 'pipe', show ? 'inherit' : 'pipe'] });
  if (r.error) die(`Couldn't run ${cmd}: ${r.error.message}`);
  return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}` };
}
const wrangler = (args, opts) => run('npx', [...WRANGLER, ...args], { cwd: WORKER, ...opts });

// Run a command in a real terminal (so its prompts work) and keep a copy of what it printed
function runRecorded(cmd, args, cwd) {
  if (process.platform !== 'darwin') return { ok: run(cmd, args, { cwd, show: true }).ok, out: '' };
  const log = path.join(mkdtempSync(path.join(os.tmpdir(), 'divecall-')), 'out.txt');
  const r = spawnSync('script', ['-q', log, cmd, ...args], { cwd, stdio: 'inherit' });
  const out = existsSync(log) ? readFileSync(log, 'utf8') : '';
  rmSync(path.dirname(log), { recursive: true, force: true });
  return { ok: r.status === 0, out };
}

async function ask(q) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const a = await rl.question(q); rl.close(); return a.trim();
}

async function main() {
  step('Checking GitHub');
  if (!run('gh', ['auth', 'status']).ok) die('Sign in to GitHub first: gh auth login');
  const repo = JSON.parse(run('gh', ['repo', 'view', '--json', 'owner,name']).out);
  const owner = repo.owner.login.toLowerCase();
  const origin = `https://${owner}.github.io`;
  console.log(`Repo ${repo.owner.login}/${repo.name}, page at ${origin}/${repo.name}/`);

  step('Signing in to Cloudflare');
  if (/not authenticated|not logged in/i.test(wrangler(['whoami']).out)) {
    console.log('Your browser will open. Log in to Cloudflare (or create a free account) and click Allow.');
    if (!wrangler(['login'], { show: true }).ok) die('Cloudflare login did not finish. Run this script again.');
  }
  console.log('Signed in.');

  step('Keys');
  let secrets;
  if (existsSync(SECRETS)) { secrets = JSON.parse(readFileSync(SECRETS, 'utf8')); console.log('Reusing the keys in .secrets/push.json'); }
  else {
    secrets = { vapid: makeVapidKeys(), adminToken: randomBytes(32).toString('base64url') };
    mkdirSync(path.dirname(SECRETS), { recursive: true });
    writeFileSync(SECRETS, JSON.stringify(secrets, null, 2) + '\n', { mode: 0o600 });
    console.log('Made new keys and saved them to .secrets/push.json (kept out of git).');
  }

  step('Storage for subscriptions');
  let kvId = existsSync(TOML) ? (readFileSync(TOML, 'utf8').match(/^id\s*=\s*"([0-9a-f]{32})"/m) || [])[1] : null;
  if (kvId) console.log(`Using the existing store (${kvId}).`);
  else {
    const r = wrangler(['kv', 'namespace', 'create', 'SUBS']);
    kvId = (r.out.match(/"?id"?\s*[:=]\s*"([0-9a-f]{32})"/) || [])[1];
    if (!kvId) {
      const list = wrangler(['kv', 'namespace', 'list']);
      try { kvId = JSON.parse(list.out.slice(list.out.indexOf('['))).find(n => /SUBS/.test(n.title))?.id; } catch {}
    }
    if (!kvId) die(`Couldn't create the store. Cloudflare said:\n${r.out}`);
    console.log(`Created the store (${kvId}).`);
  }
  writeFileSync(TOML, `# Cloudflare Worker for Dive Call phone alerts. Written by scripts/push-setup.mjs.
name = "${NAME}"
main = "index.js"
compatibility_date = "2025-06-01"
workers_dev = true

[[kv_namespaces]]
binding = "SUBS"
id = "${kvId}"

[vars]
ALLOWED_ORIGIN = "${origin}"
MAX_SUBSCRIPTIONS = "300"
`);

  step('Deploying the subscription service');
  console.log('If Cloudflare asks you to pick a workers.dev subdomain, any name is fine.');
  const dep = runRecorded('npx', [...WRANGLER, 'deploy'], WORKER);
  if (!dep.ok) die('Deploy failed. Fix the problem above and run this script again.');
  // The worker's own address starts with its name; don't pick up the bare account subdomain
  let api = (dep.out.match(new RegExp(`https://${NAME}\\.[a-z0-9-]+\\.workers\\.dev`, 'i')) || [])[0];
  while (!api) {
    const a = await ask(`Paste the https://${NAME}.….workers.dev address shown above: `);
    if (new RegExp(`^https://${NAME}\\.[a-z0-9-]+\\.workers\\.dev/?$`, 'i').test(a)) api = a.replace(/\/$/, '');
  }
  console.log(`Service at ${api}`);
  if (!wrangler(['secret', 'put', 'ADMIN_TOKEN'], { input: secrets.adminToken }).ok) die('Could not set the service password on Cloudflare.');

  step('Checking it answers');
  let alive = false;
  for (let i = 0; i < 10 && !alive; i++) {
    alive = await fetch(api + '/').then(r => r.text()).then(t => t.includes('Dive Call')).catch(() => false);
    if (!alive) await new Promise(r => setTimeout(r, 3000));
  }
  const listed = alive && await fetch(api + '/subscriptions', { headers: { Authorization: `Bearer ${secrets.adminToken}` } }).then(r => r.ok).catch(() => false);
  console.log(alive ? (listed ? 'Service is up and the password works.' : 'Service is up (password not live yet, give it a minute).') : 'Service not answering yet. New workers.dev addresses can take a few minutes.');

  step('Saving secrets to GitHub');
  for (const [name, value] of [['VAPID_PRIVATE_KEY', secrets.vapid.privateKey], ['PUSH_ADMIN_TOKEN', secrets.adminToken]]) {
    if (!run('gh', ['secret', 'set', name], { input: value }).ok) die(`Could not save ${name} to GitHub.`);
    console.log(`Saved ${name}`);
  }
  if (!run('gh', ['variable', 'set', 'PUSH_API', '--body', api]).ok) die('Could not save PUSH_API to GitHub.');
  console.log('Saved PUSH_API');

  step('Page config');
  writeFileSync(path.join(ROOT, 'web/push-config.json'), JSON.stringify({ api, vapidPublicKey: secrets.vapid.publicKey }, null, 2) + '\n');
  console.log('Wrote web/push-config.json');

  console.log(`\nAll set. Commit and push so the page shows "Turn on alerts":
  git add worker/wrangler.toml web/push-config.json && git commit -m "Turn on phone alerts" && git push`);
}

main().catch(e => die(e.stack || e.message));
