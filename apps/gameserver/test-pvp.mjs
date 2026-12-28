// Smoke test: two clients duel via the io gateway (PvP).
import WebSocket from "file:///C:/Users/vicke/github/wildloom/node_modules/.pnpm/ws@8.20.0/node_modules/ws/index.js";

const URL = "ws://localhost:2568";

function client(name) {
  const ws = new WebSocket(URL);
  const log = [];
  let joinedResolve;
  const joinedP = new Promise((r) => { joinedResolve = r; });
  ws.on("message", (d) => {
    const m = JSON.parse(d.toString());
    log.push(m);
    if (m.t === "welcome") joinedResolve();
  });
  ws.on("open", () => ws.send(JSON.stringify({ t: "join", userId: name, name, level: 5 })));
  return { ws, log, joined: joinedP, send: (o) => ws.send(JSON.stringify(o)) };
}

const a = client("alice");
const b = client("bob");
await Promise.all([a.joined, b.joined]);
await new Promise((r) => setTimeout(r, 200));

// park both at the same spot
a.send({ t: "move", x: 100, y: 100 });
b.send({ t: "move", x: 104, y: 100 });
await new Promise((r) => setTimeout(r, 300));

// if a move rolled a wild encounter, fight it off first (the gateway signals
// battles with battleStart + mode, not a separate "encounter" message).
for (const cl of [a, b]) {
  let guard = 0;
  while (cl.log.some((m) => m.t === "battleStart" && m.mode === "wild") && !cl.log.some((m) => m.t === "battleEnd") && guard++ < 40) {
    cl.send({ t: "attack" });
    await new Promise((r) => setTimeout(r, 60));
  }
}

// alice challenges bob
const markA = a.log.length;
const markB = b.log.length;
a.send({ t: "attack", target: "bob" });
await new Promise((r) => setTimeout(r, 300));

const aStart = a.log.find((m) => m.t === "battleStart" && m.mode === "pvp");
const bStart = b.log.find((m) => m.t === "battleStart" && m.mode === "pvp");
console.log("pvp battleStart seen by alice:", !!aStart, "by bob:", !!bStart);
if (!aStart || !bStart) {
  console.error("alice log:", JSON.stringify(a.log, null, 1));
  console.error("bob log:", JSON.stringify(b.log, null, 1));
  console.error("FAIL: pvp battleStart missing"); process.exit(1);
}

// exchange attacks until battleEnd; BOTH sides commit so each turn resolves
// immediately via tryResolvePvp (no waiting on the turn timer). Only battleEnds
// after the challenge count, so a prior wild battle does not masquerade as this.
let aEnd = null;
let bEnd = null;
for (let i = 0; i < 40; i++) {
  aEnd = a.log.slice(markA).find((m) => m.t === "battleEnd");
  bEnd = b.log.slice(markB).find((m) => m.t === "battleEnd");
  if (aEnd && bEnd) break;
  a.send({ t: "attack" });
  b.send({ t: "attack" });
  await new Promise((r) => setTimeout(r, 70));
}
await new Promise((r) => setTimeout(r, 300));

console.log("battleEnd alice:", aEnd && { win: aEnd.win, line: aEnd.line });
console.log("battleEnd bob:", bEnd && { win: bEnd.win, line: bEnd.line });
if (!aEnd || !bEnd) { console.error("FAIL: no battleEnd"); process.exit(1); }
// A draw (both win, 0.5 each) or a decisive result (opposite win) are both valid.
const okDraw = aEnd.win === true && bEnd.win === true;
const okDecisive = aEnd.win !== bEnd.win;
if (!okDraw && !okDecisive) { console.error("FAIL: inconsistent results"); process.exit(1); }
console.log("result:", okDraw ? "draw" : "decisive");
console.log("PASS");
a.ws.close(); b.ws.close();
process.exit(0);