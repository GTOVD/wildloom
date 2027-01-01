# Factory-at-scale plan (2027-01-01, Thomas)

Goal: more code pushed/merged per day, YouTube-factory style (Stripe Minions,
Yegge's Discord→agents, Carson's manager agent, Anthropic's review swarm).
Note: live web research was unavailable (search returning empty in this
environment); this plan maps the video transcript's patterns onto what wildloom
already has. Verify tool claims before depending on them.

## What already exists (the factory)

| Pattern from the video | wildloom equivalent |
|---|---|
| Goal loop until tests pass (Stripe Minion) | `/factory` loop: implement → gate → commit, red gate halts |
| Human review before merge | `/code-review` subagent pass at milestone close + Thomas merges |
| Manager handing out tickets | `docs/EXPEDITION-QUEUE.md` tickets + WP plans |
| Rules codified from repeat lessons | `DECISIONS.md` D# ledger + auto-memory |
| Bug video → fresh session (Cognition) | not built; possible later (screen record → session) |
| Overnight token use (SleepyToken) | not built; `claude -p` cron could do it later |

## What got wired 2027-01-01 (Discord)

- `tools/discord-notify.mjs` — posts summaries to #zownbot via the Zown bot
  token (no webhook needed). Also stores `tools/discord-last-status.txt`.
- `tools/discord-relay.mjs` — polls #zownbot; first non-bot author becomes
  owner; owner messages are queued to `tools/discord-inbox.jsonl` and
  acknowledged; `status` command replies with the last stored status.
  Sessions pick up inbox lines and, at the end, post full status via notify.
- Secrets live in gitignored files: `tools/discord-bot.token`,
  `tools/discord.local.json`. Never commit them.

## Two projects at once — yes

Run two Claude Code sessions, each in its own directory (or git worktree of
the same repo). Constraints:
- Token spend roughly doubles; watch the weekly plan limits.
- One machine handles 2 sessions fine; 4+ starts contending on CPU/RAM.
- Discord relay must route tasks per project: give each project its own
  channel (e.g. #zownbot = wildloom, a second channel = project B) or a
  `project:` prefix in the message. The relay script needs a per-channel
  config map before multi-project routing works.
- Never let two sessions edit the same files; worktrees solve this.

## The honest scale picture

- Stripe's 1,300 PRs/week rides on 275M LOC, exhaustive CI, and a review army.
  A solo repo's bottleneck is **review and merge confidence**, not generation.
- Throughput plan that actually fits: 2–4 builder sessions in parallel on
  independent work packages, each ending in a PR; `/code-review` pass per PR;
  Thomas merges. Realistic target: several merged PRs/day, not thousands.
- Yegge's caution is real: unattended agents drift and cost money. Keep the
  "never unattended" rails (no push, no deploys, no flag flips) unless
  Thomas explicitly relaxes them per-repo.

## Open human decisions

1. ~~`gh auth login`~~ — done 2027-01-01 (GTOVD, repo scope).
2. ~~Auto-push policy~~ — resolved by D17: push to main unattended until
   Thomas declares a good state; force-push still forbidden.
3. Second project: deferred until Thomas likes the environment; then copy
   `CLAUDE.md` + `.claude/` (factory command, hooks) + adapt memory so it
   inherits his preferences. Relay needs a per-channel routing map first.
4. EXPEDITION_PASSIVES_LIVE flip (still open from WP0).