#!/usr/bin/env node
// Post a short run summary to the Discord #zownbot channel via webhook.
// Usage: node tools/discord-notify.mjs "summary text"   (or pipe stdin)
// Webhook URL: env DISCORD_WEBHOOK_URL, else the untracked file tools/discord-webhook.url
// The URL is a secret — never commit it (gitignored below tools/discord-webhook.url).

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

function readWebhookUrl() {
  if (process.env.DISCORD_WEBHOOK_URL?.trim()) return process.env.DISCORD_WEBHOOK_URL.trim();
  try {
    const url = readFileSync(join(here, "discord-webhook.url"), "utf8").trim();
    if (url) return url;
  } catch {
    /* file not present */
  }
  console.error("No Discord webhook URL: set DISCORD_WEBHOOK_URL or write tools/discord-webhook.url");
  process.exit(2);
}

function readMessage() {
  const arg = process.argv.slice(2).join(" ").trim();
  if (arg) return arg;
  try {
    return readFileSync(0, "utf8").trim(); // stdin
  } catch {
    return "";
  }
}

const url = readWebhookUrl();
const content = readMessage().slice(0, 1900); // webhook limit safety
if (!content) {
  console.error("Empty message — nothing to post.");
  process.exit(2);
}

const res = await fetch(url, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ username: "wildloom-factory", content }),
});

if (!res.ok) {
  const body = await res.text().catch(() => "");
  console.error(`Discord webhook POST failed: HTTP ${res.status} ${body.slice(0, 200)}`);
  console.error(res.status === 403 || res.status === 404 ? "Webhook URL is stale/invalid — create a fresh one in channel settings → integrations → webhooks." : "");
  process.exit(1);
}
console.log("Posted to Discord.");