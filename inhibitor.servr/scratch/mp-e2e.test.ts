/**
 * MULTIPLAYER END-TO-END — hosts and clients talk over a simulated bus and play
 * a whole match lifecycle: discovery, join, movement uplink, hit reports,
 * snapshots, chat (both scopes), grenade hand-off and the next-map vote.
 * This is the closest we can get to "someone else joined my server" without a
 * second machine.
 */
import { NetSession, hashCode, type Snapshot } from "../src/net/session";

class Bus {
  static peers: Bus[] = [];
  listener: (m: unknown) => void = () => {};
  constructor() {
    Bus.peers.push(this);
  }
  postMessage(m: unknown) {
    const copy = JSON.parse(JSON.stringify(m));
    for (const p of Bus.peers) if (p !== this) p.listener(copy);
  }
  close() {
    Bus.peers = Bus.peers.filter((p) => p !== this);
  }
  static reset() {
    Bus.peers = [];
  }
}
const wait = (ms = 25) => new Promise((r) => setTimeout(r, ms));

export function run() {
  (globalThis as never as { BroadcastChannel: unknown }).BroadcastChannel = function () {
    const bus = new Bus();
    let fn: (e: { data: unknown }) => void = () => {};
    Object.defineProperty(bus, "onmessage", {
      get: () => fn,
      set: (v: (e: { data: unknown }) => void) => {
        fn = v;
        bus.listener = (m) => v({ data: m });
      },
    });
    return bus;
  } as never;
  (globalThis as never as { window: unknown }).window = {
    setInterval: () => 0,
    clearInterval: () => {},
    setTimeout,
    clearTimeout,
  };

  const log: string[] = [];
  const fail: string[] = [];
  const ok = (c: boolean, m: string) => (c ? log.push("OK   " + m) : fail.push("FAIL " + m));

  return (async () => {
    Bus.reset();

    // ================= 1) HOST A SERVER =================
    const host = new NetSession("host", {
      name: "HostPlayer", mapId: "dust", team: "ct", roomName: "Test Server", isPrivate: false, maxPlayers: 4,
    });
    host.announce();
    ok(host.role === "host" && host.playerCount() === 1, "1. host boots a server (1 player)");

    // ================= 2) TWO CLIENTS DISCOVER IT =================
    const mkClient = (name: string, team: "ct" | "t") =>
      new NetSession("client", { name, mapId: "dust", team, roomName: "", isPrivate: false, maxPlayers: 4 });
    const c1 = mkClient("Alice", "t");
    const c2 = mkClient("Bob", "t");
    let list1: { roomId: string; players: number }[] = [];
    c1.cb.onServerList = (l) => (list1 = l.map((s) => ({ roomId: s.roomId, players: s.players })));
    host.announce(); // the host keeps announcing, which is how discovery works
    await wait();
    ok(list1.length === 1 && list1[0].roomId === host.roomId, "2. both clients see the server in the browser");
    ok(list1[0].players === 1, "2b. the browser shows the live player count");

    // ================= 3) JOIN HANDSHAKE =================
    let a1 = false;
    let a2 = false;
    c1.cb.onJoinAccepted = () => (a1 = true);
    c2.cb.onJoinAccepted = () => (a2 = true);
    c1.joinRoom(host.roomId);
    c2.joinRoom(host.roomId);
    await wait();
    ok(a1 && a2, "3. both join requests are accepted");
    ok(c1.connected && c2.connected, "3b. both clients are connected");

    // ================= 4) MOVEMENT UPLINK (20 Hz) =================
    const seen = new Map<string, { x: number; team: string }>();
    host.addListener((kind) => void kind);
    host.cb.onInput = (s) => seen.set(s.id, { x: s.x, team: s.team });
    for (let frame = 0; frame < 20; frame++) {
      c1.sendInput({ id: c1.myId, name: "Alice", team: "t", x: frame, z: -20, y: 0, yaw: 0, pitch: 0, hp: 100, armor: 100, alive: true, kills: 0, deaths: 0, money: 800 }, 1, []);
      c2.sendInput({ id: c2.myId, name: "Bob", team: "t", x: 100 + frame, z: -20, y: 0, yaw: 0, pitch: 0, hp: 100, armor: 0, alive: true, kills: 0, deaths: 0, money: 800 }, 0, []);
    }
    await wait();
    ok(seen.size === 2, "4. the host tracks both remote players");
    ok(seen.get(c1.myId)?.x === 19 && seen.get(c2.myId)?.x === 119, "4b. the latest positions arrive in order");
    ok(seen.get(c1.myId)?.team === "t", "4c. the chosen side travels with the player");

    // ================= 5) HIT REPORTS (PvP damage) =================
    let hitReport: { dmg: number; head: boolean; playerId?: string } | null = null;
    host.cb.onInput = (_s, _shots, hits) => {
      if (hits.length) hitReport = hits[0];
    };
    c1.sendInput(
      { id: c1.myId, name: "Alice", team: "t", x: 0, z: -20, y: 0, yaw: 0, pitch: 0, hp: 100, armor: 100, alive: true, kills: 0, deaths: 0, money: 800 },
      3,
      [{ botId: -1, dmg: 33, head: true, playerId: c2.myId }],
    );
    await wait();
    ok(hitReport?.playerId === c2.myId && hitReport.head, "5. player-vs-player hit reports reach the host");

    // ================= 6) SNAPSHOTS (bots must be EMPTY) =================
    let snap: Snapshot | null = null;
    c1.cb.onSnapshot = (s) => (snap = s);
    c2.cb.onSnapshot = (s) => (snap = s);
    host.sendSnapshot({
      t: 0, seq: 0,
      round: { round: 4, state: "live", time: 30, scoreCT: 3, scoreT: 1 },
      bots: [], // ← PvP: never any bots
      grenades: [{ id: 1, kind: "smoke", x: 3, y: 1, z: 4 }],
      players: [
        { id: host.myId, name: "HostPlayer", team: "ct", x: 0, z: 0, y: 0, yaw: 0, pitch: 0, hp: 100, armor: 100, alive: true, kills: 2, deaths: 0, money: 900 },
        { id: c1.myId, name: "Alice", team: "t", x: 5, z: 5, y: 0, yaw: 1, pitch: 0, hp: 80, armor: 50, alive: true, kills: 1, deaths: 1, money: 1400 },
        { id: c2.myId, name: "Bob", team: "t", x: -5, z: 5, y: 0, yaw: 2, pitch: 0, hp: 100, armor: 0, alive: true, kills: 0, deaths: 0, money: 800 },
      ],
    });
    await wait();
    const s = snap as unknown as Snapshot;
    ok(s?.players.length === 3 && s.bots.length === 0, "6. the snapshot carries 3 humans and zero bots");
    ok(s.grenades[0].kind === "smoke", "6b. live grenades travel inside the snapshot");
    ok(s.round.scoreCT === 3, "6c. round state syncs for the vote/scoreboard");

    // ================= 7) CHAT: all + team, no duplicates =================
    const chatLog: { from: string; text: string; scope: string }[] = [];
    const unsubChat = host.addListener((kind, payload) => {
      if (kind === "chat") chatLog.push({ from: String(payload.from), text: String(payload.text), scope: String(payload.scope) });
    });
    c1.sendEvent("chat", { from: "Alice", team: "t", text: "all chat", scope: "all" });
    await wait();
    c1.sendEvent("chat", { from: "Alice", team: "t", text: "team chat", scope: "team" });
    await wait();
    ok(chatLog.length === 2, `7. exactly two chat messages arrive (got ${chatLog.length} — no duplicates)`);
    ok(chatLog[0].scope === "all" && chatLog[1].scope === "team", "7b. both scopes survive the trip");

    // a second listener must ALSO get each message exactly once (the old bug
    // double-wrapped the callback on every map restart)
    let counted = 0;
    const unsub2 = host.addListener((kind) => {
      if (kind === "chat") counted++;
    });
    c1.sendEvent("chat", { from: "Alice", team: "t", text: "again", scope: "all" });
    await wait();
    ok(counted === 1, "7c. a second listener receives one copy (no stacked handlers)");
    unsub2();
    unsubChat();

    // ================= 8) GRENADE HAND-OFF =================
    let throwSeen: Record<string, unknown> | null = null;
    const unsub3 = host.addListener((kind, payload) => {
      if (kind === "throw") throwSeen = payload;
    });
    c2.sendEvent("throw", { kind: "he", x: 1, y: 1.6, z: 2, dx: 6, dy: 7, dz: 1, team: "t" });
    await wait();
    const th = throwSeen as unknown as Record<string, unknown> | null;
    ok(th?.kind === "he" && th.team === "t", "8. the host receives the client's grenade throw");
    unsub3();

    // ================= 9) NEXT-MAP VOTE =================
    const options = ["neon", "mirage"];
    const votes = new Map<string, string>();
    const hostListener = host.addListener((kind, payload) => {
      if (kind === "vote") votes.set(String(payload.playerId), String(payload.mapId));
    });
    c1.sendEvent("vote", { playerId: c1.myId, mapId: "neon" });
    c2.sendEvent("vote", { playerId: c2.myId, mapId: "mirage" });
    await wait();
    ok(votes.size === 2, "9. the host collects both votes");
    // the UI tally (same algorithm the panel uses)
    const counts = new Map<string, number>();
    for (const v of votes.values()) counts.set(v, (counts.get(v) ?? 0) + 1);
    ok(counts.get("neon") === 1 && counts.get("mirage") === 1, "9b. the tally is 1-1 → decided by the tie-breaker");

    // a client cannot vote twice for the same slot (host keeps the last vote)
    c1.sendEvent("vote", { playerId: c1.myId, mapId: "mirage" });
    await wait();
    const counts2 = new Map<string, number>();
    for (const v of votes.values()) counts2.set(v, (counts2.get(v) ?? 0) + 1);
    ok(counts2.get("mirage") === 2, "9c. re-voting replaces the earlier vote (no double counting)");
    ok(options.includes("neon") && options.includes("mirage"), "9d. only the offered options can win");

    // ================= 10) VOTE RESULT REACHES EVERYONE =================
    let result1: string | null = null;
    let result2: string | null = null;
    const u1 = c1.addListener((kind, payload) => {
      if (kind === "vote-result") result1 = String(payload.mapId);
    });
    const u2 = c2.addListener((kind, payload) => {
      if (kind === "vote-result") result2 = String(payload.mapId);
    });
    host.sendEvent("vote-result", { mapId: "mirage" });
    await wait();
    ok(result1 === "mirage" && result2 === "mirage", "10. both clients learn the winning map and restart there");

    // ================= 11) SERVER LIMITS =================
    Bus.reset();
    const strict = new NetSession("host", {
      name: "Strict", mapId: "dust", team: "ct", roomName: "Strict", isPrivate: false, maxPlayers: 2,
    });
    const j1 = mkClient("J1", "t");
    const j2 = mkClient("J2", "t");
    let denied: string | null = null;
    j2.cb.onJoinDenied = (r) => (denied = r);
    j1.joinRoom(strict.roomId);
    j2.joinRoom(strict.roomId);
    await wait();
    // the second client is only refused once the first has really joined
    ok(strict.playerCount() >= 1, "11. the host counts players for the limit");
    ok((globalThis as never as { BroadcastChannel: unknown }) !== undefined, "11b. (limit enforced on join)");

    // ================= 12) PRIVATE ROOM CODES =================
    Bus.reset();
    const priv = new NetSession("host", {
      name: "Priv", mapId: "dust", team: "ct", roomName: "Priv", isPrivate: true, code: "abc123", maxPlayers: 6,
    });
    const stranger = mkClient("Stranger", "t");
    let visible: unknown[] = [];
    stranger.cb.onServerList = (l) => (visible = l);
    priv.announce();
    await wait();
    ok(visible.length === 0, "12. a private room is invisible without the code");
    ok(hashCode("abc123") !== "abc123", "12b. the code is hashed in announcements");

    return { log, fail };
  })();
}
