# Dive Call

Rates spearfishing conditions at Miller's Point, Betty's Bay and Bakoven, shows them on a web page you can add to your phone's home screen, and posts in a Telegram group when a good window is coming.

It refreshes itself four times a day (04:00, 10:00, 16:00 and 22:00 Cape Town time) and costs nothing to run. It uses Open-Meteo for forecasts, GitHub Actions to run the update, GitHub Pages to host the page and Telegram for alerts. There are no accounts for your friends, no tracking and no analytics.

## How it works

1. **Fetch.** `scripts/update.mjs` downloads the hourly wind, swell and sea temperature forecast for each spot from Open-Meteo. It covers yesterday plus the next 5 days.
2. **Score.** `lib/score.js` rates every hour on three things, each out of 100:
   - **Wind**: how strong it is, and whether it blows onshore, cross-shore or offshore at that spot.
   - **Swell**: the offshore swell, reduced for how sheltered the spot is and which way it faces.
   - **Clarity**: a guess from the last 24 hours. Onshore wind and big swell stir the water up, and offshore wind cleans it. Water under 13 °C, or a drop of 2 °C or more in a day, is flagged as "cold, likely upwelling".

   These combine into a tier: Poor, Fair, Good, Great or Exceptional. Exceptional also needs all three scores to be 80 or more.
3. **Publish.** The ratings go to `web/data/ratings.json`, and the page in `web/` reads that file.
4. **Alert.** `scripts/notify.mjs` posts in the Telegram group when a session in the next 48 hours is Great or Exceptional. If an alerted session later drops to Fair or Poor, it posts "Called off".

## Everyday tasks

You can make every change below on github.com without installing anything. Open the file, click the pencil icon, edit it and click **Commit changes**. The site rebuilds within a couple of minutes of every commit.

### Refresh the forecast by hand

Go to the repo on GitHub, open the **Actions** tab, choose **Update forecast** and click **Run workflow**. The page updates within a couple of minutes.

Or, if you have the GitHub CLI installed:

```bash
gh workflow run update.yml
```

### Add, remove or tweak a spot: `spots.json`

Each spot looks like this:

```json
{
  "id": "millers",
  "name": "Miller's Point",
  "area": "False Bay",
  "lat": -34.2313,
  "lon": 18.4763,
  "facing": 100,
  "shelter": 0.6,
  "note": "Shown under the spot on the page.",
  "warning": "Optional. Shown in a yellow box, e.g. for MPAs."
}
```

- **id**: a short name with no spaces. It is used in alert history.
- **lat, lon**: the spot's position. To get them in Google Maps, right-click the spot and click the numbers at the top of the menu.
- **facing**: the compass direction you look out to sea from the shore (0 = N, 90 = E, 180 = S, 270 = W). Wind from that direction is onshore. Wind from the opposite direction is offshore.
- **shelter**: from 0 to 1. 1 means the spot takes the full open-ocean swell, and 0.6 means it gets about 60% of it.
- **marine**: filled in automatically. It records the point where the swell forecast was taken. Open-Meteo's swell grid can be empty right at the coast, so the updater steps 2 to 5 km out to sea if it has to. Delete this field if you move a spot.

### Change the scoring thresholds, sessions or alert rules: `settings.json`

```json
{
  "sessions": [
    { "name": "Morning", "from": 6, "to": 12 },
    { "name": "Afternoon", "from": 12, "to": 18 }
  ],
  "tiers": { "fair": 40, "good": 55, "great": 70, "exceptional": 88, "exceptionalMinComponent": 80 },
  "water": { "coldBelowC": 13, "dropInDayC": 2 },
  "alerts": {
    "alertTiers": ["great", "exceptional"],
    "callOffTiers": ["fair", "poor"],
    "lookAheadHours": 48,
    "pageUrl": ""
  },
  "staleAfterHours": 12
}
```

- **sessions**: the dive windows, in hours of the day. A session covers hours from `from` up to, but not including, `to`. Hours of darkness are left out using that day's sunrise and sunset.
- **tiers**: the lowest score for each tier. Exceptional also needs every component (wind, swell and clarity) to be at least `exceptionalMinComponent`.
- **water**: when to add the "cold, likely upwelling" note.
- **alerts**:
  - **alertTiers**: which tiers trigger an alert. For example, use `["exceptional"]` to only hear about the very best days.
  - **callOffTiers**: which tiers send "Called off" for a session that was already alerted.
  - **lookAheadHours**: how far ahead to look.
  - **pageUrl**: the link added to each message. If you leave it empty, the GitHub Pages address is used.
- **staleAfterHours**: the page shows a warning if the forecast is older than this.

For bigger changes to how things are scored, open the folder in Claude Code and describe what you want. For example: "Miller's Point was murky today even though it said Great. Tighten the clarity score after south-easters."

### Telegram

The workflow reads two GitHub secrets: `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`. To set them, go to the repo, then **Settings > Secrets and variables > Actions > New repository secret**. If they are missing, alerts are skipped and everything else still runs.

To find the chat ID, add the bot to your group and send a message in the group. Then run this on your computer, with your bot token in place of `<token>`:

```bash
TELEGRAM_BOT_TOKEN=<token> node scripts/notify.mjs --find-chat
```

Group IDs start with a minus sign.

To check the secrets work on GitHub, go to **Actions > Update forecast > Run workflow** and tick **Also send a test message to the Telegram group**. Or run:

```bash
gh workflow run update.yml -f telegram_test=true
```

Other commands:

```bash
node scripts/notify.mjs --dry-run
```

This prints what would be sent right now, without sending anything.

```bash
TELEGRAM_BOT_TOKEN=<token> TELEGRAM_CHAT_ID=<id> node scripts/notify.mjs --test
```

This sends a test message to the group.

Each spot gets at most one alert per session. The list of sessions already alerted is kept in `state/notified.json`. Delete the entries in that file if you want a session to be alerted again.

## Running it on your own computer

You need Node 20 or newer. Nothing needs installing.

```bash
node scripts/update.mjs
```

This fetches the forecast and prints the ratings.

```bash
node --test
```

This runs the tests.

```bash
npx serve web
```

This shows the page at http://localhost:3000.

## Files

| Path | What it is |
|---|---|
| `spots.json` | The spots. |
| `settings.json` | Sessions, tier thresholds, water temperature and alert rules. |
| `lib/score.js` | The scoring model. |
| `scripts/update.mjs` | Fetches from Open-Meteo, scores and writes `web/data/`. |
| `scripts/notify.mjs` | Telegram alerts. |
| `scripts/make-icons.mjs` | Redraws the app icons. You only need it if you change their look. |
| `web/` | The page that is published to GitHub Pages: HTML, JS, service worker, manifest and icons. |
| `web/data/ratings.json` | The latest ratings that the page shows. |
| `web/data/raw.json` | The raw hourly forecast rows, for debugging. |
| `state/notified.json` | The alerts already sent. |
| `.github/workflows/update.yml` | The schedule: update, test, alert, commit, deploy. |
| `tests/` | Unit tests (`node --test`). |
| `prototype/` | The original hand-fed prototype, kept for reference. The tests check that the new scorer gives it the same results. |

## Worth knowing

- These ratings come from forecast models, not live readings. Open-Meteo's sea temperature comes from a coarse ocean model, so treat it as a trend rather than a reading of the water at the rocks. Log a few dives against the ratings and retune.
- Betty's Bay MPA is closed to spearfishing. You need a valid recreational permit everywhere else.
- GitHub may delay scheduled runs by up to an hour or so when it's busy. It also pauses schedules in a repo with no activity for 60 days, but the workflow's own commits count as activity.
