# Getting Dive Call built

About an hour of your time, most of it waiting on Claude Code. Everything here is free.

## What's in this folder

- `CLAUDE.md`: the brief. Claude Code reads it automatically every time it starts in this folder.
- `prototype/`: the working page from the chat (`index.html`, `score.js`, `data.json`).
- `GETTING-STARTED.md`: this file.

## 1. Put the folder somewhere sensible

Unzip it to something like `~/Projects/dive-call`.

## 2. Sort out the accounts (10 min)

1. **GitHub**: make a free account at github.com if you don't have one. As a student you can also get the free GitHub Student Developer Pack, which lets you keep the repo private and still use GitHub Pages. Otherwise make the repo public.
2. **GitHub CLI**: in Terminal run `brew install gh`, then `gh auth login` and follow the prompts. (No Homebrew? Get it from brew.sh first.)
3. **Telegram bot**:
   - In Telegram, message **@BotFather**, send `/newbot`, pick a name (e.g. Dive Call) and a username ending in `bot`. Copy the token it gives you and keep it private.
   - Make a group with your dive mates and add the bot to it.
   - Send any message in the group. Claude Code will find the group's chat ID for you later.

## 3. Open Claude Code in the folder

Easiest: in the Claude desktop app, go to the **Code** tab and pick the `dive-call` folder.

Or in Terminal:
```
curl -fsSL https://claude.ai/install.sh | bash
cd ~/Projects/dive-call
claude
```

## 4. Kick it off

Paste this in:

> Read CLAUDE.md and the prototype folder. Build this in four stages and stop after each one so I can check it:
> 1. Fetcher and scoring with live Open-Meteo data, with tests. Show me the ratings it produces.
> 2. The web app as a PWA, running locally so I can open it.
> 3. GitHub repo, Actions workflow and GitHub Pages.
> 4. Telegram alerts. Help me get the group chat ID and set the secrets.
> Ask me before anything that costs money or can't be undone.

Check each stage before you say go on. At stage 1, sanity-check the ratings against what you know about the spots. If Bakoven looks too generous, say so and it'll retune.

## 5. Secrets and Pages (stage 3 and 4)

Claude Code can do most of this with `gh`, but if it asks you to do it by hand:
- **Secrets**: repo on github.com > Settings > Secrets and variables > Actions > New repository secret. Add `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`.
- **Pages**: Settings > Pages > Source: **GitHub Actions**.
- **First run**: Actions tab > the update workflow > **Run workflow**.

## 6. Get it on your phone and your mates' phones

- Open the Pages link (looks like `https://yourname.github.io/dive-call`) in Safari, tap **Share > Add to Home Screen**. On Android use Chrome's menu > **Add to Home screen**.
- Send your friends the link and add them to the Telegram group. That's it. They don't need any accounts.

## Tweaking later

Open Claude Code in the folder and just say what you want, for example:
- "Add Rooiels and Kalk Bay."
- "Only alert for Exceptional, and not before 6am."
- "Miller's Point was murky today even though it said Great. Tighten the clarity score after south-easters."

## Worth knowing

- Ratings are from forecast models, not live readings. They'll be wrong sometimes, so log a few dives against them and retune.
- Betty's Bay MPA is closed to spearfishing, and you need a valid recreational permit everywhere else.
