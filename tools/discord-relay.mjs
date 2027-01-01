#!/usr/bin/env node
// Discord relay listener for wildloom factory.
// Polls #zownbot for messages from the owner (first non-bot author auto-claimed),
// queues them to tools/discord-inbox.jsonl for a Claude Code session / `claude -p`
// to pick up, and auto-acknowledges. "status <text>" replies with the stored status.
// Run: node tools/discord-relay.mjs   (keep alive; restart-safe — skips history)

import { readFileSync, writeFileSync, appendFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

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
  for (const m of msgs.reverse()) { // oldest first
    lastId = m.id;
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
    await api(`/channels/${CH}/messages`, { method: "POST", headers: H, body: JSON.stringify({ content: `📥 Queued: "${text.slice(0, 200)}" — a session will pick it up.` }) });
    console.log(`queued task from ${m.author.username}: ${text.slice(0, 80)}`);
  }
}

console.log("discord-relay listening on channel", CH);
setInterval(() => tick().catch((e) => console.error("tick:", e.message)), 5000);