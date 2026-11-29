# Dive Call

A small web app that rates spearfishing conditions at three Cape spots, shares a live page with friends, and pings a Telegram group when a good window is coming.

A working prototype is in `prototype/`. It is a static page fed by a hand-made forecast snapshot. Your job is to turn it into a live, self-updating app without losing what already works.

## What already exists (keep it)

- `prototype/score.js`: the scoring model. Rates each forecast slot on wind, swell and clarity (0 to 100), combines them, and maps the result to a tier. Works in node and the browser.
- `prototype/index.html`: the UI. Keep the look: deep sea header band (#0a3a44), white body, Archivo font, tier colours that run from murky to clear water. Dark mode via `light-dark()`.
- `prototype/data.json`: example of the input shape (3-hourly rows per spot).

Tiers: Poor (<40), Fair (40+), Good (55+), Great (70+), Exceptional (88+, and only if no single component is below 80).

## Spots

| id | Name | Lat, Lon | Coast faces (deg) | Swell shelter factor | Notes |
|---|---|---|---|---|---|
| millers | Miller's Point | -34.2313, 18.4763 | 100 | 0.6 | Inside False Bay. SE wind is onshore, NW/W is offshore. |
| bettys | Betty's Bay | -34.3685, 18.8754 | 195 | 1.0 | Spearfishing is banned inside the Betty's Bay MPA. Show that note. Dive the Pringle Bay or Kleinmond ends. |
| bakoven | Bakoven | -33.9604, 18.3732 | 270 | 0.85 | Atlantic side. SE wind is offshore (clean, often cold upwelling). |

"Coast faces" is the compass direction you look out to sea from the shore. Wind coming FROM that direction is onshore.

Put spot config in one file (`spots.json`) so spots can be added or tweaked without touching code.

## Build this

### 1. Data fetcher (`scripts/update.mjs`, Node 20, no dependencies)
- Use Open-Meteo, which is free and needs no key:
  - Weather: `https://api.open-meteo.com/v1/forecast` with hourly `wind_speed_10m,wind_direction_10m,wind_gusts_10m`, `wind_speed_unit=kn`, `timezone=Africa/Johannesburg`, `past_days=1`, `forecast_days=5`.
  - Marine: `https://marine-api.open-meteo.com/v1/marine` with hourly `wave_height,wave_direction,wave_period,sea_surface_temperature`, same timezone and days.
- The marine grid can return nulls right at the coast. If a spot comes back null, step the point 2 to 5 km out to sea along the "coast faces" bearing and retry. Store the coordinates actually used in `spots.json`.
- Build rows in the same shape as `prototype/data.json` (`t, wd, w, g, vd, h, p`) plus `sst`. Use hourly data, but change `score.js` so the clarity look-back is "previous 24 hours" by time, not "previous 8 rows".
- Score everything with `score.js` and write `web/data/ratings.json` (sessions + slots + reasons per spot, generated time, forecast range). Keep the raw rows in `web/data/raw.json` for debugging.

### 2. Scoring additions
- Add water temperature: if SST is below 13 C, or drops 2 C or more in 24 h, add a "cold, likely upwelling" note to clarity. Show the SST in the UI.
- Keep reasons in plain, short English like the prototype ("NW 7 kt, offshore", "About 0.3 m at the spot (1.5 m offshore), 9 s").
- Add unit tests with `node --test` for the angle maths, tier gating and a few known cases from `prototype/data.json`.

### 3. Web app (`web/`)
- Plain HTML, CSS and JS. No framework needed. Start from `prototype/index.html` and have it read `data/ratings.json`.
- Make it an installable PWA: `manifest.webmanifest`, icons (simple wave mark, 192 and 512 px), a service worker that caches the page and the latest ratings for offline use.
- Show forecast days as tabs or a scroller (5 days now, not 2). Mark sessions that have passed.
- Show "updated X hours ago". If the data is older than 12 hours, say so clearly.

### 4. Schedule and hosting (GitHub)
- GitHub Actions workflow: cron `17 */3 * * *` (UTC, every 3 hours at :17; GitHub skips some scheduled runs, so run often and off the hour) plus `workflow_dispatch`. Steps: run `scripts/update.mjs`, run the tests, commit `web/data/` if changed, deploy `web/` to GitHub Pages.

### 5. Alerts (Telegram)
- `scripts/notify.mjs`, run after the update in the same workflow.
- Send a message to one Telegram group chat through a bot. Secrets: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` (GitHub Actions secrets, never in the repo).
- Rule: alert when any daylight session in the next 48 hours is Great or Exceptional. Send at most one alert per spot per session. Keep sent keys in `state/notified.json` and commit it. Also alert if a session that was alerted drops to Fair or worse ("Called off").
- Message style, plain text, no emojis:
  `Miller's Point, Sun morning: Exceptional (90). NNW 7 kt offshore, 0.3 m swell, clean water. <page link>`
- If the secrets aren't set, skip quietly so the rest of the workflow still runs.

## Constraints
- Must stay free: Open-Meteo, GitHub Actions, GitHub Pages, Telegram.
- No API keys in code. No tracking or analytics.
- Everything a non-developer needs to run it goes in `README.md`: how to change spots, thresholds and alert rules, and how to trigger a refresh by hand.

## Done when
- `node scripts/update.mjs` works locally and writes ratings for all three spots.
- `npx serve web` shows the app with 5 days of live data.
- Tests pass.
- The workflow runs on GitHub, the Pages site updates, and a test message reaches the Telegram group.
