# amx-mirror-bot

Discord multilingual mirror bot for the AlphanumetriX / BLKBöX community. Design: [`../docs/discord-mirror-bot-plan.md`](../docs/discord-mirror-bot-plan.md).

Every channel in a *group* (one per language) is mirrored into the others: a message posted in `#general` shows up in `#general-zh`, `#general-ko` and `#general-id` under the author's name and avatar, translated, with mentions, links, emoji, attachments, replies, edits and deletes carried across.

## Layout

| Path | What |
|---|---|
| `src/index.ts` | Bot runtime: gateway events → mirror, slash commands, `/health` endpoint |
| `src/mirror/` | Placeholder tokenizer, per-channel FIFO queue, webhook identity, entity remapping, the mirror orchestrator |
| `src/translate/` | Provider interface, Claude adapter, OpenAI-compatible adapter (OpenAI, Gemini, OpenRouter), cache + validation + fallback |
| `src/commands/` | `/mirror …`, `/glossary …`, `/uid …` and `/language` |
| `src/verify/` | UID verification: the popup, the service and its rules, one affiliate provider per exchange, the key-health check |
| `src/startHere.ts`, `src/picker.ts`, `src/roles.ts` | The start-here cards, the language picker buttons, bot-managed language roles |
| `src/db/` | Supabase client and `schema.sql` |
| `src/channel-manager.ts` | Server snapshot and layout apply (see below) |
| `src/bakeoff.ts` | Blind translation-quality test across providers |
| `test/` | Unit tests (`npm test`) |

## Setup

### 1. Discord application
1. <https://discord.com/developers/applications> → your app → **Bot**: enable **Server Members Intent** and **Message Content Intent**.
2. Invite with (replace `CLIENT_ID`):
   `https://discord.com/oauth2/authorize?client_id=CLIENT_ID&scope=bot%20applications.commands&permissions=805563408`
3. Because every channel on the server is role-gated, give the bot's role **Administrator** (Server Settings → Roles → the bot's role) or add it to every role that can see the channels you mirror.

### 2. Supabase
Create a project (or reuse one), open the SQL editor, paste `src/db/schema.sql`, run it. Copy the project URL and the **service role** key from Settings → API.

### 3. Environment
`cp .env.example .env` and fill it in. Keys:

| Variable | Purpose |
|---|---|
| `DISCORD_TOKEN`, `DISCORD_GUILD_ID` | Bot token and server ID |
| `OPS_USER_IDS` | Accounts that must see every language channel regardless of role |
| `TRANSLATION_PROVIDER` | `anthropic:claude-sonnet-5` (default), or `gemini:<model>`, `openai:<model>`, `openrouter:<model>` |
| `TRANSLATION_FALLBACKS` | Comma-separated providers tried when the primary fails |
| `queued:gemma4` as the provider | Translate on a local Gemma worker through a Supabase queue, no public endpoint; needs `TRANSLATION_QUEUE_ENV`. Off by default. See [docs/discord-bot/gemma-queue.md](../docs/discord-bot/gemma-queue.md) |
| `ANTHROPIC_API_KEY` etc. | Key for each provider you use |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Storage |
| `BYBIT_*`, `BITGET_*`, `BLOFIN_*` | Affiliate API keys for UID verification (see below) |
| `VERIFY_ALERT_CHANNEL_ID` | Channel the 12-hourly key-health check posts to when an exchange stops answering. Unset, it only logs |
| `VERIFY_DISABLED` | Comma-separated exchanges to hide from the picker, e.g. while a key is being replaced |
| `SUPPORT_MODEL` | Model for the help-desk assistant (default `claude-haiku-5-5`). It answers only from `assets/support/faq.md` and attaches the infographics its entries name (`assets/support/guides/`, re-render with `node assets/support/guides/render.mjs`); `SUPPORT_ASSISTANT=off` sends every thread straight to a moderator |
| `SUPPORT_MOD_ROLES` | Comma-separated roles added to a help thread on handoff (default `Moderators`) |
| `SUPPORT_ALERT_CHANNEL_ID` | Where handoffs are announced; falls back to `VERIFY_ALERT_CHANNEL_ID` |
| `FLAGSHIP_SUPABASE_URL`, `FLAGSHIP_SUPABASE_KEY`, `SIGNAL_FEED_TOKEN` | The dashboard's Supabase URL, its publishable key and a feed token for the read-only `public.signal_feed` RPC (the database keeps only the token's SHA-256, in `blkbox.signal_feed_tokens`). Turns on the AlphanumetriX channel icon that follows the model |
| `SIGNAL_FEED` | `1` posts each new BTC signal as a card in every language's AlphanumetriX channel and refreshes the pinned board in place (`src/signals`). Needs the two above; post the history once with `scripts/post-signals.ts` first |
| `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET` | Optional. A free app from dev.twitch.tv, so `/live watch` can see Twitch streams. YouTube needs no key |
| `LIVE_WATCH` | `off` stops the go-live watcher (`/live now` still works). Default on: watched channels are checked every `LIVE_POLL_SEC` seconds (default 30, minimum 15) and each stream gets one alert in every language's announcements, pinging 🔔 Videos & Streams (`src/live`) |
| `LIVE_HEADS_UP` | `on` brings back the "starting soon" alert 10 minutes before a scheduled stream. Default off (2026-11-22): Pam posts the scheduled-show announcement, so the watcher only sends LIVE NOW |
| `YOUTUBE_API_KEY` | Optional. A YouTube Data API v3 key; the go-live watcher then confirms candidate streams through the API (1 quota unit per check) instead of reading watch pages |
| `VIDEO_ALERTS` | `off` stops new-video alerts. Default on: each watched YouTube channel's new full-length uploads (the UULF playlist feed, so never shorts or past lives) get one alert, same channels and ping |
| `HEARTBEAT_URL` | Pinged every `HEARTBEAT_MIN` (5) minutes while connected, for an outside monitor such as healthchecks.io to alert on silence |

### 4. Run locally
```sh
npm install
npm test
npm run dev
```

### 5. Deploy on Railway
Railway project `amx` deploys this repo's `main` branch with **Root Directory** `bot` and **Watch Paths** `/bot/**`, so landing-page and docs commits don't restart the bot. Add every variable from `.env.example` under Variables. One replica only; the bot must never run twice against the same server.

`railway.json` is only read when the service's config-file path points at `/bot/railway.json`. Railway looks for it at the repo root, not under Root Directory, so the health check and restart policy are set in the service settings: health check path `/health`, which answers 503 until the bot is connected to Discord.

## Operating it

Slash commands (Administrator only):

| Command | Does |
|---|---|
| `/mirror category lang:zh category:#中文 role:@中文` | Where twins for a language are created and who may see them (once per language) |
| `/mirror create source:#general name:general` | Creates `general-zh/ko/id` in those categories and starts mirroring. `readonly:true` for alerts and announcements |
| `/mirror link channel lang group` | Adds an existing channel to a group |
| `/mirror unlink channel` | Stops mirroring that channel |
| `/mirror status` | Groups, queue depth, translation usage in the last 24h |
| `/mirror pause` · `resume` | Kill switch |
| `/glossary add term note` · `remove` · `list` | Terms never translated (brand names, slang to keep) |
| `/uid check exchange uid` · `/uid status` | Ask an exchange whether a UID is one of our referrals, and which exchanges are live. Grants nothing, stores nothing. Needs Manage Server |
| `/uid link-card` | Posts and pins the opt-in **Link my UID** card in every language's general, replacing the last one. Needs Manage Server |
| `/giveaway start` · `status` · `draw` · `redraw` · `publish` · `cancel` | Giveaways for members with a linked UID, one entry each. Every step is run by hand. Administrator only |
| `/perk on days channel` · `off` · `pending` | Welcome perk: linked members claim indicator access once, and claims queue in a staff channel for someone to grant on TradingView. Administrator only |
| `/link` | Anyone: link an exchange UID, or see the ones on file |
| `/language` | Anyone: choose the language you read the community in. The bot gives the matching language role |

Pages the bot posts, each re-run replacing its own earlier messages (`--preview` / `--test` posts to a hidden ops channel first):

| Script | Posts |
|---|---|
| `npx tsx scripts/post-start-here.ts --channel "📍・start-here"` | The start-here cards: welcome, language, rules, exchanges by country, links |
| `npx tsx scripts/post-picker.ts --channel "📍・start-here"` | Language picker buttons |
| `npm run verify:panel -- --channel "✅・verify"` | The **Verify my UID** panel |
| `npx tsx scripts/post-signals.ts --guild <id>` | The AlphanumetriX signal history in every language: explainer and timeline, one card per signal, the pinned 3-light board (images from `node assets/signals/render.mjs`) |

Webhooks are created on first use, one per channel, named "AMX Mirror". Deleting a webhook in Discord is safe; the bot recreates it.

## Behaviour notes
- Webhook posts show a small `APP` tag next to the author's name. Discord does not allow removing it.
- Replies become a quoted header with a jump link to the mirrored parent; polls and forwards are rendered as text.
- Deleting an original deletes its mirrors. Deleting a mirror deletes the original and the other mirrors.
- A message whose translation fails everywhere is mirrored untranslated with a small "translation pending" note.
- On startup the bot mirrors anything posted since its last seen message per channel (`BACKFILL_LIMIT`).

## Channel manager
```sh
npm run channels -- snapshot --days 30          # activity report → snapshots/
npm run channels -- roles
npm run channels -- apply layouts/languages.example.json --dry-run
```
`apply` creates roles, categories and channels from a layout and never deletes. Accounts in `OPS_USER_IDS` get view access on every gated category it creates.

## Translation bake-off
```sh
npm run bakeoff -- run --channel <id> --count 200 \
  --providers anthropic:claude-sonnet-5,gemini:gemini-3.7-flash,openai:gpt-5.6-terra,openrouter:tencent/hy-mt2-7b
```
Writes `bakeoff/<date>/sheet-<lang>.md` (translations shuffled and lettered per row) and `ratings-<lang>.csv` for native speakers. Keep `key.json` away from raters. Then `npm run bakeoff -- score bakeoff/<date>` prints the average per provider and language.

## UID verification

A member presses **Verify my UID**, picks their exchange and pastes the UID in
one popup. The bot asks that exchange's affiliate API whether the UID registered
under our link, and grants the membership role if it did.

### Switching it on

Until an exchange has API credentials it runs a stand-in that cannot check
anything. Members who pick it are told checks are not switched on rather than
being told their UID is wrong, so a good UID is never treated as a bad one.

Check which exchanges are real:

```
npm run verify:status
```

Create one API key per exchange, from the account that owns the affiliate
programme, with the read or affiliate permission only. Never a trading or
withdrawal permission: this key only ever answers questions.

| Exchange | Where | Notes |
|---|---|---|
| Bybit | affiliates.bybit.com, then Account Settings → API Management on the desktop site | Must be the master UID, and tick **Affiliate** as the only permission |
| Bitget | Partner/agent portal → API Key Management | Needs the agent or broker permission, and sets a passphrase |
| Blofin | Profile → API Management | **Read** permission is enough, and sets a passphrase |

Put them in Railway, which redeploys on save:

```
BYBIT_API_KEY, BYBIT_API_SECRET
BITGET_API_KEY, BITGET_API_SECRET, BITGET_API_PASSPHRASE
BLOFIN_API_KEY, BLOFIN_API_SECRET, BLOFIN_API_PASSPHRASE
```

If an exchange asks for an IP allowlist, Railway egress IPs are not fixed on the
hobby plans, so leave it open or use a static egress.

### Confirming an exchange really answers

```
npm run verify:probe -- bybit 6526315384
```

Run it once with a UID you know is one of your referrals, which must come back
`referred: true`, and once with a random UID, which must come back
`referred: false` rather than throwing. If it throws, the endpoint or the
permission is wrong; override the path without touching code:

```
BYBIT_AFFILIATE_PATH, BITGET_AFFILIATE_PATH, BLOFIN_AFFILIATE_PATH
```

Do both runs for every exchange, the random one included. The Bitget
provider once read an empty commission list as a match, so a made-up UID
verified, and only the random-UID run shows that.

### Checking UIDs by hand

```
railway run npm run verify:ui      # then open http://localhost:8611
```

A small page that runs pasted UIDs through the same providers the bot uses
and shows what the bot would decide, with the registration date, KYC level
and volume for a referral, and whether the UID is already claimed in
Discord. It records nothing and grants nothing. It answers only localhost
and Tailscale addresses, so from a phone use the machine's Tailscale IP.

### When a key dies

Every `VERIFY_HEALTH_HOURS` (12) the bot asks each live exchange about a
UID that cannot exist. A healthy API answers "not ours"; an expired key, a
revoked permission or a moved endpoint throws. A change either way is posted
once to `VERIFY_ALERT_CHANNEL_ID`. Hide a broken exchange with
`VERIFY_DISABLED=bitget` until the key is replaced.

### The verify channel disappears once you are in

```
npm run verify:channel -- --channel "<name>"
```

Discord applies every role deny, then every role allow. Allowing view on
@everyone and denying it on the membership role means arrivals see the channel
and verified members do not, with no per-member overwrites and nothing for the
bot to tidy up afterwards. Do not allow view on any other role there, because a
role allow beats the deny.

### Rules the flow enforces

- Someone who already holds the membership role is turned away before any API call.
- One UID belongs to one Discord account, so a verified UID cannot be passed around.
- Five attempts per member per fifteen minutes, so UIDs cannot be guessed at.
- An exchange outage is reported as an outage, never as a rejection.
