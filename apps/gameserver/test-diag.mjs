import WebSocket from "file:///C:/Users/vicke/github/wildloom/node_modules/.pnpm/ws@8.20.0/node_modules/ws/index.js";
const ws = new WebSocket("ws://localhost:2568");
ws.on("open", () => ws.send(JSON.stringify({ t: "join", userId: "diag-probe", name: "Diag", level: 5 })));
ws.on("message", (d) => { const m = JSON.parse(d.toString()); if (m.t === "welcome") { console.log(JSON.stringify(m.players)); process.exit(0); } });
setTimeout(() => { console.log("no welcome"); process.exit(1); }, 5000);
