import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { WebSocketServer } from "ws";
import { loadConfig } from "../config.js";
import { Hub } from "../live/hub.js";
import type { Coin } from "../data/types.js";

const config = loadConfig();
const hub = new Hub(config);
const app = express();
app.disable("x-powered-by");
app.use((_req, res, next) => {
  res.setHeader("x-simulation-only", "true");
  next();
});

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, ready: hub.state.ready, simulationOnly: true, costModel: config.costModel });
});

app.get("/api/state", (_req, res) => {
  res.json(hub.state);
});

app.post("/api/spawn", express.json(), (req, res) => {
  const feature = String(req.body?.feature ?? "");
  const target = String(req.body?.target ?? "ret1");
  const side = req.body?.side === -1 ? -1 : 1;
  if (!feature) {
    res.status(400).json({ error: "feature ontbreekt" });
    return;
  }
  hub.spawn(feature, target, side);
  res.json({ ok: true, simulationOnly: true });
});

app.get("/api/coin/:coin", async (req, res) => {
  const coin = req.params.coin?.toUpperCase();
  if (coin !== "BTC" && coin !== "ETH") {
    res.status(400).json({ error: "BTC of ETH" });
    return;
  }
  await hub.setCoin(coin as Coin);
  res.json(hub.state);
});

const client = join(dirname(fileURLToPath(import.meta.url)), "../client");
app.use(express.static(client));
app.use((req, res, next) => {
  if (req.path.startsWith("/api") || req.path.startsWith("/ws")) {
    next();
    return;
  }
  res.sendFile(join(client, "index.html"), (error) => {
    if (error) res.status(200).type("html").send("<p>Simulatie. Bouw de UI met npm run build.</p>");
  });
});

const server = createServer(app);
const sockets = new WebSocketServer({ server, path: "/ws" });

function broadcast(payload: unknown): void {
  const text = JSON.stringify(payload);
  for (const socket of sockets.clients) {
    if (socket.readyState === socket.OPEN) socket.send(text);
  }
}

hub.subscribe((state) => broadcast({ type: "state", state }));
hub.subscribeTicks((tick) => broadcast({ type: "tick", tick }));
sockets.on("connection", (socket) => {
  socket.send(JSON.stringify({ type: "state", state: hub.state }));
});
setInterval(() => broadcast({ type: "ping", at: Date.now() }), 25000);

server.listen(config.port, "0.0.0.0", () => {
  console.log(`eendjeslab simulatie op :${config.port} (geen orders, geen wallet)`);
  hub.start();
});
