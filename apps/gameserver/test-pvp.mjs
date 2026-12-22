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

// if a move rolled a wild encounter, fight it off first
for (const cl of [a, b]) {
  let guard = 0;
  while (cl.log.some((m) => m.t === "encounter") && !cl.log.some((m) => m.t === "battleEnd") && guard++ < 25) {
    cl.send({ t: "attack" });
    await new Promise((r) => setTimeout(r, 60));
  }
}

// alice challenges bob
a.send({ t: "attack", target: "bob" });
await new Promise((r) => setTimeout(r, 300));

const aStart = a.log.find((m) => m.t === "pvpStart");
const bStart = b.log.find((m) => m.t === "pvpStart");
console.log("pvpStart seen by alice:", !!aStart, "by bob:", !!bStart);
if (!aStart || !bStart) {
  console.error("alice log:", JSON.stringify(a.log, null, 1));
  console.error("bob log:", JSON.stringify(b.log, null, 1));
  console.error("FAIL: pvpStart missing"); process.exit(1);
}

// exchange attacks until battleEnd (max 30 turns)
for (let i = 0; i < 30; i++) {
  if (a.log.some((m) => m.t === "battleEnd")) break;
  a.send({ t: "attack" });
  await new Promise((r) => setTimeout(r, 80));
}
await new Promise((r) => setTimeout(r, 300));

const aEnd = a.log.find((m) => m.t === "battleEnd");
const bEnd = b.log.find((m) => m.t === "battleEnd");
console.log("battleEnd alice:", aEnd && { win: aEnd.win, xp: aEnd.xp, level: aEnd.level });
console.log("battleEnd bob:", bEnd && { win: bEnd.win, level: bEnd.level });
if (!aEnd || !bEnd) { console.error("FAIL: no battleEnd"); process.exit(1); }
if (aEnd.win === bEnd.win) { console.error("FAIL: both same result"); process.exit(1); }
const battles = a.log.filter((m) => m.t === "battle").length;
console.log("battle lines alice saw:", battles);
console.log("PASS");
a.ws.close(); b.ws.close();
process.exit(0);