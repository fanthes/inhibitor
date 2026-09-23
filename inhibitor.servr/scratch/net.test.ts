import { NetSession, hashCode, type NetPlayerState, type Snapshot } from "../src/net/session";

/** A fake BroadcastChannel bus shared by every session in this test, so a host
 *  and a client really talk to each other like two browser tabs would. */
class FakeBus {
  static peers = new Set<FakeBus>();
  constructor(public listener: (m: unknown) => void) {}
  static reset() { FakeBus.peers.clear(); }
  postMessage(m: unknown) {
    for (const p of FakeBus.peers) if (p.listener !== this.listener) p.listener(JSON.parse(JSON.stringify(m)) as never);
  }
  close() { FakeBus.peers.delete(this); }
}

export function run() {
  const log: string[] = [], fail: string[] = [];
  const ok = (c: boolean, m: string) => (c ? log.push("OK   " + m) : fail.push("FAIL " + m));
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  // ---- install the shared bus + timers into globals the session uses ----
  (globalThis as any).BroadcastChannel = function (this: FakeBus, _name: string) {
    const self = new FakeBus(() => {});
    FakeBus.peers.add(self);
    return self;
  } as never;
  (globalThis as any).window = { setInterval: () => 0, clearInterval: () => {}, setTimeout };
  (globalThis as any).performance = globalThis.performance || { now: () => Date.now() };

  // the session uses `new BroadcastChannel(...)` and assigns `.onmessage`
  const install = (bus: FakeBus) => {
    Object.defineProperty(bus, "onmessage", {
      set(fn: (e: { data: unknown }) => void) { bus.listener = (m) => fn({ data: m }); },
      get() { return (e: { data: unknown }) => bus.listener(e.data); },
    });
  };
  (globalThis as any).BroadcastChannel = function (this: unknown, _n: string) {
    const bus = new FakeBus(() => {});
    install(bus);
    FakeBus.peers.add(bus);
    return bus;
  } as never;

  return (async () => {
    FakeBus.reset();

    // ---------- 1) public server shows up in the browser ----------
    const host = new NetSession("host", {
      name: "HostPlayer", mapId: "dust", team: "ct", roomName: "Public Test", isPrivate: false, maxPlayers: 10,
    });
    const client = new NetSession("client", {
      name: "Joiner", mapId: "dust", team: "ct", roomName: "", isPrivate: false, maxPlayers: 10,
    });
    let list: { roomId: string; name: string; players: number; isPrivate: boolean }[] = [];
    client.cb.onServerList = (l) => (list = l.map((s) => ({ roomId: s.roomId, name: s.name, players: s.players, isPrivate: s.isPrivate })));
    host.announce();
    await wait(20);
    ok(list.length === 1, `public room appears in the browser list (${list.length})`);
    ok(list[0]?.name === "Public Test", "room name travels with the announcement");

    // ---------- 2) join handshake ----------
    let accepted = false;
    client.cb.onJoinAccepted = () => (accepted = true);
    client.joinRoom(host.roomId);
    await wait(20);
    ok(accepted, "join request is accepted by the host");
    ok(client.connected, "client is marked connected after the handshake");

    // ---------- 3) client input reaches the host ----------
    let gotInput: { id: string; x: number } | null = null;
    host.cb.onInput = (s) => (gotInput = { id: s.id, x: s.x });
    client.sendInput(
      { id: client.myId, name: "Joiner", team: "ct", x: 12.5, z: -30, y: 0, yaw: 1, pitch: 0, hp: 100, armor: 100, alive: true, kills: 0, deaths: 0, money: 800 },
      2,
      [{ botId: 101, dmg: 33, head: true }],
    );
    await wait(20);
    ok(!!gotInput && gotInput.x === 12.5, "client input arrives at the host");
    ok(host.players.size === 1, "host registered the client player");

    // ---------- 4) host snapshot reaches the client ----------
    let snap: Snapshot | null = null;
    client.cb.onSnapshot = (s) => (snap = s);
    const payload: Snapshot = {
      t: 0, seq: 0,
      round: { round: 3, state: "live", time: 42, scoreCT: 2, scoreT: 1 },
      bots: [{ id: 101, x: 5, z: 6, y: 0, yaw: 0.5, hp: 67, alive: true }],
      players: [
        { id: host.myId, name: "HostPlayer", team: "ct", x: 0, z: -60, y: 0, yaw: 0, pitch: 0, hp: 100, armor: 100, alive: true, kills: 0, deaths: 0, money: 800 },
        { id: client.myId, name: "Joiner", team: "ct", x: 12.5, z: -30, y: 0, yaw: 1, pitch: 0, hp: 81, armor: 50, alive: true, kills: 1, deaths: 0, money: 1100 },
      ],
    };
    host.sendSnapshot(payload);
    await wait(20);
    ok(!!snap, "snapshot reaches the client");
    const s = snap as unknown as Snapshot;
    ok(s?.round.round === 3 && s?.round.state === "live", "round state syncs");
    ok(s?.bots[0].hp === 67, "bot health syncs (host authoritative)");
    ok(s?.players.length === 2, "both human players are in the snapshot");

    // ---------- 6b) chat + grenade hand-off travel both ways ----------
    let chatSeen: { from: string; scope: string } | null = null;
    host.cb.onEvent = (kind, payload) => {
      if (kind === "chat") chatSeen = { from: String(payload.from), scope: String(payload.scope) };
    };
    let throwSeen = false;
    host.cb.onEvent = (kind, payload) => {
      if (kind === "chat") chatSeen = { from: String(payload.from), scope: String(payload.scope) };
      if (kind === "throw") throwSeen = payload.kind === "smoke";
    };
    client.sendEvent("chat", { from: "Joiner", team: "ct", text: "gg", scope: "all" });
    client.sendEvent("throw", { kind: "smoke", x: 1, y: 1.5, z: 2, dx: 5, dy: 6, dz: 0, team: "ct" });
    await wait(20);
    ok(!!chatSeen && chatSeen.from === "Joiner", "chat messages reach the other peers");
    ok(chatSeen?.scope === "all", "chat carries its scope (all / team)");
    ok(throwSeen, "grenade throws are handed to the host (PvP grenades work)");

    // ---------- 5) private rooms stay hidden without the code ----------
    FakeBus.reset();
    const priv = new NetSession("host", {
      name: "SecretHost", mapId: "neon", team: "t", roomName: "Private Test", isPrivate: true, code: "s3cret",
    });
    const stranger = new NetSession("client", { name: "Stranger", mapId: "neon", team: "t", roomName: "", isPrivate: false });
    let strangerList: unknown[] = [];
    stranger.cb.onServerList = (l) => (strangerList = l);
    priv.announce();
    await wait(20);
    ok(strangerList.length === 0, "private room is invisible to someone without the code");

    // wrong code is rejected
    let denied: string | null = null;
    stranger.cb.onJoinDenied = (r) => (denied = r);
    stranger.joinRoom(priv.roomId, "wrong");
    await wait(20);
    ok(!!denied, `wrong password is denied (${denied})`);

    // correct code works
    const insider = new NetSession("client", { name: "Insider", mapId: "neon", team: "t", roomName: "", isPrivate: true, code: "s3cret" });
    let insiderList: unknown[] = [];
    insider.cb.onServerList = (l) => (insiderList = l);
    let insiderAccepted = false;
    insider.cb.onJoinAccepted = () => (insiderAccepted = true);
    priv.announce();
    await wait(20);
    ok(insiderList.length === 1, "the code holder can see the private room");
    insider.joinRoom(priv.roomId, "s3cret");
    await wait(20);
    ok(insiderAccepted, "the code holder can join the private room");

    // ---------- 6) hashing never leaks the raw code ----------
    ok(hashCode("s3cret") !== "s3cret" && hashCode("s3cret").length <= 8, `room codes are hashed for announcements (${hashCode("s3cret")})`);

    // ---------- 6c) TWO ROOMS ON ONE RELAY MUST NOT LEAK ----------
    // (this is the "my friend can't see my room" class of bug: with a shared
    //  websocket relay every message reaches every peer, so routing matters)
    {
      const hostA = new NetSession("host", { name: "A", mapId: "dust", team: "ct", roomName: "RoomA", isPrivate: false });
      const hostB = new NetSession("host", { name: "B", mapId: "dust", team: "ct", roomName: "RoomB", isPrivate: false });
      const clientA = new NetSession("client", { name: "CA", mapId: "dust", team: "t", roomName: "", isPrivate: false });
      const clientB = new NetSession("client", { name: "CB", mapId: "dust", team: "t", roomName: "", isPrivate: false });

      let aSnapshot: Snapshot | null = null;
      let bSnapshot: Snapshot | null = null;
      clientA.cb.onSnapshot = (x) => (aSnapshot = x);
      clientB.cb.onSnapshot = (x) => (bSnapshot = x);
      let aJoined = false;
      let bJoined = false;
      clientA.cb.onJoinAccepted = () => (aJoined = true);
      clientB.cb.onJoinAccepted = () => (bJoined = true);

      clientA.joinRoom(hostA.roomId, ""); // contains roomId → only hostA answers
      clientB.joinRoom(hostB.roomId, "");
      await wait();
      ok(aJoined && bJoined, "6c. each client joins its own host when several rooms share a relay");

      const snapFor = (round: number): Snapshot => ({
        t: 0, seq: 0,
        round: { round, state: "live", time: 10, scoreCT: 0, scoreT: 0 },
        bots: [], grenades: [], players: [],
      });
      hostA.sendSnapshot(snapFor(7));
      hostB.sendSnapshot(snapFor(9));
      await wait();
      const sa = aSnapshot as unknown as Snapshot | null;
      const sb = bSnapshot as unknown as Snapshot | null;
      ok(sa?.round.round === 7, `6c2. client A only receives room A snapshots (round ${sa?.round.round})`);
      ok(sb?.round.round === 9, `6c3. client B only receives room B snapshots (round ${sb?.round.round})`);

      // a foreign room's chat must not appear
      let chatA = 0;
      clientA.cb.onEvent = (kind) => {
        if (kind === "chat") chatA++;
      };
      hostA.sendEvent("chat", { from: "A", team: "ct", text: "hi", scope: "all" });
      hostB.sendEvent("chat", { from: "B", team: "ct", text: "yo", scope: "all" });
      await wait();
      ok(chatA === 1, `6c4. only same-room chat arrives (${chatA} message)`);

      // inputs are routed too
      const inputsA: string[] = [];
      const inputsB: string[] = [];
      hostA.cb.onInput = (st) => inputsA.push(st.id);
      hostB.cb.onInput = (st) => inputsB.push(st.id);
      const state = (id: string): NetPlayerState => ({
        id, name: id, team: "t", x: 0, z: 0, y: 0, yaw: 0, pitch: 0, hp: 100, armor: 0, alive: true, kills: 0, deaths: 0, money: 800,
      });
      clientA.sendInput(state("CA"), 0, []);
      clientB.sendInput(state("CB"), 0, []);
      await wait();
      ok(inputsA.join() === "CA" && inputsB.join() === "CB", "6c5. inputs reach their own host only");
    }

    // ---------- 7) graceful close ----------
    let closed = false;
    client.cb.onClosed = () => (closed = true);
    client.close("test over");
    ok(closed, "closing a session notifies the owner");

    return { log, fail };
  })();
}
