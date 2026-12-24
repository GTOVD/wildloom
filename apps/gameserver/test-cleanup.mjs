import WebSocket from "file:///C:/Users/vicke/github/wildloom/node_modules/.pnpm/ws@8.20.0/node_modules/ws/index.js";

const connect = (userId) =>
  new Promise((resolve) => {
    const ws = new WebSocket("ws://localhost:2568");
    ws.on("open", () => ws.send(JSON.stringify({ t: "join", userId, name: `T-${userId}`, level: 5 })));
    ws.on("message", (d) => {
      const m = JSON.parse(d.toString());
      if (m.t === "welcome") resolve({ ws, players: m.players });
    });
  });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Phase 1: clean-A connects, then closes.
const a = await connect("clean-A");
console.log("after A join:", JSON.stringify(a.players));
a.ws.close();
await wait(700);

// Phase 2: clean-B joins; is A gone?
const b = await connect("clean-B");
console.log("after A close + B join:", JSON.stringify(b.players));
b.ws.close();
await wait(700);

// Phase 3: rejoin with the SAME userId as clean-B (re-key path), then close.
const c1 = await connect("clean-B");
console.log("B rejoined:", JSON.stringify(c1.players));
c1.ws.close();
await wait(700);

// Phase 4: clean-C joins; is the old clean-B gone?
const d = await connect("clean-C");
console.log("after B-rejoin close + C join:", JSON.stringify(d.players));
d.ws.close();
await wait(400);
process.exit(0);