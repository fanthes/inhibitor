#!/usr/bin/env node
/**
 * Inhibitor relay server
 * ======================
 * The browser-only "BroadcastChannel" transport can only talk between tabs of the
 * SAME browser, so friends on other machines need this relay. It is a dumb
 * broadcaster with room routing:
 *
 *   • messages WITHOUT a roomId are broadcast to everyone (that is how the
 *     server browser discovers public rooms)
 *   • messages WITH a roomId are delivered only to the sockets in that room
 *
 * Usage:
 *   npm install ws            # once
 *   node server/relay.mjs     # listens on 0.0.0.0:8787
 *   PORT=9000 node server/relay.mjs
 *
 * Then every player opens the game, goes to MULTIPLAYER, enables
 * "USE A WEBSOCKET RELAY" and enters the same URL, e.g.
 *   ws://192.168.1.20:8787      (local network, http page)
 *   wss://relay.example.com     (public, https page — wss is required then)
 */
import { createServer } from "node:http";
import { WebSocketServer } from "ws";

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "0.0.0.0";
const STARTED = Date.now();

// ---------------------------------------------------------------- HTTP surface
// Cloud platforms (Fly, Render, Railway, Koyeb…) require an HTTP health check,
// and a tiny status page makes debugging a deployment much easier.
const http = createServer((req, res) => {
  const url = (req.url || "/").split("?")[0];
  const stats = {
    ok: true,
    service: "inhibitor-relay",
    uptimeSeconds: Math.round((Date.now() - STARTED) / 1000),
    peers: wss.clients.size,
    rooms: rooms.size,
  };
  if (url === "/health" || url === "/healthz") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  if (url === "/stats" || url === "/rooms") {
    res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
    res.end(
      JSON.stringify({
        ...stats,
        roomList: [...rooms.entries()].map(([id, set]) => ({ id, players: set.size })),
      }),
    );
    return;
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><meta charset="utf-8"><title>Inhibitor relay</title>
<body style="background:#0b0e13;color:#e8eef6;font:14px/1.5 ui-monospace,monospace;padding:2rem">
<h1 style="color:#f0a52c">Inhibitor relay is running</h1>
<p>Point every player's game at this URL:</p>
<pre style="background:#151a22;padding:.75rem 1rem;border-radius:6px">wss://${(req.headers.host || "your-host").replace(/^https?:\/\//, "")}</pre>
<ul>
  <li>players online: ${stats.peers}</li>
  <li>open rooms: ${stats.rooms}</li>
  <li>uptime: ${stats.uptimeSeconds}s</li>
</ul>
<p style="color:#8fa0b4">Health: <code>/health</code> · Stats: <code>/stats</code></p>
</body>`);
});

const wss = new WebSocketServer({ server: http });

/** roomId -> Set<WebSocket> */
const rooms = new Map();
let peers = 0;

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

function joinRoom(ws, roomId) {
  if (ws.roomId === roomId) return;
  leaveRoom(ws);
  let set = rooms.get(roomId);
  if (!set) {
    set = new Set();
    rooms.set(roomId, set);
  }
  set.add(ws);
  ws.roomId = roomId;
  log(`room ${roomId}: ${set.size} peer(s)`);
}

function leaveRoom(ws) {
  if (!ws.roomId) return;
  const set = rooms.get(ws.roomId);
  if (set) {
    set.delete(ws);
    if (!set.size) rooms.delete(ws.roomId);
    log(`room ${ws.roomId}: ${set ? set.size : 0} peer(s)`);
  }
  ws.roomId = null;
}

function broadcast(raw, roomId, except) {
  const payload = String(raw);
  if (roomId) {
    const set = rooms.get(roomId);
    if (!set) return;
    for (const c of set) if (c !== except && c.readyState === 1) c.send(payload);
    return;
  }
  for (const c of wss.clients) if (c !== except && c.readyState === 1) c.send(payload);
}

wss.on("connection", (ws) => {
  ws.roomId = null;
  ws.isAlive = true;
  peers++;
  log(`client connected (${peers} online)`);
  ws.on("pong", () => (ws.isAlive = true));
  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return; // ignore junk
    }
    // a host announces itself with { k:"discover", room:{ roomId } }
    const roomId = msg.roomId || (msg.k === "discover" && msg.room && msg.room.roomId) || null;
    if (roomId) joinRoom(ws, roomId);
    if (msg.k === "discover") {
      broadcast(raw, null, ws); // discoveries go to everyone (incl. newcomers)
      return;
    }
    if (msg.k === "leave") {
      leaveRoom(ws);
      broadcast(raw, null, ws);
      return;
    }
    broadcast(raw, roomId, ws);
  });
  ws.on("close", () => {
    leaveRoom(ws);
    peers--;
    log(`client disconnected (${peers} online)`);
  });
});

// drop dead sockets so rooms never leak
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 20000);

http.listen(PORT, HOST, () => {
  log(`Inhibitor relay listening on ws://${HOST}:${PORT} (health: GET /health)`);
});
log("Share this URL with your friends (use wss:// from an https page).");
