#!/usr/bin/env node
// Post a run summary to Discord #zownbot.
// Usage: node tools/discord-notify.mjs "summary text"   (or pipe stdin)
// Primary: bot token (tools/discord-bot.token) + channel (tools/discord.local.json).
// Fallback: webhook URL (env DISCORD_WEBHOOK_URL or tools/discord-webhook.url).
// Also stores the message in tools/discord-last-status.txt for the relay's "status" command.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

function readMessage() {
  const arg = process.argv.slice(2).join(" ").trim();
  if (arg) return arg;
  try {
    return readFileSync(0, "utf8").trim();
  } catch {
    return "";
  }
}

const content = readMessage().slice(0, 1900);
if (!content) {
  console.error("Empty message — nothing to post.");
  process.exit(2);
}
writeFileSync(join(here, "discord-last-status.txt"), content); // for relay "status"

// Path 1: bot token + channel id
try {
  const token = readFileSync(join(here, "discord-bot.token"), "utf8").trim();
  const cfg = JSON.parse(readFileSync(join(here, "discord.local.json"), "utf8"));
  const res = await fetch(`https://discord.com/api/v10/channels/${cfg.channelId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ content }),
  });
  if (res.ok) {
    console.log("Posted to Discord (bot).");
    process.exit(0);
  }
  console.error(`Bot post failed: HTTP ${res.status} ${(await res.text().catch(() => "")).slice(0, 120)}`);
} catch (e) {
  console.error(`Bot path unavailable: ${e.message}`);
}

// Path 2: webhook fallback
try {
  let url = process.env.DISCORD_WEBHOOK_URL?.trim();
  if (!url) url = readFileSync(join(here, "discord-webhook.url"), "utf8").trim();
  if (url) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "wildloom-factory", content }),
    });
    if (res.ok) {
      console.log("Posted to Discord (webhook).");
      process.exit(0);
    }
    console.error(`Webhook POST failed: HTTP ${res.status}`);
  }
} catch {
  /* no webhook configured */
}
process.exit(1);