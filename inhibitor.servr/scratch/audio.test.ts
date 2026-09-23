import { AudioEngine } from "../src/game/audio";

/** Minimal AudioContext stub: enough surface for the whole audio engine. */
function makeStubCtx() {
  const node = () => {
    const self: Record<string, unknown> = {
      gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {} },
      frequency: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
      Q: { value: 0 },
      threshold: { value: 0 }, knee: { value: 0 }, ratio: { value: 0 }, attack: { value: 0 }, release: { value: 0 },
      detune: { value: 0 }, playbackRate: { value: 1 }, buffer: null, type: "sine",
      connect: (n: unknown) => n, disconnect() {}, start() {}, stop() {},
    };
    return self as never;
  };
  return {
    state: "running", currentTime: 0, sampleRate: 48000, destination: node(),
    resume: () => Promise.resolve(),
    createGain: () => node(), createOscillator: () => node(), createBiquadFilter: () => node(),
    createBufferSource: () => node(), createConvolver: () => node(), createDynamicsCompressor: () => node(),
    createBuffer: (_c: number, len: number) => ({ length: len, getChannelData: () => new Float32Array(len) }),
  };
}

export function run() {
  const log: string[] = [], fail: string[] = [];
  const ok = (c: boolean, m: string) => (c ? log.push("OK   " + m) : fail.push("FAIL " + m));
  // The historical crash: "Cannot set property bus ... which has only a getter"
  const scenarios: [string, () => void][] = [
    ["init() with AudioContext", () => { (globalThis as any).window = { AudioContext: function () { return makeStubCtx(); } }; }],
    ["init() without AudioContext", () => { (globalThis as any).window = {}; }],
  ];
  for (const [name, setup] of scenarios) {
    setup();
    const eng = new AudioEngine();
    try {
      eng.init();
      eng.setVolume(0.8); eng.setReverb(0.3); eng.setMuted(true); eng.setMuted(false);
      eng.shoot("rifle", 12); eng.shoot("shotgun"); eng.shoot("awp", 40);
      eng.impact(5, true); eng.flesh(3); eng.headshot(); eng.hurt();
      eng.footstep(0.3, "metal"); eng.casing(); eng.reload(0); eng.reload(1); eng.reload(2);
      eng.pumpAction(); eng.knifeWhoosh(); eng.knifeStab(); eng.knifeHit(); eng.pinPull();
      eng.explosion(8); eng.flashbang(4); eng.smokePop(); eng.ragdoll(); eng.hitConfirm(true);
      eng.buy(); eng.deny(); eng.empty(); eng.switchWeapon(); eng.land(0.3);
      eng.roundStart(true); eng.roundEnd(false); eng.bombBeep(); eng.matchWin();
      ok(true, `${name}: boot + every sound call runs`);
    } catch (err) { fail.push(`THROW ${name}: ${(err as Error).message}`); }
  }
  try {
    (globalThis as any).window = { AudioContext: function () { return makeStubCtx(); } };
    const a = new AudioEngine(); a.init();
    const b = new AudioEngine(); b.init();
    a.shoot("smg"); b.shoot("lmg");
    ok(true, "two sequential engines (match restart) both boot and fire");
  } catch (err) { fail.push(`THROW restart: ${(err as Error).message}`); }
  return { log, fail };
}
