/**
 * Starts the REAL relay server and connects two WebSocket clients to it,
 * emulating two friends on different machines: discovery, room join, chat,
 * snapshots across rooms. Nothing is stubbed except the game UI.
 */
const { spawn } = require("child_process");
const WebSocket = require("ws");

const PORT = 8899;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const log = [];
  const fail = [];
  const ok = (c, m) => (c ? log.push("OK   " + m) : fail.push("FAIL " + m));

  const server = spawn(process.execPath, ["server/relay.mjs"], {
    env: { ...process.env, PORT: String(PORT) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.on("data", (d) => process.env.RELAY_DEBUG && console.log("[relay]", String(d).trim()));
  server.stderr.on("data", (d) => console.error("[relay:err]", String(d).trim()));
  await wait(700); // let it bind

  const client = (name) =>
    new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
      ws.received = [];
      ws.name = name;
      ws.on("message", (raw) => {
        try {
          ws.received.push(JSON.parse(String(raw)));
        } catch {
          /* ignore */
        }
      });
      ws.on("open", () => resolve(ws));
    });
  const send = (ws, obj) => ws.send(JSON.stringify(obj));

  try {
    // ---- two independent players connect over TCP (different machines case) ----
    const host = await client("host");
    const friend = await client("friend");
    ok(host.readyState === WebSocket.OPEN && friend.readyState === WebSocket.OPEN, "both peers connect over a real websocket");

    // ---- host announces a public room ----
    const roomId = "pub-abc123";
    send(host, { k: "discover", room: { roomId, name: "Burak's server", mapId: "dust", team: "ct", players: 1, maxPlayers: 6, isPrivate: false, ping: 0, codeHash: "" } });
    await wait(150);
    const discovered = friend.received.find((m) => m.k === "discover");
    ok(!!discovered && discovered.room.roomId === roomId, "the friend discovers the public room over the relay");

    // ---- join handshake routed by roomId ----
    send(friend, { k: "join-request", playerId: "friend-1", name: "Ahmet", code: "", roomId });
    await wait(150);
    ok(host.received.some((m) => m.k === "join-request" && m.roomId === roomId), "the join request reaches the right host");
    send(host, { k: "join-accepted", playerId: "friend-1", roomId, snapshot: null });
    await wait(150);
    ok(friend.received.some((m) => m.k === "join-accepted"), "the friend is accepted over the relay");

    // ---- movement + chat flow both ways ----
    send(friend, {
      k: "input", roomId,
      state: { id: "friend-1", name: "Ahmet", team: "t", x: 12, z: -4, y: 0, yaw: 0, pitch: 0, hp: 100, armor: 100, alive: true, kills: 0, deaths: 0, money: 800 },
      shots: 1, hits: [],
    });
    await wait(120);
    const gotInput = host.received.find((m) => m.k === "input");
    ok(gotInput && gotInput.state.x === 12, "movement travels friend → host over the network");

    send(host, { k: "snapshot", roomId, data: { t: 0, seq: 1, round: { round: 5, state: "live", time: 40, scoreCT: 2, scoreT: 3 }, bots: [], grenades: [], players: [] } });
    await wait(120);
    const gotSnap = friend.received.find((m) => m.k === "snapshot");
    ok(!!gotSnap && gotSnap.data.round.round === 5, "snapshots travel host → friend");

    send(friend, { k: "event", roomId, kind: "chat", payload: { from: "Ahmet", team: "t", text: "selam", scope: "all" } });
    await wait(120);
    ok(host.received.some((m) => m.k === "event" && m.payload.text === "selam"), "chat travels over the network");

    // ---- a THIRD player opens their own room: no cross-talk ----
    const other = await client("other");
    const otherRoom = "pub-xyz999";
    send(other, { k: "discover", room: { roomId: otherRoom, name: "Other", mapId: "neon", team: "t", players: 1, maxPlayers: 6, isPrivate: false, ping: 0, codeHash: "" } });
    await wait(120);
    send(other, { k: "snapshot", roomId: otherRoom, data: { t: 0, seq: 1, round: { round: 99, state: "live", time: 1, scoreCT: 9, scoreT: 9 }, bots: [], grenades: [], players: [] } });
    await wait(150);
    const leaked = friend.received.filter((m) => m.k === "snapshot" && m.roomId === otherRoom);
    ok(leaked.length === 0, "a third room's snapshots never leak into the first room");
    ok(friend.received.some((m) => m.k === "discover" && m.room.roomId === otherRoom), "but its public listing is still discoverable");

    // ---- HTTP surface (cloud platforms need a health check) ----
    const httpGet = (path) =>
      new Promise((resolve, reject) => {
        require("http")
          .get({ host: "127.0.0.1", port: PORT, path }, (res) => {
            let body = "";
            res.on("data", (c) => (body += c));
            res.on("end", () => resolve({ status: res.statusCode, body }));
          })
          .on("error", reject);
      });
    const health = await httpGet("/health");
    ok(health.status === 200 && health.body.includes("ok"), "the relay answers GET /health for platform health checks");
    const stats = await httpGet("/stats");
    const parsed = JSON.parse(stats.body);
    ok(parsed.ok === true && typeof parsed.peers === "number", "GET /stats reports live peers");
    ok(Array.isArray(parsed.roomList) && parsed.roomList.length >= 1, `GET /stats lists the open rooms (${parsed.roomList.length})`);
    const landing = await httpGet("/");
    ok(landing.status === 200 && /wss:\/\//.test(landing.body), "the landing page shows the wss:// URL to paste into the game");

    // ---- disconnect cleanup ----
    friend.close();
    await wait(200);
    send(host, { k: "event", roomId, kind: "chat", payload: { from: "H", text: "still here", scope: "all" } });
    ok(host.readyState === WebSocket.OPEN, "the host keeps working after a peer disconnects");

    host.close();
    other.close();
  } catch (err) {
    fail.push("THROW " + err.message);
  } finally {
    server.kill();
  }

  log.forEach((l) => console.log(l));
  fail.forEach((l) => console.log(l));
  console.log(`\n== ${log.length} ok, ${fail.length} failed ==`);
  process.exit(fail.length ? 1 : 0);
})();
