# CLAUDE.md — wildloom

> **Primary workspace is the parent** (`C:\Users\vicke\github`) — Thomas opens
> Claude Code there most days, and the parent CLAUDE.md carries the standing
> rules. This file applies when working inside `wildloom/`. All paths below are
> relative to the wildloom root; from the parent, prefix `wildloom/`
> (e.g. `node wildloom/tools/discord-notify.mjs`). Multi-project factory state
> lives in the parent at `.claude/factory/ACTIVE.md`.

## Standing operating rules (Thomas, 2027-01-01)

- **Discord summaries**: when work finishes, post a short summary to #zownbot:
  `node ../discord-agent/tools/discord-notify.mjs "..."`. The Discord tools now
  live in the sibling `../discord-agent/` project (own repo); wiring pointer:
  `.claude/skills/discord-session-summary`.
- **Push policy (D17)**: `git push` to main after green-gated commits is
  authorized until Thomas declares a good state. Force-push: never.
- **Discord secrets**: `../discord-agent/tools/discord-bot.token`,
  `discord.local.json`, `discord-inbox.jsonl`, `discord-last-status.txt` are
  gitignored in that project — never commit, never echo their contents.
- **Factory discipline**: operating rules in `docs/FACTORY-SETUP.md`; decisions
  ledger `DECISIONS.md` (append-only D#); handoff log `docs/EXPEDITION-QUEUE.md`.
- **Never unattended**: reading/echoing `.env`, flipping live feature flags
  (`EXPEDITION_PASSIVES_LIVE` etc.), production deploys, installing plugins,
  editing `~/.claude/settings.json`, deleting DECISIONS.md history.