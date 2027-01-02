---
name: discord-session-summary
description: Pointer — the canonical Discord summary/relay skill lives in the parent workspace. Use the parent copy; tools are in ../discord-agent/.
---

# Discord session summary — moved to the parent workspace

The canonical skill is now at:

`C:\Users\vicke\github\.claude\skills\discord-session-summary\SKILL.md`

The Discord tools (relay, notify, inbox, secrets) live in the sibling project
`C:\Users\vicke\github\discord-agent\` (own git repo). From inside wildloom:

- Post a summary: `node ../discord-agent/tools/discord-notify.mjs "summary text"`
- Inbound tasks: `../discord-agent/tools/discord-inbox.jsonl`

Key rules (full text in the parent skill):

- Interactive sessions: post ONE summary when work finishes.
- Relay-spawned headless jobs (`CLAUDE_NON_INTERACTIVE=1`): do NOT post to
  Discord or touch the inbox — the relay posts the job result itself.
- The relay is single-instance (port lock 45173), supervised by Task Scheduler;
  never hand-start copies.
- Secrets (`discord-bot.token`, `discord.local.json`) — never commit, never echo.