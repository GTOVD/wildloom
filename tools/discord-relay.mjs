#!/usr/bin/env node
// Discord relay listener for wildloom factory.
// Polls #zownbot for messages from the owner (first non-bot author auto-claimed),
// queues them to tools/discord-inbox.jsonl for a Claude Code session / `claude -p`
// to pick up, and auto-acknowledges. "status <text>" replies with the stored status.
// Run: node tools/discord-relay.mjs   (keep alive; restart-safe — skips history)

import { readFileSync, writeFileSync, appendFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createServer } from "node:net";

// Single-instance lock: bind a loopback port. If another relay holds it, exit.
// (Duplicate instances double-ack every message and double-spawn claude jobs.)
const lock = createServer();
lock.on("error", (e) => {
  if (e.code === "EADDRINUSE") {
    console.error("another discord-relay instance is already running — exiting");
    process.exit(0);
  }
  throw e;
});
lock.listen(45173, "127.0.0.1"); // socket stays open for process lifetime

const here = dirname(fileURLToPath(import.meta.url));
const cfgPath = join(here, "discord.local.json");
const tokenPath = join(here, "discord-bot.token");
const inboxPath = join(here, "discord-inbox.jsonl");
const statusPath = join(here, "discord-last-status.txt");

const token = readFileSync(tokenPath, "utf8").trim();
const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
const CH = cfg.channelId;
const H = { Authorization: "Bot " + token, "Content-Type": "application/json" };
const api = (p, init) => fetch(`https://discord.com/api/v10${p}`, { headers: H, ...init }).then(async (r) => {
  if (!r.ok) throw new Error(`Discord ${r.status} ${p}: ${(await r.text()).slice(0, 120)}`);
  return r.json();
});

let lastId = null; // null = skip history, only new messages

async function tick() {
  const q = lastId ? `?after=${lastId}&limit=10` : "?limit=1";
  const msgs = await api(`/channels/${CH}/messages${q}`);
  if (!msgs.length) return;

  // Update lastId FIRST to prevent re-processing the same batch on next tick.
  // Discord returns newest-first, so msgs[0] is the newest — using the last
  // element would set lastId to the OLDEST id and re-fetch everything after it.
  const newestId = msgs[0].id;
  lastId = newestId;

  for (const m of msgs.reverse()) { // oldest first
    if (m.author.bot) continue;
    if (cfg.ownerId && m.author.id !== cfg.ownerId) continue; // ignore everyone else
    if (!cfg.ownerId) {
      cfg.ownerId = m.author.id; // first non-bot author claims the relay
      writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + "\n");
      console.log(`owner claimed: ${m.author.username} (${m.author.id})`);
    }
    const text = (m.content || "").trim();
    if (!text) continue;
    if (/^status\b/i.test(text)) {
      const last = existsSync(statusPath) ? readFileSync(statusPath, "utf8").slice(0, 1800) : "No run recorded yet.";
      await api(`/channels/${CH}/messages`, { method: "POST", headers: H, body: JSON.stringify({ content: `**Last status:**\n${last}` }) });
      continue;
    }
    appendFileSync(inboxPath, JSON.stringify({ ts: new Date().toISOString(), author: m.author.username, text }) + "\n");
    await api(`/channels/${CH}/messages`, { method: "POST", headers: H, body: JSON.stringify({ content: `📥 Queued: "${text.slice(0, 200)}" — running headless job now.` }) });
    console.log(`queued task from ${m.author.username}: ${text.slice(0, 80)}`);

    // Mark the task dispatched so interactive sessions don't re-run it.
    // (The relay is the only dispatcher; headless jobs must not touch the inbox.)
    appendFileSync(inboxPath, JSON.stringify({ ts: new Date().toISOString(), type: "dispatched", text }) + "\n");

    // Spawn headless Claude job from the parent workspace (C:\Users\vicke\github)
    // so phone tasks run with parent CLAUDE.md + factory context.
    const job = spawn("claude", ["-p", text], {
      cwd: join(here, "..", ".."),
      env: { ...process.env, CLAUDE_NON_INTERACTIVE: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let output = "";
    let error = "";
    job.stdout.on("data", (chunk) => { output += chunk.toString(); });
    job.stderr.on("data", (chunk) => { error += chunk.toString(); });

    job.on("close", async (code) => {
      const summary = code === 0
        ? `✅ Job completed:\n\`\`\`\n${output.slice(-1500)}\n\`\`\``
        : `❌ Job failed (exit ${code}):\n\`\`\`\n${(error || output).slice(-1500)}\n\`\`\``;
      await api(`/channels/${CH}/messages`, {
        method: "POST",
        headers: H,
        body: JSON.stringify({ content: summary.slice(0, 2000) }),
      });
      console.log(`job finished (exit ${code}), posted result to Discord`);
    });
  }
}

console.log("discord-relay listening on channel", CH);
// Re-entrancy guard: a tick slower than the interval must not overlap the next
// one, or both process the same batch (double inbox append, double ack, double job).
let busy = false;
setInterval(() => {
  if (busy) return;
  busy = true;
  tick()
    .catch((e) => console.error("tick:", e.message))
    .finally(() => { busy = false; });
}, 5000);