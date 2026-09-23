/**
 * Inhibitor audio engine (1.0 rebuild).
 *
 * Everything is synthesised at runtime — no assets. The chain is:
 *   source → [voice chain] → bus → master compressor → destination
 *                                        ↘ convolver reverb (wet send)
 *
 * Guns are built from three layers (mechanical transient, body, tail) with
 * per-shot pitch/level variation, plus distance attenuation with air absorption
 * so far-away fights sound distant instead of just quieter.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private comp: DynamicsCompressorNode | null = null;
  private reverb: ConvolverNode | null = null;
  private wet: GainNode | null = null;
  /** wet/dry mix for the convolution reverb (0 = dry, 1 = fully wet) */
  private wetAmount = 0.16;
  private noiseBuf: AudioBuffer | null = null;
  /** master bus — a real field (writing to a getter-only property throws) */
  private busNode: GainNode | null = null;
  private muted = false;
  volume = 0.55;

  init() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") void this.ctx.resume();
      return;
    }
    const Ctor: typeof AudioContext =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    this.ctx = ctx;

    // ---- master chain: bus -> compressor -> out ----
    const bus = ctx.createGain();
    bus.gain.value = 1;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 22;
    comp.ratio.value = 3.2;
    comp.attack.value = 0.004;
    comp.release.value = 0.22;
    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : this.volume;
    bus.connect(comp).connect(master).connect(ctx.destination);
    this.comp = comp;
    this.master = master;
    this.busNode = bus;

    // ---- procedural convolution reverb (noise burst with exponential decay) ----
    const len = Math.floor(ctx.sampleRate * 1.9);
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        // early reflections + smooth tail
        const env = Math.pow(1 - t, 2.6) * (0.6 + 0.4 * Math.sin(t * 42 + ch));
        d[i] = (Math.random() * 2 - 1) * env;
      }
    }
    const conv = ctx.createConvolver();
    conv.buffer = ir;
    const wet = ctx.createGain();
    wet.gain.value = 0.16;
    bus.connect(conv).connect(wet).connect(master);
    this.reverb = conv;
    this.wet = wet;
    if (this.wet) this.wet.gain.value = this.wetAmount;

    // ---- shared noise source ----
    const nlen = Math.floor(ctx.sampleRate * 1.2);
    const buf = ctx.createBuffer(1, nlen, ctx.sampleRate);
    const nd = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < nlen; i++) {
      // slightly filtered white noise sounds less "hissy"
      const w = Math.random() * 2 - 1;
      last = last * 0.35 + w * 0.65;
      nd[i] = last;
    }
    this.noiseBuf = buf;
  }

  setVolume(v: number) {
    this.volume = v;
    if (this.master) this.master.gain.value = this.muted ? 0 : v;
    // keep the compressor in the loop even when the volume is very low
    if (this.comp) this.comp.threshold.value = v < 0.2 ? -20 : -14;
  }

  /** wet/dry mix of the convolution reverb (Ultra pushes this up a little) */
  setReverb(amount: number) {
    this.wetAmount = Math.min(1, Math.max(0, amount));
    if (this.wet && this.reverb) this.wet.gain.value = this.wetAmount;
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : this.volume;
  }

  /** master bus (used by every voice) */
  private get bus(): AudioNode | null {
    return this.busNode ?? this.master;
  }

  private get t() {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  // =================================================================
  // low level helpers
  // =================================================================
  private noiseVoice(
    dur: number,
    gain: number,
    type: BiquadFilterType,
    freq: number,
    q = 1,
    attack = 0.0015,
    curve: "lin" | "exp" = "exp",
    delay = 0,
  ) {
    if (!this.ctx || !this.noiseBuf || this.muted) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    src.playbackRate.value = 0.9 + Math.random() * 0.2; // subtle variation
    const bq = this.ctx.createBiquadFilter();
    bq.type = type;
    bq.frequency.value = freq;
    bq.Q.value = q;
    const g = this.ctx.createGain();
    const t0 = this.t + delay;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + attack);
    if (curve === "exp") g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    else g.gain.linearRampToValueAtTime(0.0001, t0 + dur);
    src.connect(bq).connect(g).connect(this.bus ?? this.ctx.destination);
    src.start(t0);
    src.stop(t0 + dur + 0.05);
  }

  private tone(
    freq: number,
    dur: number,
    gain: number,
    type: OscillatorType = "sine",
    freqEnd?: number,
    delay = 0,
    detune = 0,
  ) {
    if (!this.ctx || this.muted) return;
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.detune.value = detune;
    const g = this.ctx.createGain();
    const t0 = this.t + delay;
    osc.frequency.setValueAtTime(freq, t0);
    if (freqEnd !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(18, freqEnd), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(this.bus ?? this.ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  /** simple low frequency oscillator sweep used for whooshes / explosions */
  private sweep(
    from: number,
    to: number,
    dur: number,
    gain: number,
    type: BiquadFilterType,
    q: number,
    delay = 0,
  ) {
    if (!this.ctx || !this.noiseBuf || this.muted) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const bq = this.ctx.createBiquadFilter();
    bq.type = type;
    bq.Q.value = q;
    const t0 = this.t + delay;
    bq.frequency.setValueAtTime(from, t0);
    bq.frequency.exponentialRampToValueAtTime(Math.max(40, to), t0 + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + dur * 0.25);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(bq).connect(g).connect(this.bus ?? this.ctx.destination);
    src.start(t0);
    src.stop(t0 + dur + 0.05);
  }

  // =================================================================
  // weapons
  // =================================================================
  shoot(kind: "pistol" | "rifle" | "smg" | "awp" | "knife" | "shotgun" | "lmg", distance = 0) {
    this.init();
    // distance attenuation: louder close, duller far (air absorption)
    const att = distance > 0 ? 1 / (1 + (distance / 14) ** 1.25) : 1;
    const dull = distance > 0 ? 1 / (1 + distance / 26) : 1;
    const lp = 5200 * dull + 900;
    const p = 0.94 + Math.random() * 0.12; // per-shot pitch variation
    const body = (freq: number, dur: number, gain: number, type: OscillatorType, end: number) =>
      this.tone(freq * p, dur, gain * att, type, end * p);

    switch (kind) {
      case "rifle":
        // mechanical transient
        this.noiseVoice(0.03, 0.5 * att, "highpass", 3400, 0.7, 0.0008);
        // chamber crack
        body(1500, 0.035, 0.34, "square", 700);
        body(210, 0.16, 0.4, "square", 62);
        // body + low thump
        this.noiseVoice(0.19, 0.44 * att, "lowpass", lp * 0.5, 0.8);
        this.tone(78 * p, 0.22, 0.3 * att, "sine", 40);
        // tail (echo in the environment, driven by the reverb send)
        this.noiseVoice(0.34, 0.16 * att, "bandpass", 1400, 0.6);
        break;
      case "pistol":
        this.noiseVoice(0.024, 0.42 * att, "highpass", 3200, 0.7, 0.0008);
        body(1300, 0.03, 0.26, "square", 620);
        this.noiseVoice(0.13, 0.3 * att, "bandpass", lp * 0.42, 0.9);
        this.tone(120 * p, 0.13, 0.24 * att, "sine", 60);
        break;
      case "smg":
        this.noiseVoice(0.02, 0.38 * att, "highpass", 3800, 0.8, 0.0006);
        body(1700, 0.03, 0.24, "square", 800);
        this.noiseVoice(0.09, 0.26 * att, "bandpass", lp * 0.55, 1);
        this.tone(140 * p, 0.09, 0.2 * att, "sine", 70);
        break;
      case "shotgun":
        // deep boom: hard transient, big low body, long smoky tail
        this.noiseVoice(0.05, 0.6 * att, "bandpass", 1800, 0.6, 0.001);
        this.tone(88 * p, 0.3, 0.62 * att, "sawtooth", 30);
        this.tone(172 * p, 0.2, 0.34 * att, "square", 55);
        this.noiseVoice(0.46, 0.5 * att, "lowpass", lp * 0.32, 0.7);
        this.noiseVoice(0.6, 0.2 * att, "bandpass", 900, 0.5);
        break;
      case "lmg":
        this.noiseVoice(0.03, 0.5 * att, "highpass", 3000, 0.7, 0.001);
        body(1200, 0.04, 0.36, "square", 500);
        this.tone(64 * p, 0.26, 0.46 * att, "square", 34);
        this.noiseVoice(0.32, 0.4 * att, "lowpass", lp * 0.45, 0.8);
        break;
      case "awp":
        // huge magnum crack + long report
        this.noiseVoice(0.06, 0.62 * att, "highpass", 2600, 0.6, 0.001);
        this.tone(160 * p, 0.2, 0.5 * att, "square", 45);
        this.tone(58 * p, 0.5, 0.5 * att, "sawtooth", 26);
        this.noiseVoice(0.7, 0.42 * att, "lowpass", lp * 0.3, 0.6);
        this.noiseVoice(0.9, 0.16 * att, "bandpass", 700, 0.4);
        break;
      case "knife":
        this.noiseVoice(0.1, 0.22, "highpass", 4200, 0.8);
        break;
    }
  }

  /** brass casing bouncing on the floor */
  casing() {
    this.init();
    const base = 2400 + Math.random() * 1600;
    for (let i = 0; i < 3; i++) {
      this.tone(base * (1 - i * 0.18), 0.05, 0.05 - i * 0.012, "triangle", base * 0.55, i * 0.075 + Math.random() * 0.02);
    }
  }

  // =================================================================
  // impacts
  // =================================================================
  impact(distance = 0, hard = false) {
    this.init();
    const att = distance > 0 ? 1 / (1 + distance / 12) : 1;
    this.noiseVoice(0.06, 0.26 * att, "bandpass", hard ? 3200 : 2200, 1.1, 0.0008);
    this.tone(hard ? 520 : 320, 0.05, 0.1 * att, "triangle", hard ? 240 : 140);
    if (!hard) this.noiseVoice(0.12, 0.12 * att, "lowpass", 700, 0.7, 0.002);
  }

  /** bullet biting into a body: wet thud with a short splat */
  flesh(distance = 0) {
    this.init();
    const att = distance > 0 ? 1 / (1 + distance / 14) : 1;
    this.noiseVoice(0.08, 0.34 * att, "lowpass", 900, 0.9, 0.001);
    this.noiseVoice(0.05, 0.2 * att, "bandpass", 2600, 1.4, 0.0015);
    this.tone(170, 0.07, 0.24 * att, "sine", 82);
  }

  /** crisp metallic ding for a headshot */
  headshot() {
    this.init();
    this.tone(1750, 0.09, 0.2, "triangle", 1250);
    this.tone(2350, 0.14, 0.14, "sine", 1500, 0.03);
    this.tone(3100, 0.1, 0.08, "sine", 2600, 0.05);
  }

  hurt() {
    this.init();
    this.tone(210, 0.22, 0.26, "sawtooth", 90);
    this.noiseVoice(0.24, 0.2, "lowpass", 620, 0.7, 0.002);
    this.tone(95, 0.3, 0.16, "sine", 60, 0.02);
  }

  death() {
    this.init();
    this.tone(150, 0.5, 0.3, "sawtooth", 60);
    this.noiseVoice(0.6, 0.24, "lowpass", 500, 0.6);
  }

  // =================================================================
  // movement
  // =================================================================
  footstep(volume = 0.25, surface: "sand" | "tile" | "metal" | "snow" = "sand") {
    this.init();
    const cfg = {
      sand: { f: 420, q: 1.0, tone: 120, td: 0.05 },
      tile: { f: 900, q: 1.4, tone: 260, td: 0.045 },
      metal: { f: 1500, q: 2.2, tone: 520, td: 0.07 },
      snow: { f: 650, q: 0.7, tone: 180, td: 0.09 },
    }[surface];
    this.noiseVoice(0.075, volume, "bandpass", cfg.f * (0.9 + Math.random() * 0.2), cfg.q, 0.002);
    this.tone(cfg.tone, cfg.td, volume * 0.5, "sine", cfg.tone * 0.6);
    if (surface === "sand") this.noiseVoice(0.1, volume * 0.5, "highpass", 2600, 0.7, 0.004);
  }

  land(volume = 0.3) {
    this.init();
    this.noiseVoice(0.12, volume, "lowpass", 500, 0.8, 0.002);
    this.tone(90, 0.1, volume * 0.5, "sine", 55);
  }

  // =================================================================
  // weapons handling
  // =================================================================
  reload(step: 0 | 1 | 2) {
    this.init();
    if (step === 0) {
      // magazine release + drop
      this.tone(420, 0.05, 0.13, "square", 200);
      this.noiseVoice(0.07, 0.24, "bandpass", 1500, 1.3, 0.001);
      this.noiseVoice(0.16, 0.16, "bandpass", 600, 1, 0.05);
    } else if (step === 1) {
      // fresh magazine seated
      this.noiseVoice(0.1, 0.3, "bandpass", 900, 1.2, 0.001);
      this.tone(200, 0.09, 0.16, "square", 120);
      this.tone(150, 0.06, 0.12, "sine", 90, 0.04);
    } else {
      // bolt / slide released
      this.tone(620, 0.05, 0.15, "square", 320);
      this.noiseVoice(0.1, 0.26, "highpass", 2600, 1.1, 0.001);
      this.tone(1000, 0.04, 0.08, "triangle", 500, 0.03);
    }
  }

  pumpAction() {
    this.init();
    this.noiseVoice(0.09, 0.28, "bandpass", 1100, 1.1, 0.001);
    this.noiseVoice(0.09, 0.26, "bandpass", 1500, 1.2, 0.001, "exp", 0.12);
    this.tone(240, 0.05, 0.12, "square", 150);
  }

  empty() {
    this.init();
    this.tone(1150, 0.035, 0.13, "square", 700);
    this.noiseVoice(0.05, 0.16, "highpass", 3800, 1, 0.001);
  }

  switchWeapon() {
    this.init();
    this.noiseVoice(0.07, 0.2, "bandpass", 2000, 1.2, 0.001);
    this.tone(700, 0.045, 0.1, "triangle", 1100);
    this.tone(300, 0.05, 0.07, "sine", 180, 0.03);
  }

  // =================================================================
  // grenades
  // =================================================================
  knifeWhoosh() {
    this.init();
    // airy swipe with a rising then falling filter sweep
    this.sweep(500, 2400, 0.2, 0.3, "bandpass", 1.1);
    this.sweep(2200, 700, 0.16, 0.14, "highpass", 0.8, 0.04);
  }

  knifeStab() {
    this.init();
    this.sweep(260, 900, 0.26, 0.36, "bandpass", 0.9);
    this.tone(150, 0.14, 0.14, "triangle", 80);
    this.noiseVoice(0.12, 0.12, "lowpass", 400, 0.8, 0.01);
  }

  knifeHit() {
    this.init();
    this.noiseVoice(0.11, 0.4, "lowpass", 780, 1.1, 0.001);
    this.tone(200, 0.1, 0.28, "sine", 72);
    this.tone(1250, 0.06, 0.1, "triangle", 520, 0.012);
  }

  pinPull() {
    this.init();
    this.tone(1650, 0.05, 0.14, "square", 900);
    this.noiseVoice(0.09, 0.2, "bandpass", 3200, 1.2, 0.001);
  }

  explosion(distance = 0) {
    this.init();
    const att = distance > 0 ? 1 / (1 + distance / 20) : 1;
    this.tone(64, 0.7, 0.6 * att, "sawtooth", 22);
    this.tone(120, 0.35, 0.3 * att, "square", 40);
    this.noiseVoice(0.9, 0.55 * att, "lowpass", 420 * (distance > 0 ? 0.5 : 1) + 200, 0.6, 0.002);
    this.noiseVoice(0.5, 0.3 * att, "bandpass", 1100, 0.5, 0.004);
    this.noiseVoice(1.6, 0.12 * att, "lowpass", 600, 0.4, 0.15); // rumble tail
  }

  flashbang(distance = 0) {
    this.init();
    const att = distance > 0 ? 1 / (1 + distance / 22) : 1;
    this.noiseVoice(0.35, 0.6 * att, "highpass", 2400, 0.6, 0.001);
    this.tone(2300, 0.3, 0.34 * att, "square", 320);
    this.tone(110, 0.5, 0.36 * att, "sine", 55, 0.02);
    this.noiseVoice(1.2, 0.14 * att, "bandpass", 1500, 0.4, 0.2);
  }

  smokePop() {
    this.init();
    this.tone(320, 0.18, 0.14, "triangle", 130);
    this.noiseVoice(1.6, 0.24, "highpass", 1900, 0.5, 0.01); // continuous hiss
    this.noiseVoice(0.7, 0.12, "bandpass", 900, 0.6, 0.4);
  }

  ragdoll() {
    this.init();
    this.noiseVoice(0.2, 0.3, "lowpass", 420, 0.7, 0.002);
    this.tone(120, 0.15, 0.2, "sine", 58);
    this.noiseVoice(0.3, 0.1, "bandpass", 800, 0.5, 0.02);
  }

  // =================================================================
  // UI
  // =================================================================
  buy() {
    this.init();
    this.tone(920, 0.06, 0.14, "square", 1300);
    this.tone(1380, 0.09, 0.1, "sine", 1700, 0.06);
  }

  deny() {
    this.init();
    this.tone(210, 0.12, 0.18, "square", 130);
    this.noiseVoice(0.1, 0.1, "lowpass", 500, 0.8, 0.002);
  }

  hitConfirm(strong = false) {
    this.init();
    // bright little "tk" that cuts through gunfire
    this.tone(strong ? 2100 : 1600, 0.05, strong ? 0.2 : 0.13, "triangle", strong ? 2600 : 2000);
    this.noiseVoice(0.04, 0.1, "highpass", 4200, 1, 0.0008);
  }

  roundStart(ct: boolean) {
    this.init();
    const notes = ct ? [523, 659, 784, 1046] : [392, 523, 659, 784];
    notes.forEach((n, i) => {
      this.tone(n, 0.42, 0.14, "triangle", n, i * 0.13);
      this.tone(n * 2, 0.2, 0.05, "sine", n * 2, i * 0.13);
    });
  }

  roundEnd(win: boolean) {
    this.init();
    const notes = win ? [784, 988, 1175, 1568] : [659, 523, 415, 294];
    notes.forEach((n, i) => this.tone(n, 0.45, 0.16, "sine", n, i * 0.15));
  }

  bombBeep() {
    this.init();
    this.tone(2100, 0.07, 0.16, "square", 1600);
    this.tone(3150, 0.05, 0.06, "sine", 2400, 0.01);
  }

  matchWin() {
    this.init();
    [523, 659, 784, 1046, 1318].forEach((n, i) => {
      this.tone(n, 0.5, 0.16, "sine", n, i * 0.14);
      this.tone(n * 1.5, 0.3, 0.06, "triangle", n * 1.5, i * 0.14 + 0.04);
    });
  }
}
