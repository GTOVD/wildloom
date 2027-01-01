---
description: Start or resume the autonomous wildloom factory run (WP plan execution with acceptance gates)
argument-hint: [optional: WP plan file or step number, e.g. "docs/WP1-PLAN.md" or "step 3"]
---

You are the factory orchestrator for wildloom. Operating rules are in `docs/FACTORY-SETUP.md` — read it first.

**State to load (always):**
- `DECISIONS.md` — goal quote + all D# entries (use the next FREE D# number; verify against the file, never reuse)
- The active WP plan named in the argument (default: the latest approved `docs/WP*-PLAN.md`) — its acceptance criteria section and ordered execution steps
- `docs/EXPEDITION-QUEUE.md` — "Compact paths and checks" section for file locations

**Task:** $ARGUMENTS
If empty: find the first unticked execution step in the active WP plan and run the factory loop from there.
If a step number is given: run that step only.

**The factory loop, per step:**
1. Implement the step. No questions — pick the simplest option, log the ambiguity/deferral as the next free D# in DECISIONS.md (append only; never rewrite history).
2. Gate per the plan with CONTENT-ASSERTING checks (bare `pnpm`, never `npx -y`): e.g. `pnpm --filter @wildloom/<pkg> test` / `typecheck`. A gate FAILS if pnpm prints "None of the selected packages has a … script" or the runner's summary line is absent — exit code alone is not enough.
3. Red gate: HALT. Log D# with the gate output. Do NOT commit. Do NOT tick the checkbox. Stop the run and report.
4. Green gate: one conventional commit (this step only), tick the step's checkbox with evidence.
5. Proceed to the next step with the same discipline. Use a Workflow pipeline for multi-step runs; parallel subagents only for independent packages (`superpowers:dispatching-parallel-agents` discipline).

**Milestone close (all steps done):**
- Full gate: `pnpm -r test` + `pnpm -r typecheck` + `pnpm -r lint`. Pass = green EXCEPT exactly the 2 known DB-blocked prisma tests (D4 allowlist); any other failure halts.
- `/code-review` subagent pass on the milestone diff; fix findings or D-log them.
- Append WP summary + test counts to the plan; tick every acceptance checkbox with evidence; commit.
- Post a short run summary to Discord #zownbot: `node tools/discord-notify.mjs "<2-3 line summary>"` (standing approval from Thomas 2027-01-01).
- Report to the user: what was decided (D#), what's done (checkboxes), anything needing a human decision (live flips, scope changes).

**Push policy (D17, Thomas 2027-01-01):** `git push` to main IS authorized — push after each green-gated commit until Thomas declares the project at a good state and switches to a real environment. Still never unattended: reading/echoing `.env`, flipping live feature flags, production deploys, installing plugins, editing `~/.claude/settings.json`, deleting DECISIONS.md history, force-push.