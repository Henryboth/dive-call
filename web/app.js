/* Dive Call page. Reads data/ratings.json (written by scripts/update.mjs) and draws it. */
{
const $ = s => document.querySelector(s);
const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const col = key => `var(--${key})`;
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const HOUR = 3600e3;
const pad = n => String(n).padStart(2, '0');
const hh = t => t.slice(11, 13);
// Forecast times are Cape Town local with no offset; compare everything as if it were UTC
const ms = t => Date.parse(t.slice(0, 16) + ':00Z');
const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Johannesburg', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const localNow = () => { const p = Object.fromEntries(fmt.formatToParts(new Date()).map(x => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; };
const dayName = d => DAY[new Date(d + 'T12:00:00Z').getUTCDay()];

let data = null, tiers = {}, selected = null, now = 0, today = '';

const relDay = d => d === today ? 'Today' : dayName(d);
const slotPast = t => ms(t) + HOUR <= now;
const sessPast = s => ms(`${s.date}T${pad(s.to)}:00`) <= now;
const sessStarted = s => ms(`${s.date}T${pad(s.from)}:00`) <= now;
const tierName = k => tiers[k]?.name || k;

function ago(iso) {
  const h = (Date.now() - Date.parse(iso)) / HOUR;
  if (h < 1) { const m = Math.max(0, Math.round(h * 60)); return m <= 1 ? 'just now' : `${m} minutes ago`; }
  if (h < 36) { const r = Math.round(h); return `${r} hour${r === 1 ? '' : 's'} ago`; }
  return `${Math.round(h / 24)} days ago`;
}

function freshness() {
  if (!data) return;
  const hours = (Date.now() - Date.parse(data.generated)) / HOUR;
  const offline = navigator.onLine === false ? ' · offline' : '';
  $('#upd').textContent = `Updated ${ago(data.generated)}${offline}`;
  const st = $('#stale');
  const limit = data.staleAfterHours || 12;
  if (hours > limit) {
    st.hidden = false;
    st.textContent = `This forecast is ${ago(data.generated).replace(' ago', '')} old. The automatic refresh may have stopped, so treat these ratings with care.`;
  } else st.hidden = true;
}

function readout(el, x) {
  const sst = x.sst != null ? ` · Water ${x.sst.toFixed(1)} °C` : '';
  el.innerHTML = `<b>${esc(relDay(x.t.slice(0, 10)))} ${esc(hh(x.t))}:00</b> · <span style="color:${col(x.tier)};font-weight:800">${esc(tierName(x.tier))} ${x.score}</span>` +
    `${x.day ? '' : ' <span style="color:var(--mute)">(dark)</span>'}${esc(sst)}<br>` + x.text.map(esc).join(' · ');
}

function spotWater(spot, day) {
  const slots = spot.slots.filter(x => x.t.slice(0, 10) === day && x.sst != null);
  const pick = slots.find(x => !slotPast(x.t) && x.day) || slots.find(x => x.day) || slots[0];
  if (!pick) return '';
  return ` · <span class="${pick.cold ? 'cold' : ''}">Water <b>${pick.sst.toFixed(1)} °C</b>${pick.cold ? ', cold' : ''}</span>`;
}

function renderSpot(spot) {
  const slots = spot.slots.filter(x => x.t.slice(0, 10) === selected);
  const sessions = spot.sessions.filter(s => s.date === selected);
  const open = sessions.find(s => !sessPast(s));
  const el = document.createElement('section');
  el.className = 'spot'; el.id = spot.id;
  el.innerHTML = `
    <h2 class="wide">${esc(spot.name)}</h2>
    <div class="area">${esc(spot.area)}${spotWater(spot, selected)}</div>
    <div class="strip" role="group" aria-label="Hourly ratings for ${esc(relDay(selected))}">${slots.map((x, i) =>
      `<button type="button" data-i="${i}" aria-label="${esc(hh(x.t))}:00 ${esc(tierName(x.tier))} ${x.score}" class="${x.day ? '' : 'night'} ${slotPast(x.t) ? 'past' : ''}" style="height:${Math.max(8, x.score)}%;background:${col(x.tier)}"></button>`).join('')}</div>
    <div class="hours" aria-hidden="true"><span>00</span><span>06</span><span>12</span><span>18</span></div>
    <div class="readout" aria-live="polite"></div>
    ${spot.warning ? `<p class="warning">${esc(spot.warning)}</p>` : ''}
    <ul class="sess">${sessions.length ? sessions.map(s => `
      <li class="${sessPast(s) ? 'past-s' : ''}"><details ${s === open ? 'open' : ''}>
        <summary>
          <span class="when">${esc(relDay(s.date))} ${esc(s.name.toLowerCase())}<small>${pad(s.from)}:00 to ${pad(s.to)}:00${sessPast(s) ? ' · gone' : sessStarted(s) ? ' · on now' : ''}</small></span>
          <span class="tier" style="color:${col(s.tier)}">${esc(tierName(s.tier))}<small>${s.score}/100</small></span>
          <span class="why">${esc(s.why)}</span>
        </summary>
        <div class="parts">${s.parts.map(p => `
          <div class="part"><span>${esc(p.label)}</span><span class="meter"><i style="width:${p.score}%;background:${col(tierFor(p.score))}"></i></span><span class="num">${p.score}</span><p>${esc(p.text)}</p></div>`).join('')}
        </div>
      </details></li>`).join('') : '<li class="empty">No daylight sessions in the forecast for this day.</li>'}</ul>
    ${spot.note ? `<p class="note">${esc(spot.note)}</p>` : ''}`;
  const ro = el.querySelector('.readout');
  const btns = [...el.querySelectorAll('.strip button')];
  const pick = i => { btns.forEach(b => b.setAttribute('aria-pressed', b.dataset.i == i)); readout(ro, slots[i]); };
  btns.forEach(b => { b.addEventListener('click', () => pick(+b.dataset.i)); b.addEventListener('mouseenter', () => pick(+b.dataset.i)); });
  let first = slots.findIndex(x => x.day && !slotPast(x.t));
  if (first < 0) first = slots.findIndex(x => x.day);
  if (slots.length) pick(first < 0 ? 0 : first);
  else ro.textContent = 'No forecast for this day.';
  return el;
}

function tierFor(score) {
  let t = data.tiers[0];
  for (const x of data.tiers) if (score >= x.min) t = x;
  return t.key;
}

function renderTabs(days) {
  const order = data.tiers.map(t => t.key);
  $('#tabs').innerHTML = days.map(d => {
    const best = data.spots.flatMap(s => s.sessions.filter(x => x.date === d))
      .sort((a, b) => order.indexOf(b.tier) - order.indexOf(a.tier) || b.score - a.score)[0];
    const [, m, dd] = d.split('-');
    return `<button type="button" role="tab" id="tab-${d}" aria-selected="${d === selected}" data-day="${d}">
      <b>${esc(relDay(d))}</b>${+dd} ${MON[+m - 1]}${best ? `<i style="background:${col(best.tier)}" title="Best: ${esc(tierName(best.tier))}"></i>` : ''}</button>`;
  }).join('');
  $('#tabs').querySelectorAll('button').forEach(b => b.addEventListener('click', () => { selected = b.dataset.day; draw(); }));
}

function renderHeader(days) {
  const upcoming = data.spots.flatMap(spot => spot.sessions.filter(s => !sessPast(s)).map(s => ({ s, spot })));
  const best = upcoming.slice().sort((a, b) => b.s.score - a.s.score || a.s.start.localeCompare(b.s.start))[0];
  $('#src').textContent = `Data: ${data.source}. Runs out after ${dayName(days.at(-1))} night.`;
  if (!best) {
    $('#head').textContent = 'This forecast has run out';
    $('#pill').innerHTML = ''; $('#quick').innerHTML = '';
    $('#lede').textContent = 'Every window in it has passed. It should refresh on its own within a few hours.';
    return;
  }
  const b = best.s;
  $('#head').textContent = `${best.spot.name}, ${b.date === today ? 'today' : relDay(b.date)} ${b.name.toLowerCase()}`;
  $('#pill').innerHTML = `<span class="pill"><i style="background:${col(b.tier)}"></i>${esc(tierName(b.tier))} · ${b.score}/100</span>`;
  $('#lede').textContent = `${b.why}. ${b.parts.map(p => p.text).join('. ')}.`;
  $('#quick').innerHTML = data.spots.map(spot => {
    const s = spot.sessions.find(x => !sessPast(x));
    if (!s) return '';
    const good = ['good', 'great', 'exceptional'].includes(s.tier);
    return `<button type="button" data-go="${esc(spot.id)}" data-day="${s.date}"><small>${esc(spot.name)} · next up</small><strong style="color:#fff">${esc(relDay(s.date))} ${esc(s.name.toLowerCase())}: </strong><strong style="color:${good ? '#9fe3cf' : '#e8d7a6'}">${esc(tierName(s.tier))}</strong></button>`;
  }).join('');
  document.querySelectorAll('[data-go]').forEach(x => x.addEventListener('click', () => {
    selected = x.dataset.day; draw();
    document.getElementById(x.dataset.go).scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }));
}

function draw() {
  const nowKey = localNow();
  now = ms(nowKey); today = nowKey.slice(0, 10);
  const days = [...new Set(data.spots.flatMap(s => s.slots.map(x => x.t.slice(0, 10))))].sort();
  if (!days.includes(selected)) {
    // Start on today, unless today's sessions are all over
    const live = days.find(d => d >= today && data.spots.some(s => s.sessions.some(x => x.date === d && !sessPast(x))));
    selected = live || days.find(d => d >= today) || days.at(-1);
  }
  renderTabs(days);
  renderHeader(days);
  const box = $('#spots'); box.innerHTML = '';
  data.spots.forEach(s => box.appendChild(renderSpot(s)));
  freshness();
}

async function load() {
  try {
    const res = await fetch('data/ratings.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(res.status);
    const next = await res.json();
    if (data && next.generated === data.generated) { draw(); return; }
    data = next;
    tiers = Object.fromEntries(data.tiers.map(t => [t.key, t]));
    $('#scale').innerHTML = data.tiers.map(t => `<span style="background:${col(t.key)}">${esc(t.name)}</span>`).join('');
    draw();
  } catch (e) {
    if (data) { draw(); return; }
    $('#head').textContent = 'Couldn’t load the forecast';
    $('#upd').textContent = navigator.onLine === false ? 'Offline' : '';
    $('#lede').textContent = navigator.onLine === false
      ? 'You’re offline and there’s no saved forecast yet. Open the page once with a connection.'
      : 'Try reloading the page.';
  }
}

load();
setInterval(freshness, 60e3);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') load(); });
addEventListener('online', load); addEventListener('offline', freshness);
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
