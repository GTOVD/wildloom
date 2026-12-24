import WebSocket from "file:///C:/Users/vicke/github/wildloom/node_modules/.pnpm/ws@8.20.0/node_modules/ws/index.js";
function join(userId, name, level) {
  return new Promise((resolve) => {
    const ws = new WebSocket("ws://localhost:2568");
    ws.on("open", () => ws.send(JSON.stringify({ t: "join", userId, name, level })));
    ws.on("message", (d) => {
      const m = JSON.parse(d.toString());
      if (m.t === "welcome") { resolve(m.self); ws.close(); }
    });
    setTimeout(() => resolve(null), 5000);
  });
}
const saved = await join("alice", "random-new-name", 1);
console.log("alice rejoin (expect level 5, xp 35, saved name):", JSON.stringify(saved));
const fresh = await join("charlie-new", "Charlie", 5);
console.log("fresh charlie (expect xpNeeded 100, xp 0):", JSON.stringify(fresh));
process.exit(0);
