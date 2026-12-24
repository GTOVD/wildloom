// Rival demo client: joins as RivalAsh (Lv9) and walks toward the first other
// trainer it sees, chasing the LATEST known position (players broadcasts and
// move messages both update the target, newest wins). Runs 30s so it outlives
// the Godot client's 4.5s screenshot window.
import WebSocket from "file:///C:/Users/vicke/github/wildloom/node_modules/.pnpm/ws@8.20.0/node_modules/ws/index.js";
const ws = new WebSocket("ws://localhost:2568");
let gx = null, gy = null, myId = "demo-rival", targetId = null, ticks = 0;
const t0 = Date.now();
const ts = () => ((Date.now() - t0) / 1000).toFixed(1) + "s";
const setPos = (id, x, y, why) => {
  if (targetId === null || targetId === id) {
    targetId = id; gx = x; gy = y;
    console.log(`[${ts()}] follow ${id} at ${Math.round(x)},${Math.round(y)} (${why})`);
  }
};
ws.on("open", () => { console.log(`[${ts()}] open, joining`); ws.send(JSON.stringify({ t: "join", userId: "demo-rival", name: "RivalAsh", level: 9 })); });
ws.on("message", (d) => {
  const m = JSON.parse(d.toString());
  if (m.t === "welcome") {
    myId = String(m.self.id);
    console.log(`[${ts()}] welcome self=${myId} players=${JSON.stringify(m.players)}`);
    for (const p of m.players || []) if (p.id !== myId) { setPos(p.id, p.x, p.y, "welcome"); break; }
  }
  if (m.t === "players") {
    console.log(`[${ts()}] players: ${JSON.stringify(m.players)}`);
    for (const p of m.players || []) if (p.id !== myId) { setPos(p.id, p.x, p.y, "players-broadcast"); break; }
  }
  if (m.t === "move" && m.id !== myId) setPos(m.id, m.x, m.y, "move");
});
ws.on("close", () => console.log(`[${ts()}] ws closed`));
ws.on("error", (e) => console.log(`[${ts()}] error: ${e.message}`));
const iv = setInterval(() => {
  ticks++;
  if (ws.readyState === 1 && gx !== null) ws.send(JSON.stringify({ t: "move", x: gx + 40, y: gy + 8 }));
}, 200);
setTimeout(() => { clearInterval(iv); console.log(`[${ts()}] done (${ticks} ticks)`); ws.close(); process.exit(0); }, 30000);