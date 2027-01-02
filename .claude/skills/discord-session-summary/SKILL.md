---
name: discord-session-summary
description: Post a run summary to Discord #zownbot when work finishes (session end, milestone, completed task) and process inbound phone tasks from the Discord relay. Use whenever wrapping up work for Thomas.
---

# Discord session summary + phone relay

Thomas reviews work from his phone via Discord (#zownbot in MotivateMindZ).
Two directions:

## Outbound — post summaries (REQUIRED for interactive sessions)

When an INTERACTIVE session's work finishes, post a short summary:

```bash
node tools/discord-notify.mjs "summary text"
```

- Do NOT end an interactive work session without posting a summary if work was done.
- EXCEPTION — relay-spawned headless jobs (env `CLAUDE_NON_INTERACTIVE=1`):
  do NOT post anything to Discord. The relay posts the job result itself
  ("✅ Job completed"). Posting your own summary duplicates messages.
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

- **You are a relay-spawned job** (`CLAUDE_NON_INTERACTIVE=1`): your prompt IS
  the task. Do NOT read the inbox, do NOT ack or re-queue tasks, do NOT post to
  Discord. Just complete the prompt.
- **You are an interactive session**: at session start or when Thomas asks, scan
  `tools/discord-inbox.jsonl` for task lines (`{author,text}`) that have NO
  following `{"type":"dispatched"}` line with the same `text` — those are
  unprocessed. Do them, then post one summary via discord-notify.
- The relay is single-instance (port-locked on 45173) and supervised by Task
  Scheduler `WildloomDiscordRelay` → `run-discord-relay.vbs` (respawns 5s after
  exit). If it's down, check the Task Scheduler entry — do NOT hand-start extra
  copies (hand-started duplicates caused double-acks on 2027-01-01; the Startup
  folder .lnk was removed for this reason).

## Old Strata bridge (separate pipeline)

`C:\Users\vicke\Documents\Strata\Workspace\discord-bridge\bot.mjs` answers
Discord with the local Qwen agent. Do not confuse it with this relay; if both
react to the same channel, that's expected until Thomas splits them.