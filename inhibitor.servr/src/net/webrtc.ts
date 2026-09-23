/**
 * Direct peer-to-peer transport (WebRTC), for playing WITHOUT any relay server.
 *
 * WHY A CODE IS NEEDED
 * --------------------
 * Two browsers on different machines cannot "just find" each other: the WebRTC
 * handshake starts with an SDP offer/answer plus ICE candidates, and something
 * has to carry that text across. A relay/rendezvous server does it automatically
 * (see server/relay.mjs), but with this module the players do it by hand: the
 * host copies one short code to their friend (Discord, WhatsApp, …) and pastes
 * the reply code back. After that, gameplay traffic flows directly between the
 * two machines — no server, no relay, no data through any third party.
 *
 * The codes are gzip+base64 compressed SDP blobs (usually ~700-1200 chars).
 * Public STUN servers are used only to discover each machine's public address;
 * they never see any game data. (On the same LAN no STUN is needed at all.)
 */

export interface SignalPayload {
  kind: "offer" | "answer";
  roomId: string;
  hostName: string;
  mapId: string;
  team: "ct" | "t";
  /** hash of the room password (private rooms) */
  codeHash: string;
  sdp: string;
}

const DEFAULT_ICE: RTCIceServer[] = [
  { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
];

// ---------------------------------------------------------------- code codec
function bytesToB64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64ToBytes(b64: string): Uint8Array {
  const norm = b64.replace(/-/g, "+").replace(/_/g, "/");
  const pad = norm.length % 4 ? "=".repeat(4 - (norm.length % 4)) : "";
  const bin = atob(norm + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** gzip the payload when the platform supports it, otherwise send it raw */
export async function encodeSignal(payload: SignalPayload): Promise<string> {
  const json = JSON.stringify(payload);
  const raw = new TextEncoder().encode(json);
  const CS = (globalThis as { CompressionStream?: typeof CompressionStream }).CompressionStream;
  if (CS) {
    try {
      const stream = new Blob([raw as unknown as BlobPart]).stream().pipeThrough(new CS("gzip"));
      const buf = new Uint8Array(await new Response(stream).arrayBuffer());
      return "1" + bytesToB64(buf); // "1" = gzipped
    } catch {
      /* fall through to raw */
    }
  }
  return "0" + bytesToB64(raw); // "0" = raw
}

export async function decodeSignal(code: string): Promise<SignalPayload> {
  const clean = code.replace(/\s+/g, "").trim();
  if (!clean) throw new Error("empty code");
  const flag = clean[0];
  const body = b64ToBytes(clean.slice(1));
  let json: string;
  if (flag === "1") {
    const DS = (globalThis as { DecompressionStream?: typeof DecompressionStream }).DecompressionStream;
    if (!DS) throw new Error("this browser cannot read compressed invite codes");
    const stream = new Blob([body as unknown as BlobPart]).stream().pipeThrough(new DS("gzip"));
    json = await new Response(stream).text();
  } else {
    json = new TextDecoder().decode(body);
  }
  const parsed = JSON.parse(json) as SignalPayload;
  if (!parsed || typeof parsed.sdp !== "string" || (parsed.kind !== "offer" && parsed.kind !== "answer")) {
    throw new Error("malformed invite code");
  }
  return parsed;
}

// ------------------------------------------------------------------- PeerLink
export interface PeerLinkEvents {
  onMessage: (msg: unknown) => void;
  onOpen: () => void;
  onClose: (reason: string) => void;
  onLog?: (line: string) => void;
}

/** the tiny slice of RTCPeerConnection we use — swappable in tests */
export type PeerConnectionFactory = () => RTCPeerConnection;

export class PeerLink {
  pc: RTCPeerConnection;
  private channel: RTCDataChannel | null = null;
  open = false;
  closed = false;
  /** small header that travels with the invite/reply codes */
  meta: Omit<SignalPayload, "kind" | "sdp"> = {
    roomId: "",
    hostName: "",
    mapId: "dust",
    team: "ct",
    codeHash: "",
  };

  constructor(
    private ev: PeerLinkEvents,
    factory: PeerConnectionFactory = () =>
      new RTCPeerConnection({ iceServers: DEFAULT_ICE, iceCandidatePoolSize: 4 }),
  ) {
    this.pc = factory();
    this.pc.onconnectionstatechange = () => {
      const st = this.pc.connectionState;
      if (st === "connected") this.markOpen();
      if (st === "failed" || st === "disconnected" || st === "closed") this.fail(`connection ${st}`);
    };
    this.pc.ondatachannel = (e) => this.attach(e.channel);
  }

  private attach(ch: RTCDataChannel) {
    this.channel = ch;
    ch.onopen = () => this.markOpen();
    ch.onclose = () => this.fail("channel closed");
    ch.onmessage = (e) => {
      try {
        this.ev.onMessage(JSON.parse(String(e.data)));
      } catch {
        /* ignore malformed */
      }
    };
  }

  private markOpen() {
    if (this.open) return;
    this.open = true;
    this.ev.onOpen();
  }

  private fail(reason: string) {
    if (this.closed) return;
    this.closed = true;
    this.open = false;
    this.ev.onClose(reason);
  }

  private async gatherIce(timeoutMs = 4000) {
    if (this.pc.iceGatheringState === "complete") return;
    await new Promise<void>((resolve) => {
      const done = () => {
        this.pc.removeEventListener("icegatheringstatechange", onState);
        resolve();
      };
      const onState = () => {
        if (this.pc.iceGatheringState === "complete") done();
      };
      this.pc.addEventListener("icegatheringstatechange", onState);
      window.setTimeout(done, timeoutMs); // never wait forever
    });
  }

  /** HOST step 1: produce the invite code to send to a friend */
  async createInvite(): Promise<string> {
    this.channel = this.pc.createDataChannel("inhibitor", { ordered: true });
    this.attach(this.channel);
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    await this.gatherIce();
    const sdp = this.pc.localDescription?.sdp ?? offer.sdp ?? "";
    this.ev.onLog?.("invite code ready");
    return encodeSignal({ ...this.meta, kind: "offer", sdp });
  }

  /** FRIEND step 1: consume the host's invite, return the reply code */
  async acceptInvite(code: string): Promise<string> {
    const payload = await decodeSignal(code);
    this.meta = {
      roomId: payload.roomId,
      hostName: payload.hostName,
      mapId: payload.mapId,
      team: payload.team,
      codeHash: payload.codeHash,
    };
    await this.pc.setRemoteDescription({ type: "offer", sdp: payload.sdp });
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    await this.gatherIce();
    const sdp = this.pc.localDescription?.sdp ?? answer.sdp ?? "";
    this.ev.onLog?.("reply code ready — send it back to the host");
    return encodeSignal({ ...this.meta, kind: "answer", sdp });
  }

  /** HOST step 2: consume the friend's reply code → the link opens */
  async acceptReply(code: string): Promise<void> {
    const payload = await decodeSignal(code);
    if (payload.kind !== "answer") throw new Error("this is not a reply code");
    await this.pc.setRemoteDescription({ type: "answer", sdp: payload.sdp });
    this.ev.onLog?.("reply accepted — finishing the handshake…");
  }

  send(msg: unknown) {
    if (!this.open || !this.channel) return false;
    try {
      this.channel.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  close(reason = "closed") {
    if (this.closed) return;
    this.closed = true;
    this.open = false;
    try {
      this.channel?.close();
    } catch {
      /* ignore */
    }
    try {
      this.pc.close();
    } catch {
      /* ignore */
    }
    // a deliberate close is still a state change the UI wants to hear about
    this.ev.onClose(reason);
  }
}
