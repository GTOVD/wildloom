# CLAUDE.md — wildloom

## Standing operating rules (Thomas, 2027-01-01)

- **Discord summaries**: when work finishes (session end, milestone, completed
  task), post a short summary to #zownbot: `node tools/discord-notify.mjs "..."`.
  Full wiring + inbound phone-task relay: `.claude/skills/discord-session-summary`.
- **Push policy (D17)**: `git push` to main after green-gated commits is
  authorized until Thomas declares a good state. Force-push: never.
- **Discord secrets**: `tools/discord-bot.token`, `tools/discord.local.json`,
  `tools/discord-inbox.jsonl`, `tools/discord-last-status.txt` are gitignored —
  never commit, never echo their contents.
- **Factory discipline**: operating rules in `docs/FACTORY-SETUP.md`; decisions
  ledger `DECISIONS.md` (append-only D#); handoff log `docs/EXPEDITION-QUEUE.md`.
- **Never unattended**: reading/echoing `.env`, flipping live feature flags
  (`EXPEDITION_PASSIVES_LIVE` etc.), production deploys, installing plugins,
  editing `~/.claude/settings.json`, deleting DECISIONS.md history.