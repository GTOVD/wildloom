// Minimal multicast check: client A joins as mcast-a and sends moves; client B
// joins as mcast-b and logs every message it receives. Verifies the server's
// move broadcast reaches a second raw ws client. Runs ~6s.
import WebSocket from "file:///C:/Users/vicke/github/wildloom/node_modules/.pnpm/ws@8.20.0/node_modules/ws/index.js";
const a = new WebSocket("ws://localhost:2568");
const b = new WebSocket("ws://localhost:2568");
let bGot = 0;
a.on("open", () => a.send(JSON.stringify({ t: "join", userId: "mcast-a", name: "A", level: 3 })));
b.on("open", () => b.send(JSON.stringify({ t: "join", userId: "mcast-b", name: "B", level: 3 })));
b.on("message", (d) => {
  const m = JSON.parse(d.toString());
  bGot++;
  if (m.t !== "players") console.log(`B got ${m.t} ${m.id ?? ""} ${m.x ?? ""},${m.y ?? ""}`);
});
let n = 0;
const iv = setInterval(() => {
  n++;
  if (a.readyState === 1) a.send(JSON.stringify({ t: "move", x: 100 + n * 16, y: 200 }));
}, 150);
setTimeout(() => {
  clearInterval(iv);
  console.log(`RESULT: A sent ${n} moves, B received ${bGot} messages total`);
  a.close(); b.close();
  process.exit(0);
}, 6000);