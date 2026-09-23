/**
 * Direct P2P transport: invite/reply codec + the full signalling state machine
 * driven by a fake RTCPeerConnection, so two "machines" complete a handshake
 * without any relay and then exchange game messages.
 */
import { PeerLink, decodeSignal, encodeSignal, type SignalPayload } from "../src/net/webrtc";

// ---------------------------------------------------------------- fake WebRTC
class FakeChannel {
  readyState = "connecting";
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  peer: FakeChannel | null = null;
  send(data: string) {
    if (this.peer) this.peer.onmessage?.({ data });
  }
  open() {
    this.readyState = "open";
    this.onopen?.();
  }
  close() {
    this.readyState = "closed";
    this.onclose?.();
  }
}

class FakePC {
  static all: FakePC[] = [];
  connectionState = "new";
  iceGatheringState = "complete"; // skip waiting in tests
  localDescription: { type: string; sdp: string } | null = null;
  remoteDescription: { type: string; sdp: string } | null = null;
  onconnectionstatechange: (() => void) | null = null;
  ondatachannel: ((e: { channel: FakeChannel }) => void) | null = null;
  channel: FakeChannel | null = null;
  id: number;
  constructor() {
    this.id = FakePC.all.push(this);
  }
  addEventListener() {}
  removeEventListener() {}
  createDataChannel() {
    this.channel = new FakeChannel();
    return this.channel as unknown as RTCDataChannel;
  }
  async createOffer() {
    return { type: "offer", sdp: `offer-from-${this.id}` };
  }
  async createAnswer() {
    return { type: "answer", sdp: `answer-from-${this.id}` };
  }
  async setLocalDescription(d: { type: string; sdp: string }) {
    this.localDescription = d;
  }
  async setRemoteDescription(d: { type: string; sdp: string }) {
    this.remoteDescription = d;
  }
  close() {
    this.connectionState = "closed";
  }
  /** test helper: wire two peers together like ICE would */
  static couple(a: FakePC, b: FakePC) {
    if (a.channel && b.channel === null) {
      b.channel = a.channel; // the answerer receives the channel over the wire
      b.ondatachannel?.({ channel: a.channel as never });
    }
    const chA = a.channel as FakeChannel;
    const chB = b.channel as FakeChannel;
    if (chA && chB) {
      chA.peer = chB;
      chB.peer = chA;
    }
    a.connectionState = "connected";
    b.connectionState = "connected";
    a.onconnectionstatechange?.();
    b.onconnectionstatechange?.();
    chA?.open();
    chB?.open();
  }
}

export function run() {
  (globalThis as never as { window: unknown }).window = { setTimeout, clearTimeout };
  const log: string[] = [];
  const fail: string[] = [];
  const ok = (c: boolean, m: string) => (c ? log.push("OK   " + m) : fail.push("FAIL " + m));

  return (async () => {
    // ---------- 1) codec round trip ----------
    const payload: SignalPayload = {
      kind: "offer",
      roomId: "p2p-abc",
      hostName: "Burak",
      mapId: "dust",
      team: "ct",
      codeHash: "1nbs2nb",
      sdp: "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n" + "a=candidate:".repeat(40),
    };
    const code = await encodeSignal(payload);
    ok(code.length < 1600, `1. invite code is short enough to paste (${code.length} chars)`);
    ok(/^[01][A-Za-z0-9\-_]+$/.test(code), "2. the code is URL-safe base64 (no spaces or +/=)");
    const back = await decodeSignal(code);
    ok(back.roomId === payload.roomId && back.sdp === payload.sdp && back.kind === "offer", "3. the code round-trips exactly");
    ok((await decodeSignal(code.replace(/(.{40})/g, "$1 "))).roomId === payload.roomId, "4. whitespace/newlines in a pasted code are tolerated");
    let threw = "";
    try {
      await decodeSignal("1not-base64-at-all!!");
    } catch (e) {
      threw = (e as Error).message;
    }
    ok(!!threw, `5. a broken code fails loudly (${threw})`);

    // ---------- 2) full handshake over a fake link ----------
    FakePC.all = [];
    const hostEvents: string[] = [];
    const clientEvents: string[] = [];
    const received: unknown[] = [];
    const hostLink = new PeerLink(
      { onMessage: () => {}, onOpen: () => hostEvents.push("open"), onClose: (r) => hostEvents.push("close:" + r) },
      () => new FakePC() as unknown as RTCPeerConnection,
    );
    const clientLink = new PeerLink(
      { onMessage: (msg) => received.push(msg), onOpen: () => clientEvents.push("open"), onClose: (r) => clientEvents.push("close:" + r) },
      () => new FakePC() as unknown as RTCPeerConnection,
    );
    hostLink.meta = { roomId: "p2p-xyz", hostName: "Burak", mapId: "neon", team: "ct", codeHash: "" };

    const invite = await hostLink.createInvite();
    const reply = await clientLink.acceptInvite(invite);
    const replyPayload = await decodeSignal(reply);
    ok(replyPayload.kind === "answer", "6. the friend produces an answer code");
    ok(clientLink.meta.roomId === "p2p-xyz", "7. the friend learns the room id from the invite");
    ok(clientLink.meta.mapId === "neon", "8. the friend adopts the host's map");
    ok(clientLink.meta.team === "ct", "9. …but keeps their own side (team field is the host's, ignored on join)");
    await hostLink.acceptReply(reply);
    ok(FakePC.all[0].remoteDescription?.type === "answer", "10. the host consumes the answer (remote description set)");

    // ICE finishes → the transport reports connected
    FakePC.couple(FakePC.all[0], FakePC.all[1]);
    ok(hostEvents.includes("open") && clientEvents.includes("open"), "11. both sides report the link as OPEN");

    // ---------- 3) gameplay messages flow with no server ----------
    const sentOk = hostLink.send({ k: "snapshot", roomId: "p2p-xyz", data: { round: 3 } });
    ok(sentOk, "12. the host can send over the direct link (no relay involved)");
    ok(JSON.stringify(received[0]).includes('"round":3'), "13. the friend receives the snapshot straight from the host");

    // ---------- 4) teardown ----------
    hostLink.close();
    ok(hostEvents.some((e) => e.startsWith("close")), "14. closing the link reports a disconnect");
    ok(hostLink.send({ k: "x" }) === false, "15. sending on a closed link is refused (no crash)");

    return { log, fail };
  })();
}
