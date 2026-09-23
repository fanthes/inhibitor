/**
 * Inhibitor multiplayer networking.
 *
 * Design
 * ------
 * • HOST-AUTHORITATIVE: the host runs bots, rounds and economy, then broadcasts
 *   snapshots. Clients send their own input/state and render the world from the
 *   snapshots, so everyone sees the same match.
 * • TRANSPORT: `BroadcastChannel` is used for discovery + play inside the same
 *   browser (open a second tab and you can join instantly — this is the "LAN"
 *   of the web build). An optional relay URL upgrades the same protocol to
 *   WebSocket so friends on other machines can join a room by code.
 * • SERVER TYPES: public rooms advertise themselves in the browser list, private
 *   rooms stay hidden and can only be reached with the exact room code.
 */

import { PeerLink } from "./webrtc";

export type NetRole = "host" | "client";

/** direct P2P transport state, surfaced to the UI */
export type P2PStage = "idle" | "invite-ready" | "connecting" | "connected" | "closed";

export interface ServerInfo {
  roomId: string;
  name: string;
  mapId: string;
  team: "ct" | "t";
  players: number;
  maxPlayers: number;
  isPrivate: boolean;
  /** host ping/latency hint (ms) */
  ping: number;
  /** room requires the code to join */
  codeHash: string;
}

export interface NetPlayerState {
  id: string;
  name: string;
  team: "ct" | "t";
  x: number;
  z: number;
  y: number;
  yaw: number;
  pitch: number;
  hp: number;
  armor: number;
  alive: boolean;
  kills: number;
  deaths: number;
  money: number;
}

export interface NetBotState {
  id: number;
  x: number;
  z: number;
  y: number;
  yaw: number;
  hp: number;
  alive: boolean;
}

export interface NetRoundState {
  round: number;
  state: "freeze" | "live" | "over" | "matchover";
  time: number;
  scoreCT: number;
  scoreT: number;
}

export interface NetGrenadeState {
  id: number;
  kind: "he" | "flash" | "smoke";
  x: number;
  y: number;
  z: number;
}

export interface Snapshot {
  t: number;
  seq: number;
  round: NetRoundState;
  bots: NetBotState[];
  players: NetPlayerState[];
  grenades: NetGrenadeState[];
}

export type NetMessage =
  | { k: "discover"; room: ServerInfo }
  | { k: "discover-request" }
  | { k: "join-request"; playerId: string; name: string; code: string; roomId: string }
  | { k: "join-accepted"; playerId: string; roomId: string; snapshot: Snapshot | null }
  | { k: "join-denied"; playerId: string; reason: string }
  | { k: "leave"; playerId: string }
  | {
      k: "input";
      roomId: string;
      state: NetPlayerState;
      shots: number;
      hits: { botId: number; dmg: number; head: boolean; playerId?: string }[];
    }
  | { k: "snapshot"; roomId: string; data: Snapshot }
  | {
      k: "event";
      kind: "kill" | "banner" | "damage" | "chat" | "throw" | "vote-open" | "vote" | "vote-update" | "vote-result";
      payload: Record<string, unknown>;
      roomId: string;
    };

const CHANNEL = "inhibitor.net.v1";

/** stable hash for private-room codes (never send the raw code around) */
export function hashCode(code: string): string {
  let h = 2166136261;
  for (let i = 0; i < code.length; i++) {
    h ^= code.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function shortId(): string {
  return Math.random().toString(36).slice(2, 8);
}

export interface NetCallbacks {
  onServerList?: (list: ServerInfo[]) => void;
  onJoinAccepted?: (snapshot: Snapshot | null) => void;
  onJoinDenied?: (reason: string) => void;
  onSnapshot?: (snap: Snapshot) => void;
  onInput?: (state: NetPlayerState, shots: number, hits: { botId: number; dmg: number; head: boolean; playerId?: string }[]) => void;
  onEvent?: (kind: string, payload: Record<string, unknown>) => void;
  onPlayerList?: (players: NetPlayerState[]) => void;
  onClosed?: (reason: string) => void;
  /** relay transport state (true = websocket open) */
  onRelay?: (open: boolean, url: string) => void;
  onLog?: (line: string) => void;
}

export interface NetConfig {
  name: string;
  mapId: string;
  team: "ct" | "t";
  roomName: string;
  isPrivate: boolean;
  code?: string;
  maxPlayers?: number;
  /** optional websocket relay for cross-machine play */
  relayUrl?: string;
}

/**
 * One NetSession represents either a hosted server or a joined server.
 * Both roles share the same message handler table so the protocol stays small.
 */
export class NetSession {
  /** true when a WebSocket relay is configured (players on other machines) */
  relayMode = false;
  /** exposed for the UI: is the websocket transport actually open? */
  relayReady = false;
  /** direct WebRTC links (no relay needed) */
  p2pLinks: PeerLink[] = [];
  p2pStage: P2PStage = "idle";
  onP2P: ((stage: P2PStage, detail?: string) => void) | null = null;
  role: NetRole;
  roomId: string;
  /** extra event listeners (engine + UI). A list prevents the double-wrapping
   *  bug where every map restart added another layer and messages arrived twice. */
  private listeners: ((kind: string, payload: Record<string, unknown>) => void)[] = [];
  cfg: NetConfig;
  myId = shortId();
  cb: NetCallbacks = {};
  /** clients connected to this host (id -> state) */
  players = new Map<string, NetPlayerState>();
  /** servers discovered in the browser list */
  servers = new Map<string, { info: ServerInfo; lastSeen: number }>();
  latency = 0;
  connected = false;
  lastSnapshot: Snapshot | null = null;
  seq = 0;
  private chan: BroadcastChannel | null = null;
  private ws: WebSocket | null = null;
  private tick = 0;
  private serverSweeper: number | null = null;

  constructor(role: NetRole, cfg: NetConfig) {
    this.role = role;
    this.cfg = cfg;
    this.roomId = role === "host" ? `${cfg.isPrivate ? "pvt" : "pub"}-${shortId()}` : "";
    this.openChannel();
    if (role === "client") this.startDiscovery();
    if (cfg.relayUrl) this.openRelay(cfg.relayUrl);
  }

  // ---------------------------------------------------------------- transport
  private openChannel() {
    try {
      this.chan = new BroadcastChannel(CHANNEL);
      this.chan.onmessage = (e) => this.handle(e.data as NetMessage);
    } catch {
      this.cb.onLog?.("Bu tarayıcı BroadcastChannel desteklemiyor — yerel çok oyunculu kapalı.");
    }
  }

  private openRelay(url: string) {
    this.relayMode = true;
    try {
      const ws = new WebSocket(url);
      ws.onopen = () => {
        this.relayReady = true;
        this.cb.onRelay?.(true, url);
        this.cb.onLog?.(`Röleye bağlandı: ${url}`);
        if (this.role === "host") this.announce();
      };
      ws.onmessage = (ev) => {
        try {
          this.handle(JSON.parse(String(ev.data)) as NetMessage);
        } catch {
          /* ignore malformed */
        }
      };
      ws.onclose = () => {
        this.relayReady = false;
        this.connected = this.role === "host";
        this.cb.onRelay?.(false, url);
        this.cb.onLog?.("Röle bağlantısı kapandı.");
      };
      ws.onerror = () => this.cb.onRelay?.(false, url);
      this.ws = ws;
    } catch {
      this.cb.onLog?.("Röle URL'i açılamadı.");
    }
  }

  private send(msg: NetMessage) {
    // P2P mode: one link per friend, no relay, no BroadcastChannel needed
    if (this.p2pLinks.length) {
      let delivered = false;
      for (const link of this.p2pLinks) if (link.send(msg)) delivered = true;
      if (delivered) return;
    }
    try {
      // BroadcastChannel reaches every tab of this browser instantly
      this.chan?.postMessage(msg);
    } catch {
      /* ignore */
    }
    try {
      if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
    } catch {
      /* ignore */
    }
  }

  // ------------------------------------------------------------------ hosting
  announce() {
    if (this.role !== "host") return;
    this.send({
      k: "discover",
      room: {
        roomId: this.roomId,
        name: this.cfg.roomName || `${this.cfg.name}'s server`,
        mapId: this.cfg.mapId,
        team: this.cfg.team,
        players: this.players.size + 1,
        maxPlayers: this.cfg.maxPlayers ?? 10,
        isPrivate: this.cfg.isPrivate,
        ping: 0,
        codeHash: this.cfg.code ? hashCode(this.cfg.code) : "",
      },
    });
  }

  handle(msg: NetMessage) {
    switch (msg.k) {
      case "discover-request": {
        if (this.role === "host") this.announce();
        break;
      }
      case "discover": {
        if (this.role !== "client") break;
        // private rooms are invisible unless you already know the code
        const wanted = this.cfg.code ? hashCode(this.cfg.code) : "";
        if (msg.room.isPrivate && (!wanted || wanted !== msg.room.codeHash)) break;
        if (msg.room.roomId === this.roomId) break;
        this.servers.set(msg.room.roomId, { info: { ...msg.room, ping: this.latency }, lastSeen: performance.now() });
        this.emitServers();
        break;
      }
      case "join-request": {
        if (this.role !== "host") break;
        // direct P2P links are already authenticated by the invite handshake
        // a shared relay carries every room: only answer our own
        if (msg.roomId && msg.roomId !== this.roomId) break;
        const wantCode = this.cfg.code ? hashCode(this.cfg.code) : "";
        const hasCode = msg.code ? hashCode(msg.code) : "";
        if (wantCode && wantCode !== hasCode) {
          this.send({ k: "join-denied", playerId: msg.playerId, reason: "Şifre hatalı" });
          break;
        }
        const max = this.cfg.maxPlayers ?? 10;
        if (this.players.size + 1 >= max) {
          this.send({ k: "join-denied", playerId: msg.playerId, reason: "Sunucu dolu" });
          break;
        }
        this.roomId ||= `pub-${shortId()}`;
        this.send({ k: "join-accepted", playerId: msg.playerId, roomId: this.roomId, snapshot: null });
        this.cb.onLog?.(`${msg.name} sunucuya katıldı`);
        break;
      }
      case "join-accepted": {
        if (this.role !== "client" || msg.playerId !== this.myId) break;
        this.roomId = msg.roomId;
        this.connected = true;
        this.cb.onJoinAccepted?.(msg.snapshot);
        break;
      }
      case "join-denied": {
        if (this.role !== "client" || msg.playerId !== this.myId) break;
        this.cb.onJoinDenied?.(msg.reason);
        break;
      }
      case "leave": {
        if (this.role === "host") {
          this.players.delete(msg.playerId);
          this.cb.onPlayerList?.([...this.players.values()]);
          this.cb.onLog?.("Bir oyuncu ayrıldı");
          this.announce();
        }
        break;
      }
      case "input": {
        if (this.role !== "host" || msg.state.id === this.myId) break;
        if (msg.roomId && msg.roomId !== this.roomId) break; // foreign room
        this.players.set(msg.state.id, msg.state);
        this.latency = 0;
        this.cb.onInput?.(msg.state, msg.shots, msg.hits);
        break;
      }
      case "snapshot": {
        if (this.role !== "client") break;
        if (msg.roomId && msg.roomId !== this.roomId) break; // foreign room
        this.lastSnapshot = msg.data;
        this.cb.onSnapshot?.(msg.data);
        break;
      }
      case "event": {
        if (msg.roomId && msg.roomId !== this.roomId) break; // foreign room
        this.cb.onEvent?.(msg.kind, msg.payload);
        for (const fn of this.listeners) {
          try {
            fn(msg.kind, msg.payload);
          } catch (err) {
            console.warn("Inhibitor: net listener failed", err);
          }
        }
        break;
      }
    }
  }

  // ------------------------------------------------------------------ client
  private startDiscovery() {
    const request = () => {
      this.tick++;
      this.send({ k: "discover-request" });
      // drop servers that stopped announcing
      const now = performance.now();
      let changed = false;
      for (const [id, s] of this.servers) {
        if (now - s.lastSeen > 12000) {
          this.servers.delete(id);
          changed = true;
        }
      }
      if (changed) this.emitServers();
    };
    request();
    this.serverSweeper = window.setInterval(request, 1500);
  }

  private emitServers() {
    this.cb.onServerList?.([...this.servers.values()].map((s) => s.info).sort((a, b) => Number(a.isPrivate) - Number(b.isPrivate)));
  }

  /** roomId selects a discovered server; an empty id means "any public room" */
  joinRoom(roomId: string, code = "") {
    // a room we never discovered can still be tried when the player knows the
    // code (private rooms are invisible on purpose) — the host answers either way
    if (roomId && !this.servers.has(roomId) && !code && !this.cfg.relayUrl) {
      this.cb.onJoinDenied?.("Sunucu artık yayında değil");
      return false;
    }
    this.cfg.code = code || this.cfg.code;
    // the relay routes on roomId, so a request can reach the right host
    this.send({ k: "join-request", playerId: this.myId, name: this.cfg.name, code, roomId });
    return true;
  }

  joinPublic() {
    const first = [...this.servers.values()].sort((a, b) => a.info.players - b.info.players)[0];
    if (!first) {
      this.cb.onJoinDenied?.("Açık sunucu bulunamadı — 'SUNUCU KUR' ile bir tane aç.");
      return false;
    }
    this.joinRoom(first.info.roomId);
    return true;
  }

  // ------------------------------------------------------------------ sending
  // ==================================================================
  // direct peer-to-peer (WebRTC) — play with a friend without any relay
  // ==================================================================

  private newLink(): PeerLink {
    const link = new PeerLink({
      onMessage: (msg) => this.handle(msg as NetMessage),
      onOpen: () => {
        this.p2pStage = "connected";
        this.onP2P?.("connected", `${this.p2pLinks.length} player(s)`);
        this.cb.onRelay?.(true, "direct P2P");
        this.cb.onLog?.("Direct connection established");
      },
      onClose: (reason) => {
        this.p2pLinks = this.p2pLinks.filter((l) => l !== link);
        this.p2pStage = this.p2pLinks.some((l) => l.open) ? "connected" : "closed";
        this.onP2P?.(this.p2pStage, reason);
        if (this.role === "client") this.cb.onClosed?.(reason);
      },
      onLog: (line) => this.cb.onLog?.(line),
    });
    link.meta = {
      roomId: this.roomId || `p2p-${shortId()}`,
      hostName: this.cfg.name,
      mapId: this.cfg.mapId,
      team: this.cfg.team as "ct" | "t",
      codeHash: this.cfg.code ? hashCode(this.cfg.code) : "",
    };
    if (this.role === "host" && !this.roomId) this.roomId = link.meta.roomId;
    this.p2pLinks.push(link);
    return link;
  }

  /** HOST: create an invite code to send to a friend */
  async createInvite(): Promise<string> {
    const link = this.newLink();
    this.p2pStage = "connecting";
    this.onP2P?.("connecting");
    const code = await link.createInvite();
    this.p2pStage = "invite-ready";
    this.onP2P?.("invite-ready", link.meta.roomId);
    return code;
  }

  /** HOST: paste the friend's reply code — repeat for each friend */
  async acceptReply(code: string): Promise<void> {
    const link = this.p2pLinks[this.p2pLinks.length - 1] ?? this.newLink();
    await link.acceptReply(code);
  }

  /** FRIEND: consume the host's invite code and produce the reply code */
  async acceptInvite(code: string): Promise<string> {
    const link = this.newLink();
    this.p2pStage = "connecting";
    this.onP2P?.("connecting");
    const reply = await link.acceptInvite(code);
    // the invite carries the host's room + map, adopt them before handshaking
    this.roomId = link.meta.roomId;
    if (link.meta.mapId) this.cfg.mapId = link.meta.mapId;
    this.cfg.team = this.cfg.team; // the player keeps the side they picked
    return reply;
  }

  /** after the direct link opens the client performs the normal join handshake */
  sendJoinRequest(code = this.cfg.code ?? "") {
    this.send({ k: "join-request", playerId: this.myId, name: this.cfg.name, code, roomId: this.roomId });
  }

  /** subscribe to network events (never replaces an existing handler) */
  addListener(fn: (kind: string, payload: Record<string, unknown>) => void): () => void {
    this.listeners.push(fn);
    return () => {
      const i = this.listeners.indexOf(fn);
      if (i >= 0) this.listeners.splice(i, 1);
    };
  }

  sendInput(state: NetPlayerState, shots: number, hits: { botId: number; dmg: number; head: boolean; playerId?: string }[]) {
    if (!this.connected) return;
    this.send({ k: "input", roomId: this.roomId, state, shots, hits });
  }

  sendSnapshot(snap: Snapshot) {
    if (this.role !== "host") return;
    snap.seq = ++this.seq;
    this.send({ k: "snapshot", roomId: this.roomId, data: snap });
  }

  /**
   * Broadcast an event. Hosts and clients may both use this: chat, grenade
   * throws and hit reports all travel peer-to-peer, while authoritative events
   * (round results) simply come from the host.
   */
  sendEvent(
    kind: "kill" | "banner" | "damage" | "chat" | "throw" | "vote-open" | "vote" | "vote-update" | "vote-result",
    payload: Record<string, unknown>,
  ) {
    if (!this.connected && this.role !== "host") return;
    this.send({ k: "event", roomId: this.roomId, kind, payload });
  }

  playerCount() {
    return this.role === "host" ? this.players.size + 1 : this.players.size + 1;
  }

  close(reason = "bağlantı kapandı") {
    if (this.serverSweeper !== null) window.clearInterval(this.serverSweeper);
    if (this.role === "host") this.send({ k: "discover", room: { ...this.serverInfoDummy(), players: 0 } });
    if (this.role === "client") this.send({ k: "leave", playerId: this.myId });
    try {
      this.chan?.close();
    } catch {
      /* ignore */
    }
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
    this.cb.onClosed?.(reason);
  }

  private serverInfoDummy(): ServerInfo {
    return {
      roomId: this.roomId,
      name: this.cfg.roomName,
      mapId: this.cfg.mapId,
      team: this.cfg.team,
      players: 0,
      maxPlayers: this.cfg.maxPlayers ?? 10,
      isPrivate: this.cfg.isPrivate,
      ping: 0,
      codeHash: "",
    };
  }
}
