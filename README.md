# ☢️ Uranium

**Uranium** is a premium, Components V2–native Discord moderation, security, community and operations bot with its own web dashboard. Built with `discord.js` v14 and Express, it ships **539 commands across 27 command groups** with an animated CV2 interface and 200+ custom application emojis.

> Everything is permission-checked, server-scoped and privacy-first.

---

## ✨ Highlights

- 🎨 **Ultra-animated Components V2 UI** — every command renders through one shared CV2 renderer with multi-frame loading, staged checklist, live progress bar, rotating tips and premium result cards.
- 🧩 **200+ custom application emojis** — animated icons for categories, actions, loaders and badges.
- 🛡️ **Moderation & Security** — warnings, timeouts, kicks, bans, purges, AutoMod, anti-raid **Fortress**, Anti-Nuke with 20+ toggles, TOTP-protected owner sessions and a 100-point security audit.
- 🕒 **ModShift — Moderator Operations OS** — shifts, on-duty tracking, timezone coverage gaps, handover briefings, escalation/on-call rotation, burnout guard, decision log and weekly mod reports.
- 🎫 **Tickets & Support** — ticket panels, claim/close/reopen flows and a full support-server template builder.
- 🌐 **Web Dashboard** — Discord OAuth2 login, server picker, command library, live server controls and admin stats.
- 🎵 **Music** — built-in 24/7 radio via `@discordjs/voice` with optional Lavalink v4 backend.
- 🧠 **Uranium AI** — privacy-first assistant with short per-user memory and Hinglish normalization.
- 💾 **Persistence** — zero-config local SQLite storage (sessions + bot state) with automatic JSON migration and optional PostgreSQL sync.
- ⚙️ **Developer tools** — owner-only, allowlisted repo/file/deploy tools with staged confirmation and secret redaction.

---

## 🧭 Command Groups (27)

| Group | What it covers |
|---|---|
| `member` · `message` · `channel` · `role` · `voice` | Core moderation and server management |
| `server` · `servertools` · `automod` | Server setup, AutoMod and utilities |
| `security` · `antinuke` | Fortress, Anti-Nuke and security audits |
| `modshift` | Moderator shifts, handover, coverage, escalation, burnout guard |
| `support` · `ticket` · `template` | Tickets and support workflows |
| `community` · `engagement` · `fun` | Polls, giveaways, events and games |
| `info` · `stats` · `utility` · `directory` | Information and everyday tools |
| `music` · `ai` | Radio, Lavalink playback and AI assistant |
| `premium` · `license` · `reminders` | Licensing and reminders |
| `application` · `devtools` | Application emojis and owner-only developer tools |

Every command works as a slash command, a prefix command and with short aliases/short forms. Use `/help` or `!help` for the live, interactive command menu.

---

## 🕒 ModShift

Built for large communities where moderation is a team operation, not a single action:

- `/modshift panel` — interactive control panel
- `/modshift duty` — who is on duty right now
- `/modshift schedule` — weekly availability slots with timezone awareness
- `/modshift handover` — shift handover briefing
- `/modshift coverage` — weekly coverage map and gap detection
- `/modshift escalate` · `/modshift sos` — escalation and second opinion
- `/modshift break` — burnout guard / break mode
- `/modshift report` · `/modshift load` — mod team analytics
- `/modshift decisions` — decision log for consistent enforcement
- Prefix shortcut: `!ms` (plus aliases such as `!duty`, `!handover`, `!coverage`, `!sos`, `!modreport`)

---

## 🏗️ Architecture

```
bot.js              Discord gateway, command pipeline, scheduler, control API
server.js           Express website, OAuth2 login and dashboard APIs
commands/*.js       27 command groups (539 commands)
lib/ui2.js          Shared animated Components V2 renderer
lib/cv2.js          Raw Components V2 payload builders
lib/emojis.js       Application emoji indexing and icon mapping
lib/modshift.js     ModShift engine
lib/fortress.js     Anti-raid and AutoMod protection
lib/antinuke-ui.js  Anti-Nuke control panel
lib/db.js           Local SQLite state storage + optional PostgreSQL sync
lib/sqlite-session-store.js  Zero-config SQLite dashboard session store
lib/postgres-session-store.js  Optional PostgreSQL dashboard session store
uranium-ai/         Local Uranium Brain service
*.html / dash.js    Website, docs and dashboard
scripts/            Smoke tests and command catalog generator
```

---

## 🚀 Running Locally

**Requirements:** Node.js 24+ or 26+, npm.

```bash
npm install
npm start        # web dashboard (server.js)
npm run bot      # Discord bot (bot.js)
npm test         # full smoke test suite
```

Runtime secrets and deployment settings are kept private in your host's environment/secret manager — never committed to the repository.

---

## 🔐 Privacy & Safety

- No hardcoded credentials, personal profiles or private service identifiers in source.
- Destructive actions require Discord permissions and confirmation flows.
- Owner-only tools are allowlisted, path-safe and redact secrets from output.
- Sessions are stored server-side; the bot keeps only short-lived, per-user AI memory.
- See the website pages: **Privacy Policy**, **Terms of Service** and **Support**.

---

## 📚 Documentation

- `docs/AI_CORE.md` — AI architecture and safety model
- `lavalink/README.md` — optional music backend
- Website: docs, command directory, guides and FAQ pages

---

## 🧪 Tests

```bash
npm test
```

Covers database write queue, SQLite/PostgreSQL session stores, local SQLite state persistence, Components V2 payloads, command catalog and subcommand limits, 539 command routes, prefix shortcuts, Anti-Nuke checks, gateway startup, shared CV2 renderer, AutoMod limits, missing-argument prompts, AI core and AI owner tools.

---

<p align="center"><b>☢️ Uranium — moderation, security and community operations, done properly.</b></p>
