---
name: discord-session-summary
description: Post a run summary to Discord #zownbot when work finishes (session end, milestone, completed task) and process inbound phone tasks from the Discord relay. Use whenever wrapping up work for Thomas.
---

# Discord session summary + phone relay

Thomas reviews work from his phone via Discord (#zownbot in MotivateMindZ).
Two directions:

## Outbound — post summaries

When a session/task/milestone finishes, post a short summary:

```bash
node tools/discord-notify.mjs "summary text"
```

- Posts via the Zown bot to #zownbot. Secrets/config are in gitignored files:
  `tools/discord-bot.token`, `tools/discord.local.json`. NEVER commit or echo them.
- The message is stored in `tools/discord-last-status.txt`; Thomas can send
  `status` in Discord to get it back.

Format (2–4 lines): what got done (+ commit hashes), what was decided or is
blocked, what's next.

## Inbound — phone tasks

`tools/discord-relay.mjs` (long-running listener) polls #zownbot and appends
Thomas's messages to `tools/discord-inbox.jsonl`. Owner: `zown69`
(id 517165087518228490).

- At session start or when Thomas asks, check `tools/discord-inbox.jsonl` for
  unprocessed tasks; do them; post the result via discord-notify.
- If the relay is down (check `tools/discord-relay.mjs` process), restart it:
  `node tools/discord-relay.mjs` in the background — do NOT run it sandboxed
  (sandbox strips auth headers → 401 loop). Persistent copy: Startup folder
  `WildloomDiscordRelay.lnk` + Task Scheduler `WildloomDiscordRelay`.

## Old Strata bridge (separate pipeline)

`C:\Users\vicke\Documents\Strata\Workspace\discord-bridge\bot.mjs` answers
Discord with the local Qwen agent. Do not confuse it with this relay; if both
react to the same channel, that's expected until Thomas splits them.