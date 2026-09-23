import * as THREE from "three";
import { AudioEngine } from "./audio";
import { Bot, buildHumanoid, buildNameTag, type BotHost, type Humanoid, type TargetInfo } from "./bots";
import type { NetPlayerState, NetSession, Snapshot } from "../net/session";
import { buildKnifeModel } from "./knifeModel";
import { type Collider, groundHeight, moveAndCollide, rayBox } from "./physics";
import { DEFAULT_SETTINGS, type Settings } from "../settings";
import type { HudSnapshot, KillFeedItem, Team } from "./types";
import { BUY_LIST, WEAPONS, botNames, type WeaponDef } from "./weapons";
import { gearLabel, t, weaponLabel, type Lang } from "../i18n";
import { MAPS, buildWorld, type MapDef, type Spawn, type WorldData } from "./world";

export interface GameEvent {
  type: "damage" | "hurt" | "banner" | "paused" | "buy" | "matchover" | "locked" | "lockfailed";
  amount?: number;
  headshot?: boolean;
  killed?: boolean;
  angle?: number;
  hp?: number;
  text?: string;
  sub?: string;
  ok?: boolean;
  paused?: boolean;
  result?: "win" | "lose";
  locked?: boolean;
  soft?: boolean;
  reason?: string;
}

export interface RadarRect {
  x1: number;
  x2: number;
  z1: number;
  z2: number;
  h: number;
}



export interface GameConfig {
  mapId: string;
  team: Team;
  name?: string;
  lang?: Lang;
  /** attached multiplayer session (host or client); omitted for single player */
  net?: NetSession | null;
}

export interface RemotePlayer {
  id: string;
  name: string;
  team: Team;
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
  targetX: number;
  targetZ: number;
  targetYaw: number;
  model: Humanoid;
  tag: THREE.Sprite;
  muzzleTimer: number;
}

interface EffectSprite {
  sprite: THREE.Sprite;
  life: number;
  vy: number;
  baseScale: number;
  grow: number;
  startLife: number;
  fadeMax?: number;
  maxOpacity?: number;
  ring?: { a: number; r0: number; speed: number };
  ringCenter?: { x: number; y: number; z: number };
  /** falling speed added per second (0 / undefined = floats, no gravity) */
  gravity?: number;
  /** height at which rising gas stops */
  ceiling?: number;
  minY?: number;
  fadeIn?: number;
  fadeOut?: number;
}

/**
 * Chrome refuses pointer-lock requests for ~1 second after an exit (it rejects
 * with "The user has exited the lock before this request was completed").
 * This timestamp is module level on purpose: a *new* Game instance must know
 * about an exit that happened in the previous match, otherwise "START MATCH"
 * fires its request straight into the cooldown window and the mouse never locks.
 */
let lastPointerExitAt = 0;
const LOCK_COOLDOWN_MS = 1500;

/**
 * When must a pointer-lock request be *scheduled* instead of fired?
 *  • inside the browser cooldown after an exit  -> wait it out
 *  • after a rejected attempt                   -> back off progressively
 *  • otherwise                                  -> fire right now (0)
 * Pure function so it can be unit-tested against the real browser rules.
 */
export function lockDelayMs(nowMs: number, lastExitMs: number, failures: number): number {
  const since = nowMs - lastExitMs;
  if (since < LOCK_COOLDOWN_MS) return LOCK_COOLDOWN_MS - since + 80;
  if (failures > 0) return 900 * Math.min(failures, 4) + 200;
  return 0;
}

/** exit pointer lock and remember when, so the next request waits it out */
export function exitPointerLockNow() {
  lastPointerExitAt = performance.now();
  document.exitPointerLock?.();
}

/**
 * Single source of truth for "may this match spawn bots?".
 * Multiplayer is pure PvP, so this must be false the moment a session exists —
 * the value is used by spawn logic, the AI loop, targeting and the HUD.
 */
export function botsAllowedIn(role: "off" | "host" | "client"): boolean {
  return role === "off";
}

const FREEZE_TIME = 10;
const ROUND_TIME = 130;
/** inspect animation length per weapon slot (3 = knife, 2 = pistol, 1 = rifle) */
const INSPECT_TIME: Record<number, number> = { 1: 1.4, 2: 1.3, 3: 1.2 };
const OVER_TIME = 5;
const WIN_ROUNDS = 8;
const MAX_MONEY = 16000;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

interface WeaponInstance {
  def: WeaponDef;
  mag: number;
  reserve: number;
}

export class Game implements BotHost {
  canvas: HTMLCanvasElement;
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  vmScene = new THREE.Scene();
  vmCamera: THREE.PerspectiveCamera;
  world!: WorldData;
  colliders: Collider[] = [];
  audio = new AudioEngine();
  settings: Settings = { ...DEFAULT_SETTINGS };

  // ---- player ----
  px = 0;
  py = 1.68;
  pz = -27.5;
  private feetY = 0;
  pvx = 0;
  pvy = 0;
  pvz = 0;
  yaw = Math.PI;
  pitch = 0;
  roll = 0;
  onGround = true;
  crouching = false;
  alive = true;
  hp = 100;
  armor = 0;
  helmet = false;
  money = 800;
  kills = 0;
  deaths = 0;
  headshots = 0;
  shotsFired = 0;
  shotsHit = 0;
  team: Team = "ct";

  // weapon state
  private inventory = new Map<number, WeaponInstance>();
  private activeSlot = 2;
  private fireTimer = 0;
  private reloadTimer = 0;
  private deployTimer = 0;
  private shotsInBurst = 0;
  private scoped = false;
  private shotPressed = false;
  private heavyPressed = false;
  private triggerHeld = false;
  private knifeTimer = 0;
  private knifeHeavy = false;
  private grenadeCooldown = 0;
  private pumpTimer = 0;
  flashBlind = 0;
  private flashBlindMax = 0.001;
  private grenades: { id: number; kind: "he" | "flash" | "smoke"; mesh: THREE.Mesh; vel: THREE.Vector3; timer: number; ownerTeam: Team }[] = [];
  private explosionLights: { light: THREE.PointLight; life: number }[] = [];
  private smokes: EffectSprite[] = [];
  private flashStars: EffectSprite[] = [];
  private inspectTimer = 0;
  private bobT = 0;
  private recoilRecoverP = 0;
  private recoilRecoverY = 0;
  private vmRecoil = 0;
  private vmKick = 0;
  private lastDamageAngle = 0;
  private hurtFlash = 0;
  private hitFlash = 0;
  private hitMarker = 0;
  private hitMarkerHead = false;

  // input
  private keys = new Set<string>();
  private lookDx = 0;
  private lookDy = 0;
  locked = false;
  paused = true;
  /** true while V released the mouse without pausing the match */
  private softUnlock = false;

  // round
  round = 1;
  scoreCT = 0;
  scoreT = 0;
  roundState: "freeze" | "live" | "over" | "matchover" = "freeze";
  roundTimer = FREEZE_TIME;
  banner: string | null = null;
  bannerSub: string | null = null;
  private bannerTimer = 6;
  matchResult: "win" | "lose" | null = null;

  bots: Bot[] = [];
  spawns!: { player: Spawn; ct: Spawn[]; t: Spawn[] };
  showScores = false;
  /** multiplayer: true while the next-map vote is on screen (input is frozen) */
  voting = false;
  private scores = new Map<string, { name: string; team: Team; kills: number; deaths: number; isPlayer: boolean }>();
  private killfeed: KillFeedItem[] = [];
  private killfeedId = 1;
  private botFireTimes = new Map<number, number>();

  // effects
  private tracerPool: { line: THREE.Line; life: number }[] = [];
  private impactPool: { sprite: THREE.Sprite; life: number; vy: number }[] = [];
  private decalPool: { mesh: THREE.Mesh; life: number }[] = [];
  private muzzleLight: THREE.PointLight;
  private muzzleTimer = 0;
  private vmGroup = new THREE.Group();
  private vmModels = new Map<string, THREE.Group>();
  private vmMuzzle = new THREE.Object3D();
  private vmFlash: THREE.Mesh;

  private sun: THREE.DirectionalLight | null = null;
  /** glowing materials collected once so "bloom" can be faked without post-processing */
  private glowMats: { mat: THREE.MeshStandardMaterial; base: number }[] = [];
  private frameErrorLogged = false;
  /** set when init() could not finish — shown by the UI instead of a black screen */
  initError: string | null = null;
  private dust: THREE.Sprite[] = [];
  /** transient "you hit someone" glow used by the HUD */
  hitGlow = 0;
  private hitGlowDecay = 1.6;
  /** free-cam (spectator) position, active while the player is dead */
  private spectPos: THREE.Vector3 | null = null;
  // ---- multiplayer ----
  net: NetSession | null = null;
  netRole: "off" | "host" | "client" = "off";
  /** remote human players, keyed by their network id */
  remotes = new Map<string, RemotePlayer>();
  /** true while the chat input has focus: all gameplay input is suspended */
  chatOpen = false;
  onChat: ((msg: { from: string; team: Team; text: string; scope: "all" | "team"; self?: boolean }) => void) | null = null;
  private netGrenadeMeshes = new Map<number, THREE.Mesh>();
  private nextGrenadeId = 1;
  private netUnsubscribe: (() => void) | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private netSendTimer = 0;
  private netShotSinceLast = 0;
  private netHitBatch: { botId: number; dmg: number; head: boolean; playerId?: string }[] = [];
  private hudTimer = 0;
  private lastTime = 0;
  private raf = 0;
  private disposed = false;

  onHud: (h: HudSnapshot) => void = () => {};
  onEvent: (e: GameEvent) => void = () => {};

  private L(key: string, vars?: Record<string, string | number>) {
    return t(this.lang, key, vars);
  }

  /** localized weapon label (HUD + killfeed + buy toasts) */
  weaponLabel(def: WeaponDef) {
    return weaponLabel(def, this.lang);
  }

  get nav() {
    return this.world.nav;
  }

  get roundLive() {
    return this.roundState === "live";
  }

  get difficulty() {
    return this.settings.difficulty;
  }

  /** how hard bot bullets hit (0.70 easy .. 0.92 expert) */
  get botDamageScale() {
    return 0.45 + 0.4 * this.settings.difficulty;
  }

  /** accuracy multiplier: easy bots miss much more often */
  get botAccuracyMul() {
    return 1.55 - 0.55 * this.settings.difficulty;
  }

  /** reaction-time multiplier (easy bots are slow to notice you) */
  get botReactionMul() {
    return 1.5 - 0.5 * this.settings.difficulty;
  }

  /** current whiteout strength after the fade curve (read by the HUD) */
  get flashAmount() {
    if (this.flashBlind <= 0 || this.flashBlindMax <= 0) return 0;
    const t = this.flashBlind / this.flashBlindMax; // 1 -> 0
    // hold strong for the first ~35 %, then ease out smoothly
    const shaped = t > 0.65 ? 1 : Math.pow(t / 0.65, 1.35);
    return shaped * Math.min(1, this.flashBlindMax / 2.6);
  }

  config: GameConfig;
  mapDef: MapDef;
  playerName = "PLAYER";
  lang: Lang = "en";
  private objectives: Record<Team, { x: number; z: number }[]> = { ct: [], t: [] };

  constructor(canvas: HTMLCanvasElement, config: GameConfig = { mapId: "dust", team: "ct" }) {
    this.canvas = canvas;
    this.config = config;
    this.mapDef = MAPS.find((m) => m.id === config.mapId) ?? MAPS[0];
    this.team = config.team;
    if (config.name && config.name.trim()) this.playerName = config.name.trim().slice(0, 16);
    this.lang = config.lang ?? "en";
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.6));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.autoClear = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.camera = new THREE.PerspectiveCamera(76, 1, 0.06, 900);
    this.camera.rotation.order = "YXZ";
    this.vmCamera = new THREE.PerspectiveCamera(62, 1, 0.01, 6);
    this.vmCamera.position.set(0, 0, 0);

    this.muzzleLight = new THREE.PointLight(0xffd48a, 0, 14, 2);
    this.muzzleLight.position.set(0, 0, -0.8);

    this.vmFlash = new THREE.Mesh(
      new THREE.PlaneGeometry(0.42, 0.42),
      new THREE.MeshBasicMaterial({
        color: 0xffe6a0,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        opacity: 0.9,
      }),
    );
    this.vmFlash.visible = false;
  }

  // =====================================================================
  // setup
  // =====================================================================
  init() {
    try {
      this.initInternal();
    } catch (err) {
      // A failure here used to leave a silent black screen. Now we surface it
      // and still start the loop with a cleared frame so the UI stays usable.
      console.error("Inhibitor: init failed", err);
      this.initError = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      this.renderer.setClearColor(0x18202b, 1);
      this.renderer.clear();
    } finally {
      this.lastTime = performance.now();
      this.loop();
    }
  }

  private initInternal() {
    // a session handed in via the game config must exist *before* the first
    // round is built, otherwise single-player bots would be created in a PvP match
    if (this.config.net) this.attachNet(this.config.net);
    const scene = this.scene;
    const theme = this.mapDef.theme;
    scene.background = new THREE.Color(theme.clear);
    scene.fog = new THREE.Fog(theme.fogColor, theme.fogNear, theme.fogFar);
    this.renderer.setClearColor(theme.clear, 1);

    const hemi = new THREE.HemisphereLight(theme.hemiSky, theme.hemiGround, theme.hemiIntensity);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(theme.sunColor, theme.sunIntensity);
    this.sun = sun;
    sun.position.set(80 * theme.sunHigh, 60 + 70 * theme.sunHigh, -55);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const d = this.mapDef.size * 1.5;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 500;
    sun.shadow.bias = -0.0006;
    scene.add(sun);
    const fill = new THREE.DirectionalLight(0xdce6ff, 0.3);
    fill.position.set(-30, 30, 40);
    scene.add(fill);

    this.world = buildWorld(scene, this.mapDef);
    this.collectGlowMaterials();
    this.buildDustMotes();
    this.colliders = this.world.colliders;
    const ownSpawns = this.team === "ct" ? this.world.ctSpawns : this.world.tSpawns;
    const otherSpawns = this.team === "ct" ? this.world.tSpawns : this.world.ctSpawns;
    this.spawns = { player: ownSpawns[0], ct: this.world.ctSpawns, t: this.world.tSpawns };
    this.ownSpawnList = ownSpawns;
    this.enemySpawnList = otherSpawns;
    this.computeObjectives();

    // ---- view model scene ----
    const vmHemi = new THREE.HemisphereLight(0xffffff, 0x404040, 1.1);
    const vmDir = new THREE.DirectionalLight(0xffffff, 1.4);
    vmDir.position.set(0.6, 1.2, 0.8);
    this.vmScene.add(vmHemi, vmDir);
    this.vmScene.add(this.vmGroup);
    for (const id of Object.keys(WEAPONS)) {
      const model = this.buildViewModel(WEAPONS[id]);
      // ---- sanity net: a viewmodel may never exceed ~1.3 m in any axis -------
      // (a mis-scaled cone once made the knife 2 m tall and nobody noticed for
      //  several releases; this check reports it the moment it happens)
      model.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      if (Math.max(size.x, size.y, size.z) > 1.3) {
        console.warn(
          `Inhibitor: viewmodel "${id}" is out of scale (${size.x.toFixed(2)}×${size.y.toFixed(2)}×${size.z.toFixed(2)} m)`,
        );
      }
      this.vmModels.set(id, model);
    }
    this.vmMuzzle.add(this.vmFlash);
    this.vmMuzzle.position.set(0, 0.05, -0.5);
    this.vmMuzzle.visible = false;

    // ---- effects pools ----
    for (let i = 0; i < 26; i++) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6), 3));
      const mat = new THREE.LineBasicMaterial({ color: 0xffe9a8, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending });
      const line = new THREE.Line(geo, mat);
      line.visible = false;
      line.frustumCulled = false;
      scene.add(line);
      this.tracerPool.push({ line, life: 0 });
    }
    const impactTex = this.makeSpriteTexture("#efd9a8");
    const bloodTex = this.makeSpriteTexture("#8c1d18");
    for (let i = 0; i < 60; i++) {
      const mat = new THREE.SpriteMaterial({
        map: i % 3 === 0 ? bloodTex : impactTex,
        transparent: true,
        depthWrite: false,
        color: 0xffffff,
      });
      const s = new THREE.Sprite(mat);
      s.visible = false;
      s.scale.setScalar(0.14);
      scene.add(s);
      this.impactPool.push({ sprite: s, life: 0, vy: 0 });
    }
    const decalGeo = new THREE.PlaneGeometry(0.22, 0.22);
    for (let i = 0; i < 40; i++) {
      const mesh = new THREE.Mesh(
        decalGeo,
        new THREE.MeshBasicMaterial({ color: 0x241c14, transparent: true, opacity: 0.75, depthWrite: false }),
      );
      mesh.visible = false;
      scene.add(mesh);
      this.decalPool.push({ mesh, life: 0 });
    }

    this.resetPlayer(true);
    this.startRound(1);
    this.banner = this.L("banner.matchStart");
    this.bannerSub = this.L("banner.matchStartSub");
    this.bannerTimer = 5;
    try {
      this.audio.setVolume(this.settings.volume);
    } catch (err) {
      console.warn("Inhibitor: audio volume setup failed", err);
    }
    // itch.io hosts the game inside an iframe whose size can change without a
    // window resize event — watch the canvas box itself as well.
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.canvas);
    }
    this.bindInput();
    this.resize();
  }

  /** ejected brass casings: tiny gold boxes with a short physics life */
  private casings: { mesh: THREE.Mesh; vel: THREE.Vector3; life: number; spin: number }[] = [];

  private spawnCasing(pos: THREE.Vector3, vel: THREE.Vector3) {
    if (this.casings.length > 40) return;
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.012, 0.012, 0.03),
      new THREE.MeshStandardMaterial({ color: 0xd8b25a, roughness: 0.25, metalness: 0.95 }),
    );
    mesh.position.copy(pos);
    this.scene.add(mesh);
    this.casings.push({ mesh, vel: vel.clone(), life: 1.4, spin: 12 + Math.random() * 14 });
  }

  private updateCasings(dt: number) {
    for (let i = this.casings.length - 1; i >= 0; i--) {
      const c = this.casings[i];
      c.life -= dt;
      c.vel.y -= 18 * dt;
      c.mesh.position.addScaledVector(c.vel, dt);
      c.mesh.rotation.x += c.spin * dt;
      c.mesh.rotation.z += c.spin * 0.6 * dt;
      if (c.mesh.position.y < 0.02) {
        c.mesh.position.y = 0.02;
        c.vel.set(0, 0, 0);
        c.life = Math.min(c.life, 0.4);
      }
      if (c.life <= 0) {
        this.scene.remove(c.mesh);
        (c.mesh.geometry as THREE.BufferGeometry).dispose();
        (c.mesh.material as THREE.Material).dispose();
        this.casings.splice(i, 1);
      }
    }
  }

  /** collect every emissive material in the scene so we can boost the glow */
  private collectGlowMaterials() {
    this.glowMats = [];
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (mat && (mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
        const m = mat as THREE.MeshStandardMaterial;
        if (m.emissive && (m.emissive.r > 0.01 || m.emissive.g > 0.01 || m.emissive.b > 0.01)) {
          this.glowMats.push({ mat: m, base: m.emissiveIntensity });
        }
      }
    });
  }

  /** "glow" quality step: brighter emissives instead of an unstable bloom pass */
  private applyGlow(level: number) {
    for (const g of this.glowMats) g.mat.emissiveIntensity = g.base * level;
  }


  /** slow drifting motes that make the maps feel alive (High / Ultra only) */
  private buildDustMotes() {
    const tex = this.makeSpriteTexture("#ffffff");
    const spread = this.mapDef.size + 6;
    for (let i = 0; i < 90; i++) {
      const s = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0.16, depthWrite: false, color: 0xfff0d8 }),
      );
      s.position.set((Math.random() - 0.5) * spread * 2, 1 + Math.random() * 14, (Math.random() - 0.5) * spread * 2);
      s.scale.setScalar(0.06 + Math.random() * 0.09);
      this.scene.add(s);
      this.dust.push(s);
    }
  }

  private updateDustMotes(dt: number) {
    const visible = this.settings.graphics === "high" || this.settings.graphics === "ultra";
    for (let i = 0; i < this.dust.length; i++) {
      const d = this.dust[i];
      d.visible = visible;
      if (!visible) continue;
      d.position.y += dt * 0.16;
      d.position.x += Math.sin(performance.now() * 0.0002 + i) * dt * 0.35;
      d.position.z += Math.cos(performance.now() * 0.00017 + i * 2) * dt * 0.3;
      if (d.position.y > 16) d.position.y = 0.8;
    }
  }

  private makeSpriteTexture(color: string) {
    const c = document.createElement("canvas");
    c.width = c.height = 32;
    const ctx = c.getContext("2d")!;
    const grd = ctx.createRadialGradient(16, 16, 0, 16, 16, 15);
    grd.addColorStop(0, color);
    grd.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, 32, 32);
    const tex = new THREE.CanvasTexture(c);
    return tex;
  }

  /**
   * First-person knife — the model lives in `knifeModel.ts` so it can be
   * rasterised and inspected by the geometry audit (that is how the "tall bar"
   * artefacts were finally found: the guard was taller than the whole blade).
   */
  private buildKnife(): THREE.Group {
    const g = buildKnifeModel();
    // pose: blade forward, canted so the flat of the blade faces the camera
    g.position.set(0.02, -0.055, 0.1);
    g.rotation.set(0.1, -0.16, 0.04);
    return g;
  }

  private buildViewModel(def: WeaponDef): THREE.Group {
    const g = new THREE.Group();

    // ---- materials: blued steel, polymer, walnut wood, chrome, gloves ----
    const steel = new THREE.MeshStandardMaterial({ color: 0x474c55, roughness: 0.3, metalness: 0.95 });
    const black = new THREE.MeshStandardMaterial({ color: 0x1b1d22, roughness: 0.44, metalness: 0.78 });
    const poly = new THREE.MeshStandardMaterial({ color: 0x2a2e36, roughness: 0.74, metalness: 0.16 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x8b5522, roughness: 0.58, metalness: 0.05 });
    const woodDark = new THREE.MeshStandardMaterial({ color: 0x5e3a19, roughness: 0.66, metalness: 0.05 });
    const tan = new THREE.MeshStandardMaterial({ color: 0x9b8a6b, roughness: 0.72, metalness: 0.12 }); // FDE / desert furniture
    const od = new THREE.MeshStandardMaterial({ color: 0x4a5240, roughness: 0.78, metalness: 0.12 }); // olive drab
    const gunmetal = new THREE.MeshStandardMaterial({ color: 0x2f333b, roughness: 0.22, metalness: 0.97 });
    const rubber = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 1, metalness: 0.02 });
    const white = new THREE.MeshStandardMaterial({ color: 0xeef2f6, roughness: 0.24, metalness: 0.55 });
    const whiteMatte = new THREE.MeshStandardMaterial({ color: 0xdde3ea, roughness: 0.42, metalness: 0.3 });
    const gold = new THREE.MeshStandardMaterial({ color: 0xe0b455, roughness: 0.28, metalness: 0.9 });
    const glove = new THREE.MeshStandardMaterial({ color: 0x2b2e35, roughness: 0.88, metalness: 0.04 });
    const lensMat = new THREE.MeshStandardMaterial({
      color: 0x123444,
      roughness: 0.08,
      metalness: 0.5,
      emissive: 0x0e2d3d,
      emissiveIntensity: 0.6,
    });

    const box = (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      m: THREE.Material,
      rx = 0,
      rz = 0,
    ) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      mesh.position.set(x, y, z);
      mesh.rotation.set(rx, 0, rz);
      g.add(mesh);
      return mesh;
    };
    const cyl = (r: number, len: number, x: number, y: number, z: number, m: THREE.Material, axis: "z" | "x" | "y" = "z") => {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 14), m);
      mesh.position.set(x, y, z);
      if (axis === "z") mesh.rotation.x = Math.PI / 2;
      else if (axis === "x") mesh.rotation.z = Math.PI / 2;
      g.add(mesh);
      return mesh;
    };
    // gloved shooting hand + forearm
    const hand = (x: number, y: number, z: number, rotX: number) => {
      box(0.085, 0.11, 0.13, x, y, z, glove, rotX);
      box(0.075, 0.05, 0.1, x, y + 0.05, z - 0.02, glove, rotX);
      box(0.105, 0.105, 0.5, x + 0.055, y - 0.14, z + 0.27, glove, -0.32);
    };

    if (def.slot === 3) {
      g.add(this.buildKnife());
    } else if (def.slot === 2) {
      const deagle = def.id === "deagle";
      const usp = def.id === "usp";
      if (deagle) {
        // ---- Desert Eagle: big white slide, hexagonal top rib, gold accents ----
        const slideY = 0.055;
        // massive slide plate (taller and longer than any other pistol)
        box(0.072, 0.125, 0.4, 0, slideY, -0.12, white);
        // triangular/hard-edged slide flanks (the Deagle's signature shape)
        box(0.08, 0.06, 0.34, 0, slideY + 0.02, -0.14, whiteMatte);
        // hexagonal barrel housing on top of the slide
        cyl(0.042, 0.36, 0, slideY + 0.045, -0.16, white);
        box(0.062, 0.03, 0.34, 0, slideY + 0.062, -0.16, whiteMatte);
        // ventilated sight rib + deep top groove
        box(0.024, 0.026, 0.28, 0, slideY + 0.085, -0.18, whiteMatte);
        for (let i = 0; i < 6; i++) box(0.03, 0.022, 0.016, 0, slideY + 0.09, -0.08 - i * 0.044, gold);
        // serrations at the rear of the slide
        for (let i = 0; i < 5; i++) box(0.076, 0.09, 0.012, 0, slideY, 0.03 + i * 0.022, black);
        // muzzle brake + barrel crown
        cyl(0.032, 0.08, 0, slideY + 0.03, -0.38, white);
        cyl(0.02, 0.1, 0, slideY + 0.03, -0.44, black);
        // frame + dust cover rail
        box(0.06, 0.055, 0.3, 0, -0.012, -0.1, whiteMatte);
        box(0.032, 0.016, 0.14, 0, -0.036, -0.2, black);
        // trigger guard (open loop)
        box(0.026, 0.016, 0.09, 0, -0.055, -0.02, whiteMatte);
        box(0.03, 0.05, 0.016, 0, -0.028, -0.062, whiteMatte);
        box(0.03, 0.02, 0.05, 0, -0.05, -0.075, whiteMatte);
        // grip with gold medallion + magazine floor plate
        box(0.056, 0.18, 0.09, 0, -0.115, 0.075, whiteMatte, 0.3);
        box(0.058, 0.03, 0.05, 0, -0.2, 0.11, black);
        const medal = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.062, 12), gold);
        medal.rotation.z = Math.PI / 2;
        medal.position.set(0, -0.115, 0.08);
        g.add(medal);
        // sights
        box(0.058, 0.03, 0.024, 0, slideY + 0.105, 0.05, black);
        box(0.014, 0.028, 0.022, 0, slideY + 0.105, -0.28, black);
        hand(0, -0.115, 0.075, 0.28);
      } else {
        const slideMat = usp ? steel : black;
        const frameMat = poly;
        // slide
        box(0.055, 0.085, 0.29, 0, 0.05, -0.09, slideMat);
        box(0.056, 0.016, 0.07, 0, 0.05, 0.03, black); // serrations
        // frame + rail
        box(0.05, 0.05, 0.2, 0, -0.008, -0.05, frameMat);
        box(0.03, 0.014, 0.1, 0, -0.032, -0.16, black);
        // barrel + suppresser (USP-S)
        cyl(0.015, 0.12, 0, 0.05, -0.25, black);
        cyl(0.019, 0.03, 0, 0.05, -0.31, black); // crown
        if (usp) cyl(0.034, 0.2, 0, 0.05, -0.4, black);
        // grip, trigger guard, magazine base
        box(0.05, 0.16, 0.08, 0, -0.1, 0.05, frameMat, 0.22);
        box(0.052, 0.03, 0.082, 0, -0.16, 0.055, rubber, 0.22); // grip tape
        box(0.042, 0.014, 0.07, 0, -0.045, -0.02, black);
        box(0.048, 0.026, 0.05, 0, -0.175, 0.065, black);
        // sights
        box(0.05, 0.022, 0.018, 0, 0.1, 0.045, black);
        box(0.012, 0.024, 0.018, 0, 0.1, -0.2, black);
        hand(0, -0.1, 0.05, 0.22);
      }
    } else if (def.id === "mp5") {
      box(0.072, 0.115, 0.44, 0, 0.025, -0.08, poly); // receiver
      box(0.076, 0.03, 0.2, 0, 0.075, -0.16, tan); // tan top rail cover
      box(0.078, 0.02, 0.1, 0, -0.03, -0.3, rubber); // rubber handguard pad
      box(0.06, 0.03, 0.2, 0, 0.092, -0.2, black); // top rail
      cyl(0.03, 0.16, 0, 0.025, -0.36, steel); // barrel shroud
      cyl(0.046, 0.22, 0, 0.025, -0.54, black); // suppressor
      box(0.045, 0.2, 0.08, 0, -0.13, -0.02, black, 0.14); // curved magazine
      box(0.045, 0.1, 0.08, 0, -0.29, 0.02, black, 0.5);
      box(0.05, 0.13, 0.075, 0, -0.1, 0.14, poly, 0.2); // pistol grip
      box(0.06, 0.075, 0.1, 0, -0.13, -0.34, poly); // foregrip
      box(0.02, 0.022, 0.2, -0.032, 0.045, 0.26, steel); // stock rods
      box(0.02, 0.022, 0.2, 0.032, 0.045, 0.26, steel);
      box(0.055, 0.075, 0.035, 0, 0.01, 0.36, poly); // butt plate
      box(0.05, 0.045, 0.05, 0, 0.115, 0.02, black); // rear sight
      hand(0, -0.1, 0.14, 0.2);
      box(0.07, 0.07, 0.12, 0, -0.13, -0.34, glove); // support hand
      box(0.1, 0.1, 0.42, 0.06, -0.24, -0.14, glove, -0.12);
    } else if (def.id === "nova" || def.id === "xm1014") {
      const semi = def.id === "xm1014";
      const tube = semi ? 0.34 : 0.46;
      // receiver + barrel
      box(0.07, 0.13, 0.42, 0, 0.02, -0.06, black);
      cyl(0.026, 0.5, 0, 0.05, -0.5, steel);
      cyl(0.021, tube, 0, -0.02, -0.44, steel); // magazine tube
      cyl(0.03, 0.05, 0, 0.05, -0.77, black); // muzzle ring
      // pump grip (slides with the pump action)
      box(0.085, 0.085, 0.17, 0, -0.02, -0.42, wood);
      box(0.088, 0.014, 0.16, 0, 0.026, -0.42, woodDark); // forend top shadow line
      box(0.05, 0.05, 0.04, 0.038, 0.02, 0.06, gold); // brass loading port
      for (let i = 0; i < 4; i++) box(0.09, 0.014, 0.02, 0, -0.02, -0.36 - i * 0.04, black);
      // wooden stock + grip
      box(0.055, 0.13, 0.1, 0, -0.11, 0.02, wood, 0.18);
      box(0.06, 0.11, 0.34, 0, -0.02, 0.22, wood, -0.06);
      box(0.062, 0.12, 0.05, 0, -0.06, 0.4, wood);
      // shell carrier + bead sight
      box(0.03, 0.03, 0.14, 0, 0.09, -0.1, black);
      box(0.012, 0.022, 0.014, 0, 0.085, -0.72, gold);
      if (semi) {
        box(0.075, 0.06, 0.22, 0, 0.02, -0.3, poly); // heat shield
        for (let i = 0; i < 5; i++) box(0.078, 0.012, 0.012, 0, 0.05, -0.22 - i * 0.035, black);
      }
      hand(0, -0.11, 0.02, 0.2);
      box(0.075, 0.075, 0.16, 0, -0.03, -0.42, glove); // support hand on the pump
      box(0.1, 0.1, 0.44, 0.06, -0.2, -0.2, glove, -0.1);
    } else if (def.id === "m249") {
      // ---- M249: boxy LMG with a massive ammo box and folded bipod ----
      box(0.09, 0.15, 0.52, 0, 0.02, -0.1, black); // receiver
      box(0.094, 0.02, 0.3, 0, 0.098, -0.14, tan); // tan feed cover plate
      box(0.05, 0.14, 0.08, -0.04, -0.12, 0.14, rubber, 0.2); // rubber grip wrap
      box(0.075, 0.03, 0.4, 0, 0.1, -0.2, steel); // top rail / feed tray cover
      cyl(0.022, 0.62, 0, 0.045, -0.66, steel); // barrel
      cyl(0.03, 0.16, 0, 0.045, -0.44, black); // gas block
      // perforated barrel shroud
      for (let i = 0; i < 4; i++) cyl(0.034, 0.03, 0, 0.045, -0.5 - i * 0.06, black);
      cyl(0.035, 0.09, 0, 0.045, -1.0, black); // flash hider
      // ammo box with visible belt
      box(0.12, 0.17, 0.26, 0.0, -0.14, -0.02, poly);
      box(0.1, 0.03, 0.06, 0.0, -0.02, 0.06, gold); // brass rounds
      box(0.04, 0.06, 0.2, -0.07, 0.02, -0.05, gold);
      // bipod legs
      for (const s of [1, -1]) {
        box(0.02, 0.26, 0.02, s * 0.05, 0.02, -0.5, steel, 0.5, s * 0.35);
      }
      // carry handle + grip + stock
      box(0.03, 0.08, 0.2, 0, 0.14, 0.0, black);
      box(0.05, 0.14, 0.08, 0, -0.12, 0.14, poly, 0.2);
      box(0.07, 0.13, 0.3, 0, 0.02, 0.3, poly);
      box(0.07, 0.1, 0.05, 0, -0.03, 0.45, poly);
      box(0.05, 0.05, 0.06, 0, 0.11, 0.02, black);
      hand(0, -0.12, 0.14, 0.2);
      box(0.085, 0.085, 0.18, 0, -0.06, -0.34, glove);
      box(0.11, 0.1, 0.46, 0.06, -0.2, -0.24, glove, -0.1);
    } else if (def.id === "galil") {
      // ---- Galil AR: 35-round curved mag, carry handle, folding stock ----
      box(0.075, 0.125, 0.46, 0, 0.02, -0.04, steel);
      box(0.06, 0.07, 0.2, 0, 0.03, -0.38, od); // olive handguard
      box(0.064, 0.016, 0.18, 0, 0.062, -0.38, black); // heat rib
      cyl(0.014, 0.3, 0, 0.05, -0.58, black);
      cyl(0.02, 0.06, 0, 0.05, -0.73, black);
      box(0.03, 0.06, 0.22, 0, 0.115, -0.06, steel); // carry handle
      box(0.05, 0.06, 0.06, 0, 0.115, -0.42, black); // front sight tower
      box(0.03, 0.02, 0.2, 0, 0.1, 0.08, black);
      box(0.028, 0.05, 0.16, 0, 0.12, -0.3, black);
      box(0.055, 0.06, 0.07, 0, 0.045, -0.3, black);
      // 35-round curved magazine
      box(0.05, 0.24, 0.1, 0, -0.16, -0.05, gunmetal, 0.16);
      box(0.05, 0.12, 0.1, 0, -0.36, 0.0, poly, 0.6);
      box(0.055, 0.14, 0.08, 0, -0.12, 0.13, poly, 0.22);
      // side-folding skeleton stock
      box(0.03, 0.035, 0.34, 0.03, 0.04, 0.28, steel);
      box(0.03, 0.035, 0.34, -0.03, 0.04, 0.28, steel);
      box(0.09, 0.1, 0.05, 0, 0.01, 0.44, steel);
      hand(0, -0.12, 0.13, 0.22);
      box(0.07, 0.07, 0.15, 0, -0.02, -0.36, glove);
      box(0.1, 0.1, 0.44, 0.06, -0.2, -0.2, glove, -0.1);
    } else if (def.id === "scar20") {
      // ---- SCAR-20: long square receiver, high rails, thumbhole stock ----
      box(0.07, 0.135, 0.62, 0, 0.02, -0.12, tan);
      box(0.074, 0.03, 0.4, 0, -0.05, -0.2, black); // dark belly panel
      box(0.082, 0.05, 0.4, 0, 0.095, -0.2, poly);
      box(0.085, 0.02, 0.34, 0, 0.125, -0.22, steel); // rail
      cyl(0.017, 0.5, 0, 0.045, -0.75, steel); // long barrel
      cyl(0.026, 0.12, 0, 0.045, -1.02, black); // muzzle brake
      box(0.05, 0.03, 0.2, 0, 0.1, -0.6, steel); // handguard rail section
      for (let i = 0; i < 6; i++) box(0.056, 0.014, 0.014, 0, 0.115, -0.5 - i * 0.04, black);
      // big optic
      cyl(0.042, 0.3, 0, 0.16, -0.1, black);
      cyl(0.052, 0.07, 0, 0.16, -0.26, black);
      cyl(0.052, 0.07, 0, 0.16, 0.06, black);
      cyl(0.045, 0.01, 0, 0.16, -0.3, lensMat);
      box(0.03, 0.05, 0.08, 0, 0.13, -0.02, steel);
      box(0.032, 0.05, 0.08, 0, 0.13, -0.2, steel);
      box(0.05, 0.18, 0.08, 0, -0.12, -0.04, poly, 0.05); // 20-round mag
      box(0.055, 0.14, 0.085, 0, -0.11, 0.16, poly, 0.2);
      // thumbhole stock
      box(0.07, 0.15, 0.3, 0, 0.0, 0.34, poly);
      box(0.075, 0.1, 0.05, 0, -0.05, 0.5, poly);
      box(0.05, 0.1, 0.1, 0, 0.09, 0.32, poly);
      hand(0, -0.11, 0.16, 0.2);
      box(0.07, 0.07, 0.16, 0, -0.03, -0.56, glove);
      box(0.1, 0.1, 0.44, 0.06, -0.2, -0.34, glove, -0.1);
    } else if (def.id === "he" || def.id === "flash" || def.id === "smoke") {
      // ---- grenade in hand: sphere body, pin, and a thrown-thumb pose ----
      const bodyMat =
        def.id === "he"
          ? new THREE.MeshStandardMaterial({ color: 0x3f4a2f, roughness: 0.7, metalness: 0.25 })
          : def.id === "flash"
            ? new THREE.MeshStandardMaterial({ color: 0x9aa2ad, roughness: 0.45, metalness: 0.7 })
            : new THREE.MeshStandardMaterial({ color: 0x2f5d8a, roughness: 0.55, metalness: 0.5 });
      const ball = new THREE.Mesh(new THREE.SphereGeometry(0.075, 16, 12), bodyMat);
      ball.position.set(0, 0.01, -0.1);
      g.add(ball);
      if (def.id === "he") {
        for (let i = 0; i < 4; i++) {
          const ring = new THREE.Mesh(new THREE.BoxGeometry(0.155, 0.012, 0.155), black);
          ring.position.set(0, 0.01, -0.1);
          ring.rotation.x = i * 0.4 - 0.6;
          ring.rotation.z = i * 0.3;
          g.add(ring);
        }
      }
      box(0.03, 0.045, 0.03, 0, 0.085, -0.1, steel); // fuse cap
      const pinRing = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.006, 6, 12), gold);
      pinRing.position.set(0.045, 0.085, -0.1);
      pinRing.rotation.y = Math.PI / 2;
      g.add(pinRing);
      // spoon lever
      box(0.03, 0.075, 0.012, 0, 0.05, -0.045, steel, 0.3);
      hand(0, -0.03, -0.02, 0.15);
    } else if (def.id === "ak47") {
      box(0.07, 0.115, 0.46, 0, 0.02, -0.04, steel); // receiver
      box(0.062, 0.08, 0.2, 0, 0.028, -0.36, wood); // wooden handguard
      box(0.05, 0.05, 0.24, 0, 0.075, -0.36, wood, 0, 0); // handguard top wood
      cyl(0.014, 0.3, 0, 0.05, -0.55, black); // barrel
      cyl(0.022, 0.055, 0, 0.05, -0.7, black); // slant brake
      cyl(0.022, 0.15, 0, 0.108, -0.12, black); // gas tube
      box(0.028, 0.05, 0.028, 0, 0.115, -0.44, black); // front sight post
      box(0.045, 0.05, 0.06, 0, 0.115, -0.02, black); // rear sight block
      box(0.052, 0.2, 0.085, 0, -0.14, -0.04, black, 0.12); // banana magazine
      box(0.05, 0.11, 0.085, 0, -0.32, 0.015, black, 0.55);
      box(0.055, 0.14, 0.08, 0, -0.11, 0.14, poly, 0.24); // pistol grip
      box(0.055, 0.105, 0.32, 0, 0.005, 0.28, wood, -0.07); // wooden stock
      box(0.058, 0.02, 0.3, 0, 0.055, 0.28, woodDark, -0.07); // darker upper comb
      box(0.052, 0.2, 0.085, 0, -0.14, -0.04, od, 0.12); // metal (olive) magazine
      hand(0, -0.11, 0.14, 0.24);
      box(0.075, 0.08, 0.14, 0, -0.08, -0.36, glove); // support hand
      box(0.1, 0.1, 0.44, 0.06, -0.2, -0.2, glove, -0.1);
    } else if (def.id === "m4a1") {
      box(0.062, 0.105, 0.44, 0, 0.03, -0.06, black); // receivers
      box(0.052, 0.052, 0.24, 0, 0.045, -0.4, poly); // handguard
      box(0.056, 0.02, 0.22, 0, 0.022, -0.4, tan); // FDE lower rail accent
      box(0.058, 0.02, 0.1, 0, 0.09, 0.3, rubber); // cheek pad
      box(0.058, 0.022, 0.22, 0, 0.078, -0.4, steel); // rail
      box(0.058, 0.022, 0.16, 0, 0.078, -0.06, steel);
      cyl(0.013, 0.24, 0, 0.05, -0.6, steel); // barrel
      cyl(0.032, 0.2, 0, 0.05, -0.79, black); // suppressor
      box(0.05, 0.05, 0.06, 0, 0.05, -0.6, black); // gas block
      box(0.05, 0.05, 0.028, 0, 0.1, -0.5, black); // front sight
      cyl(0.03, 0.12, 0, 0.155, -0.02, black); // optic tube
      cyl(0.036, 0.03, 0, 0.155, -0.08, black);
      cyl(0.036, 0.03, 0, 0.155, 0.04, black);
      cyl(0.028, 0.008, 0, 0.155, 0.058, lensMat);
      box(0.022, 0.05, 0.09, 0, 0.115, -0.02, black); // mount
      box(0.05, 0.17, 0.078, 0, -0.12, -0.02, black, 0.06); // magazine
      box(0.05, 0.12, 0.075, 0, -0.1, 0.14, poly, 0.2); // grip
      cyl(0.028, 0.16, 0, 0.045, 0.25, poly); // buffer tube
      box(0.06, 0.105, 0.1, 0, 0.045, 0.35, poly); // stock
      box(0.062, 0.03, 0.03, 0, 0.1, 0.35, poly);
      hand(0, -0.1, 0.14, 0.2);
      box(0.07, 0.07, 0.14, 0, -0.04, -0.38, glove);
      box(0.1, 0.1, 0.44, 0.06, -0.18, -0.2, glove, -0.1);
    } else {
      // AWP
      box(0.062, 0.115, 0.52, 0, 0.02, -0.02, poly); // body
      box(0.05, 0.06, 0.2, 0, 0.035, -0.42, black);
      cyl(0.018, 0.46, 0, 0.035, -0.62, steel); // barrel
      cyl(0.026, 0.07, 0, 0.035, -0.87, black); // muzzle
      cyl(0.045, 0.36, 0, 0.15, -0.16, black); // scope tube
      cyl(0.058, 0.09, 0, 0.15, -0.35, black); // objective bell
      cyl(0.058, 0.09, 0, 0.15, 0.03, black); // eyepiece
      cyl(0.05, 0.01, 0, 0.15, -0.4, lensMat); // front lens
      cyl(0.05, 0.01, 0, 0.15, 0.078, lensMat); // rear lens
      box(0.026, 0.055, 0.05, 0, 0.108, -0.25, steel); // scope rings
      box(0.026, 0.055, 0.05, 0, 0.108, -0.02, steel);
      box(0.055, 0.16, 0.09, 0, -0.11, -0.03, black, 0.05); // magazine
      box(0.05, 0.13, 0.075, 0, -0.1, 0.12, poly, 0.24); // grip
      box(0.062, 0.17, 0.36, 0, 0.01, 0.3, poly, 0.02); // stock
      box(0.062, 0.1, 0.04, 0, -0.06, 0.47, poly); // butt pad
      box(0.066, 0.026, 0.34, 0, 0.075, 0.3, od, 0.02); // olive cheek comb
      box(0.05, 0.05, 0.06, 0.02, 0.06, 0.2, rubber); // cheek base
      box(0.05, 0.06, 0.1, 0, 0.06, 0.2, poly); // cheek riser
      cyl(0.011, 0.13, 0.075, 0.045, -0.06, steel, "x"); // bolt handle
      cyl(0.017, 0.03, 0.14, 0.045, -0.06, steel, "x");
      hand(0, -0.1, 0.12, 0.24);
      box(0.075, 0.075, 0.16, 0, -0.06, -0.36, glove);
      box(0.1, 0.1, 0.46, 0.06, -0.22, -0.2, glove, -0.1);
    }

    g.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = false;
        m.receiveShadow = false;
      }
    });
    return g;
  }

  private bindInput() {
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("mousemove", this.onMouseMove);
    window.addEventListener("mousedown", this.onMouseDown);
    window.addEventListener("mouseup", this.onMouseUp);
    window.addEventListener("resize", this.resize);
    window.addEventListener("wheel", this.onWheel, { passive: false });
    document.addEventListener("pointerlockchange", this.onPointerLockChange);
    document.addEventListener("pointerlockerror", this.onPointerLockError);
    window.addEventListener("contextmenu", this.onContextMenu);
  }

  private onWheel = (e: WheelEvent) => {
    if (!this.locked || this.paused) return;
    e.preventDefault();
    const slots = [...this.inventory.keys()].sort((a, b) => a - b);
    if (slots.length < 2) return;
    const idx = slots.indexOf(this.activeSlot);
    const next = e.deltaY > 0 ? slots[(idx + 1) % slots.length] : slots[(idx - 1 + slots.length) % slots.length];
    this.switchTo(next);
  };

  dispose() {
    this.disposed = true;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.netUnsubscribe?.();
    this.netUnsubscribe = null;
    this.cancelPendingLock();
    cancelAnimationFrame(this.raf);
    // release pooled GPU resources (prevents leaks when a match is restarted)
    for (const l of this.explosionLights) {
      this.scene.remove(l.light);
      l.light.dispose();
    }
    this.explosionLights = [];
    for (const d of this.dust) {
      this.scene.remove(d);
      (d.material as THREE.SpriteMaterial).dispose();
    }
    this.dust = [];
    for (const c of this.casings) (c.mesh.geometry as THREE.BufferGeometry).dispose();
    for (const s of [...this.smokes, ...this.flashStars]) {
      this.scene.remove(s.sprite);
      (s.sprite.material as THREE.SpriteMaterial).dispose();
    }
    this.smokes = [];
    this.flashStars = [];
    this.renderer.dispose();
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("mousemove", this.onMouseMove);
    window.removeEventListener("mousedown", this.onMouseDown);
    window.removeEventListener("mouseup", this.onMouseUp);
    window.removeEventListener("resize", this.resize);
    window.removeEventListener("wheel", this.onWheel);
    document.removeEventListener("pointerlockchange", this.onPointerLockChange);
    document.removeEventListener("pointerlockerror", this.onPointerLockError);
    window.removeEventListener("contextmenu", this.onContextMenu);
  }

  private onContextMenu = (e: Event) => {
    if (this.locked) e.preventDefault();
  };

  resize = () => {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.vmCamera.aspect = w / h;
    this.vmCamera.updateProjectionMatrix();
  };

  private onPointerLockChange = () => {
    this.locked = document.pointerLockElement === this.canvas;
    if (!this.locked) {
      lastPointerExitAt = performance.now(); // keep the cooldown clock honest
      this.cancelPendingLock();
      this.triggerHeld = false;
      this.lookDx = 0;
      this.lookDy = 0;
      if (this.softUnlock) {
        // V toggle: the match keeps running, only the mouse is released
        this.softUnlock = false;
        this.onEvent({ type: "locked", locked: false, soft: true });
        return;
      }
      this.paused = true;
      this.keys.clear();
      this.onEvent({ type: "paused", paused: true });
    } else {
      this.cancelPendingLock();
      this.paused = false;
      this.lockFailures = 0;
      this.lookFallback = false;
      this.lastTime = performance.now();
      this.onEvent({ type: "paused", paused: false });
    }
    this.onEvent({ type: "locked", locked: this.locked, soft: false });
  };

  /**
   * Pointer lock, done defensively.
   *
   * Browsers reject requestPointerLock() with SecurityError when the request
   * races a previous exit ("the user has exited the lock before this request
   * was completed") — an uncaught rejection used to bubble into the global
   * error handler and pop a scary red banner while the mouse stayed free.
   * Now every rejection is handled, reported as a soft hint, and retried once.
   */
  requestLock() {
    // audio booting must never be able to break the input path (it did once:
    // an exception raised by the audio engine stopped the pointer-lock request)
    try {
      this.audio.init();
      this.audio.setVolume(this.settings.volume);
    } catch (err) {
      console.warn("Inhibitor: audio init failed (continuing without sound)", err);
    }
    if (this.locked) return;

    // ---- honour the browser cooldown after an exit instead of hammering ----
    const delay = lockDelayMs(performance.now(), lastPointerExitAt, this.lockFailures);
    if (delay > 0) {
      this.scheduleLock(delay);
      return;
    }

    const el = this.canvas as HTMLCanvasElement & {
      requestPointerLock?: (options?: { unadjustedMovement?: boolean }) => Promise<void> | void;
    };
    if (typeof el.requestPointerLock !== "function") {
      this.failLock(this.L("hud.lockUnsupported"));
      return;
    }
    try {
      const res = el.requestPointerLock();
      if (res && typeof (res as Promise<void>).catch === "function") {
        (res as Promise<void>).catch((err: unknown) => this.onLockRejected(err));
      }
    } catch (err) {
      this.onLockRejected(err);
    }
  }

  /** queue exactly one delayed attempt (never more) */
  private scheduleLock(delayMs: number) {
    if (this.lockTimer !== null || this.disposed) return;
    this.lockTimer = window.setTimeout(() => {
      this.lockTimer = null;
      if (this.locked || this.disposed) return;
      this.requestLock();
    }, Math.max(80, delayMs));
  }

  /** a real failure: remember it, retry twice around the cooldown, then fall back */
  private onLockRejected(err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/already/i.test(msg)) return; // harmless ("already locked")
    this.lockFailures++;
    const cooldownish = /exited the lock|user gesture|not ?allowed/i.test(msg);
    if (cooldownish && this.lockFailures <= 2) {
      // wait the cooldown out; do NOT nag the player about it yet
      this.scheduleLock(lockDelayMs(performance.now(), lastPointerExitAt, this.lockFailures) || 1100);
      return;
    }
    this.failLock(cooldownish ? this.L("hud.lockGesture") : msg);
  }

  /** give up on pointer lock and switch to free-look (keyboard + mouse deltas) */
  private failLock(reason: string) {
    if (!this.lookFallback) {
      this.lookFallback = true;
      this.lastMouse = { x: this.canvas.clientWidth / 2, y: this.canvas.clientHeight / 2 };
    }
    if (this.lockFailures <= 3) this.onEvent({ type: "lockfailed", reason });
  }

  /** cancel a queued lock attempt (used when the player leaves / pauses) */
  private cancelPendingLock() {
    if (this.lockTimer !== null) {
      window.clearTimeout(this.lockTimer);
      this.lockTimer = null;
    }
  }

  /** "ESC" style exit that keeps our cooldown clock in sync */
  /** enter/exit fullscreen (itch.io recommends offering this) */
  toggleFullscreen(target: HTMLElement) {
    const el = target as HTMLElement & { requestFullscreen?: () => Promise<void> };
    if (document.fullscreenElement) {
      void document.exitFullscreen?.();
    } else if (el.requestFullscreen) {
      void el.requestFullscreen().catch(() => this.onEvent({ type: "lockfailed", reason: "fullscreen blocked" }));
    }
  }

  exitLock() {
    this.cancelPendingLock();
    exitPointerLockNow();
  }

  private lockTimer: number | null = null;
  /** true when this environment refuses pointer lock (e.g. sandboxed iframe) */
  lookFallback = false;
  private lockFailures = 0;
  private lastMouse = { x: 0, y: 0 };

  private onPointerLockError = () => {
    // fired in browsers that do not return a promise (Firefox/Safari)
    this.onLockRejected(new Error("pointerlockerror"));
  };

  private onMouseMove = (e: MouseEvent) => {
    if (this.locked) {
      this.lookDx += e.movementX;
      this.lookDy += e.movementY;
      return;
    }
    // ---- free-look fallback: aim with the mouse even without pointer lock ----
    if (!this.lookFallback || this.paused) {
      this.lastMouse = { x: e.clientX, y: e.clientY };
      return;
    }
    const dx = e.clientX - this.lastMouse.x;
    const dy = e.clientY - this.lastMouse.y;
    this.lastMouse = { x: e.clientX, y: e.clientY };
    // ignore teleports (crossing a screen edge jumps by a large amount)
    if (Math.abs(dx) < 90) this.lookDx += dx * 1.35;
    if (Math.abs(dy) < 90) this.lookDy += dy * 1.35;
  };

  private onMouseDown = (e: MouseEvent) => {
    if (!this.locked) return;
    if (e.button === 0) {
      this.triggerHeld = true;
      this.shotPressed = true;
    }
    if (e.button === 2) {
      // knife: heavy stab, AWP: scope, everything else: nothing
      if (this.weapon.def.slot === 3) this.heavyPressed = true;
      else this.toggleScope();
    }
  };

  private onMouseUp = (e: MouseEvent) => {
    if (e.button === 0) this.triggerHeld = false;
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (["Space", "Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "KeyV", "KeyB", "KeyF", "KeyG", "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "Digit1", "Digit2", "Digit3", "Digit4", "Digit5"].includes(e.code)) e.preventDefault();
    this.keys.add(e.code);
    if (e.code === "Tab") this.showScores = true;
    // ---- V: pure mouse lock / unlock (never opens the pause menu) ----
    if (e.code === "KeyV") {
      if (this.paused) return;
      if (document.pointerLockElement === this.canvas) {
        this.softUnlock = true;
        this.exitLock();
      } else {
        this.lockFailures = 0;
        this.requestLock();
      }
      return;
    }
    if (this.chatOpen) return; // typing in chat must never trigger gameplay
    if (!this.locked) return;

    if (this.roundState === "freeze") {
      // keys are shared with the HUD (weapons.BUY_KEYS) so labels always match
      const digit = /^Digit([0-9])$/.exec(e.code);
      const fn = /^F([1-8])$/.exec(e.code);
      let idx = -1;
      if (digit) {
        const n = parseInt(digit[1], 10);
        idx = n === 0 ? 9 : n - 1; // "1" -> glock (index 0), "0" -> 10th item
      } else if (fn) {
        idx = 9 + parseInt(fn[1], 10); // F1 -> item 11 (index 10) ...
      }
      if (idx >= 0 && idx < BUY_LIST.length) this.buy(BUY_LIST[idx].id);
    } else {
      if (e.code === "Digit1") this.switchTo(1);
      if (e.code === "Digit2") this.switchTo(2);
      if (e.code === "Digit3") this.switchTo(3);
      if (e.code === "Digit4") this.switchTo(4);
      if (e.code === "KeyQ") this.switchToLast();
    }
    if (e.code === "KeyR") this.startReload();
    if (e.code === "KeyF") this.startInspect();
    if (e.code === "KeyG") this.throwGrenade();
    if (e.code === "KeyB" && this.roundState !== "freeze") {
      this.onEvent({ type: "buy", ok: false, text: "Satın alma sadece hazırlık zamanında yapılabilir" });
    }
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
    if (e.code === "Tab") this.showScores = false;
  };

  private switchToLast() {
    const prev = this.lastSlot === this.activeSlot ? (this.activeSlot === 1 ? 2 : 1) : this.lastSlot;
    this.switchTo(prev);
  }

  private lastSlot = 2;

  // =====================================================================
  // weapons
  // =====================================================================
  get weapon(): WeaponInstance {
    const w = this.inventory.get(this.activeSlot);
    return w ?? this.inventory.get(2) ?? { def: WEAPONS.usp, mag: 12, reserve: 100 };
  }

  switchTo(slot: number) {
    if (!this.alive) return;
    if (this.roundState === "matchover") return;
    if (!this.inventory.has(slot)) return;
    if (slot === this.activeSlot) {
      // same slot: still force a rebuild so the model matches the inventory
      this.updateViewModel();
      return;
    }
    this.lastSlot = this.activeSlot;
    this.activeSlot = slot;
    this.scoped = false;
    this.reloadTimer = 0;
    this.reloadTimer = 0;
    this.deployTimer = WEAPONS[this.inventory.get(slot)!.def.id].deploy;
    this.shotsInBurst = 0;
    this.pumpTimer = 0;
    this.grenadeCooldown = 0;
    this.audio.switchWeapon();
    this.updateViewModel();
  }

  /** barrel-tip offset (z) per weapon, so muzzle flash and light line up with the barrel */
  private muzzleZ: Record<string, number> = {
    knife: -0.35,
    nova: -0.8,
    xm1014: -0.8,
    m249: -1.05,
    galil: -0.74,
    scar20: -1.08,
    he: -0.2,
    flash: -0.2,
    smoke: -0.2,
    glock: -0.3,
    usp: -0.5,
    deagle: -0.39,
    mp5: -0.65,
    ak47: -0.72,
    m4a1: -0.89,
    awp: -0.9,
  };

  private updateViewModel() {
    this.vmGroup.clear();
    const model = this.vmModels.get(this.weapon.def.id) ?? this.vmModels.get("usp")!;
    this.vmGroup.add(model);
    if (this.weapon.def.slot !== 3) this.vmGroup.add(this.vmMuzzle);
    const y = this.weapon.def.slot === 2 ? 0.05 : this.weapon.def.slot === 1 ? 0.03 : 0.0;
    this.vmMuzzle.position.set(0, y, this.muzzleZ[this.weapon.def.id] ?? -0.5);
  }

  startReload() {
    const w = this.weapon;
    if (w.def.mag <= 0) return;
    if (this.reloadTimer > 0 || w.mag >= w.def.mag || w.reserve <= 0) return;
    this.reloadTimer = w.def.reload;
    this.scoped = false;
  }

  private finishReload() {
    const w = this.weapon;
    const need = w.def.mag - w.mag;
    const take = Math.min(need, w.reserve);
    w.reserve -= take;
    w.mag += take;
  }

  /** ids you already own (cannot be bought again) */
  private ownedBuyIds(): string[] {
    const owned: string[] = [];
    for (const w of this.inventory.values()) if (w.def.mag > 0) owned.push(w.def.id);
    if (this.armor >= 100) {
      owned.push("armor");
      if (this.helmet) owned.push("armorhelmet");
    }
    const guns = [...this.inventory.values()].filter((w) => w.def.mag > 0 && w.def.slot !== 4);
    if (guns.length && guns.every((w) => w.mag >= w.def.mag && w.reserve >= w.def.reserve)) owned.push("ammo");
    return owned;
  }

  buy(id: string): boolean {
    if (!this.alive) {
      this.audio.deny();
      this.onEvent({ type: "buy", ok: false, text: this.L("buy.dead") });
      return false;
    }
    if (this.roundState !== "freeze") {
      this.onEvent({ type: "buy", ok: false, text: this.L("buy.onlyFreeze") });
      this.audio.deny();
      return false;
    }
    // never pay twice for something already in the inventory
    if (this.ownedBuyIds().includes(id)) {
      this.audio.deny();
      const def = WEAPONS[id];
      const label =
        id === "armor"
          ? gearLabel(this.lang, "armor")
          : id === "armorhelmet"
            ? gearLabel(this.lang, "armorHelmet")
            : id === "ammo"
              ? gearLabel(this.lang, "ammo")
              : def
                ? this.weaponLabel(def)
                : id;
      this.onEvent({ type: "buy", ok: false, text: this.L("buy.owned", { label }) });
      return false;
    }
    if (id === "armor" || id === "armorhelmet") {
      const price = id === "armor" ? 650 : 1000;
      if (this.money < price) {
        this.audio.deny();
        this.onEvent({ type: "buy", ok: false, text: this.L("buy.poor") });
        return false;
      }
      this.money -= price;
      this.armor = 100;
      if (id === "armorhelmet") this.helmet = true;
      this.audio.buy();
      this.onEvent({ type: "buy", ok: true, text: id === "armor" ? this.L("buy.armor") : this.L("buy.armorHelmet") });
      return true;
    }
    if (id === "ammo") {
      if (this.money < 80) {
        this.audio.deny();
        this.onEvent({ type: "buy", ok: false, text: this.L("buy.poor") });
        return false;
      }
      this.money -= 80;
      this.inventory.forEach((w) => {
        w.reserve = w.def.reserve;
        w.mag = w.def.mag;
      });
      this.audio.buy();
      this.onEvent({ type: "buy", ok: true, text: this.L("buy.ammo") });
      return true;
    }
    const def = WEAPONS[id];
    if (!def) return false;
    if (this.money < def.price) {
      this.audio.deny();
      this.onEvent({ type: "buy", ok: false, text: this.L("buy.poorFor", { name: this.weaponLabel(def) }) });
      return false;
    }
    this.money -= def.price;
    this.inventory.set(def.slot, { def, mag: def.mag, reserve: def.reserve });
    this.audio.buy();
    this.onEvent({ type: "buy", ok: true, text: this.L("buy.success", { name: this.weaponLabel(def) }) });
    if (def.slot === this.activeSlot) {
      // replacing the weapon in the CURRENT slot: switchTo() would early-return
      // because the slot index is unchanged, so the old model stayed in hand.
      this.scoped = false;
      this.reloadTimer = 0;
      this.deployTimer = def.deploy;
      this.shotsInBurst = 0;
      this.updateViewModel();
    } else {
      this.switchTo(def.slot);
    }
    return true;
  }

  // =====================================================================
  // rounds
  // =====================================================================
  private startRound(n: number) {
    if (n <= 1) this.scores.clear();
    this.round = n;
    this.roundState = "freeze";
    this.roundTimer = FREEZE_TIME;
    // clear held inputs so nobody auto-fires or slides into the new round
    this.triggerHeld = false;
    this.shotPressed = false;
    this.heavyPressed = false;
    this.pvx = 0;
    this.pvz = 0;
    this.pvy = 0;
    this.knifeTimer = 0;
    this.inspectTimer = 0;
    this.fireTimer = 0.4;
    this.hitGlow = 0;
    this.flashBlind = 0;
    this.flashBlindMax = 0.001;
    for (const g of this.grenades) this.scene.remove(g.mesh);
    for (const [, mesh] of this.netGrenadeMeshes) {
      this.scene.remove(mesh);
      (mesh.geometry as THREE.BufferGeometry).dispose();
      (mesh.material as THREE.Material).dispose();
    }
    this.netGrenadeMeshes.clear();
    this.grenades = [];
    for (const s of [...this.smokes, ...this.flashStars]) {
      this.scene.remove(s.sprite);
      (s.sprite.material as THREE.SpriteMaterial).dispose();
    }
    for (const c of this.casings) {
      this.scene.remove(c.mesh);
      (c.mesh.geometry as THREE.BufferGeometry).dispose();
      (c.mesh.material as THREE.Material).dispose();
    }
    this.casings = [];
    for (const l of this.explosionLights) {
      this.scene.remove(l.light);
      l.light.dispose();
    }
    this.explosionLights = [];
    this.smokes = [];
    this.flashStars = [];
    this.banner = this.L("banner.round", { n, role: this.team === "ct" ? this.L("banner.ctRole") : this.L("banner.tRole") });
    this.bannerSub =
      (this.team === "ct" ? this.L("banner.roundSubCT") : this.L("banner.roundSubT")) + this.L("banner.buyHint");
    this.bannerTimer = 5;
    this.killfeed = [];
    if (!botsAllowedIn(this.netRole) && this.bots.length) {
      for (const b of this.bots) this.scene.remove(b.group);
      this.bots = [];
    }
    this.resetPlayer(true);
    this.setupBots(n);
    this.audio.roundStart(true);
    this.onEvent({ type: "banner", text: this.banner, sub: this.bannerSub });
  }

  ownSpawnList: Spawn[] = [];
  enemySpawnList: Spawn[] = [];

  private setupBots(n: number) {
    // ---- MULTIPLAYER IS PURE PVP: no bots may ever exist in an online match ----
    if (!botsAllowedIn(this.netRole)) {
      if (this.bots.length) {
        for (const b of this.bots) this.scene.remove(b.group);
        this.bots = [];
      }
      this.killfeed = [];
      for (const [key, entry] of [...this.scores.entries()]) {
        if (!entry.isPlayer) this.scores.delete(key);
      }
      this.scoreEntry(this.playerName, this.team, true);
      for (const p of this.net?.players.values() ?? []) this.scoreEntry(p.name, p.team, false);
      return;
    }
    // single player: 5v5 (four bots on your side, five on the other)
    if (this.bots.length === 0) {
      for (let i = 0; i < 5; i++) {
        const enemyTeam: Team = this.team === "ct" ? "t" : "ct";
        const names = botNames(this.lang, enemyTeam);
        const b = new Bot(
          100 + i,
          names[i % names.length],
          enemyTeam,
          this.enemySpawnList[i % this.enemySpawnList.length],
          enemyTeam === "t" ? "glock" : "usp",
        );
        this.scene.add(b.group);
        this.bots.push(b);
      }
      for (let i = 0; i < 4; i++) {
        const names = botNames(this.lang, this.team);
        const b = new Bot(
          200 + i,
          names[(i + 2) % names.length],
          this.team,
          this.ownSpawnList[(i + 1) % this.ownSpawnList.length],
          this.team === "t" ? "glock" : "usp",
        );
        this.scene.add(b.group);
        this.bots.push(b);
      }
    }
    // one "elite" enemy every round from round 3: better gun, better aim
    let eliteId = -1;
    if (n >= 3) {
      const foes = this.bots.filter((b) => b.team !== this.team);
      eliteId = foes[Math.floor(Math.random() * foes.length)].id;
    }
    // ---- bot shopping: they spend their own money, so guns scale with results ----
    const PRICE: [number, string][] = [
      [4750, "awp"],
      [5000, "scar20"],
      [3100, "m4a1"],
      [2700, "ak47"],
      [5200, "m249"],
      [2000, "xm1014"],
      [1800, "galil"],
      [1500, "mp5"],
      [1050, "nova"],
    ];
    let ownIdx = 1; // spawn 0 belongs to the player
    let foeIdx = 0;
    for (const b of this.bots) {
      const isTerrorist = b.team === "t";
      const roll = ((b.id * 37) % 100) / 100;
      // weapons legal for this side only (AK for T, M4 for CT)
      const allowed: [number, string][] = PRICE.filter(([, id]) =>
        isTerrorist ? !["m4a1", "scar20", "xm1014"].includes(id) : !["ak47", "galil"].includes(id),
      ).sort((x, y) => y[0] - x[0]);
      const affordable = allowed.filter(([price]) => b.money >= price);
      let weapon = isTerrorist ? "glock" : "usp";
      let spend = 0;
      if (affordable.length) {
        const pick = Math.min(affordable.length - 1, Math.floor(roll * Math.min(3, affordable.length)));
        weapon = affordable[pick][1];
        spend = affordable[pick][0];
      }
      if (b.id === eliteId && affordable.length) {
        weapon = affordable[0][1];
        spend = affordable[0][0];
      }
      b.money = Math.max(0, b.money - spend);
      // armour, then grenades with whatever is left
      const armored = b.money >= 1000 || n >= 2;
      if (b.money >= 1000) b.money -= 1000;
      b.nades = { he: 0, flash: 0, smoke: 0 };
      if (b.money >= 300 && (weapon !== "awp" || roll < 0.5)) {
        b.money -= 300;
        b.nades.he = 1;
      }
      if (b.money >= 200) {
        b.money -= 200;
        b.nades.flash = 1;
      }
      if (b.money >= 300 && roll > 0.5) {
        b.money -= 300;
        b.nades.smoke = 1;
      }
      const spawn =
        b.team === this.team
          ? this.ownSpawnList[ownIdx++ % this.ownSpawnList.length]
          : this.enemySpawnList[foeIdx++ % this.enemySpawnList.length];
      b.reset(spawn, weapon, armored);
      const roster = 0.5 + ((b.id % 7) * 0.04);
      const progression = (n - 1) * 0.012;
      const eliteBonus = b.id === eliteId ? 0.12 : 0;
      b.skill = clamp((roster + progression + eliteBonus) * this.settings.difficulty, 0.25, 0.97);
      this.scoreEntry(b.name, b.team, false);
    }
    this.scoreEntry(this.playerName, this.team, true);
  }

  private resetPlayer(full: boolean) {
    this.chatOpen = false; // a new round never starts with the chat capturing input
    this.spectPos = null;
    this.px = this.spawns.player.x;
    this.pz = this.spawns.player.z;
    this.py = 1.68;
    this.feetY = 0;
    this.yaw = this.spawns.player.yaw;
    this.pitch = 0;
    this.hp = 100;
    this.alive = true;
    this.pvx = this.pvy = this.pvz = 0;
    this.shotsInBurst = 0;
    this.reloadTimer = 0;
    this.scoped = false;
    this.hurtFlash = 0;
    if (this.inventory.size === 0) {
      // Terrorists are issued the Glock-18, CTs the USP-S
      const sidearm = WEAPONS[this.team === "t" ? "glock" : "usp"];
      this.inventory.set(3, { def: WEAPONS.knife, mag: -1, reserve: -1 });
      this.inventory.set(2, { def: sidearm, mag: sidearm.mag, reserve: sidearm.reserve });
      this.activeSlot = 2;
      this.hp = 100;
    } else if (full) {
      this.inventory.forEach((w) => {
        if (w.def.mag > 0) w.mag = w.def.mag;
      });
      this.activeSlot = this.inventory.has(1) ? 1 : this.inventory.has(2) ? 2 : 3;
    }
    this.updateViewModel();
  }

  private endRound(winner: Team, reason: "elim" | "sure" = "elim") {
    this.roundState = "over";
    this.roundTimer = OVER_TIME;
    // bot economy: winning side takes 3250, losers 1400 (capped like the player)
    for (const b of this.bots) {
      b.money = Math.min(16000, b.money + (b.team === winner ? 3250 : 1400));
    }
    const won = winner === this.team;
    if (won) {
      this.scoreCT++;
      this.money = Math.min(MAX_MONEY, this.money + 3250);
    } else {
      this.scoreT++;
      this.money = Math.min(MAX_MONEY, this.money + 1400);
    }
    this.banner = winner === "ct" ? this.L("banner.ctWin") : this.L("banner.tWin");
    this.bannerSub =
      reason === "sure"
        ? winner === "t"
          ? this.L("banner.bombSub")
          : this.L("banner.failSub")
        : won
          ? this.L("banner.reward")
          : this.L("banner.lossBonus");
    this.bannerTimer = OVER_TIME;
    this.audio.roundEnd(won);
    this.onEvent({ type: "banner", text: this.banner, sub: this.bannerSub });
    if (this.scoreCT >= WIN_ROUNDS || this.scoreT >= WIN_ROUNDS) {
      this.roundState = "matchover";
      const myScore = this.team === "ct" ? this.scoreCT : this.scoreT;
      const theirScore = this.team === "ct" ? this.scoreT : this.scoreCT;
      this.matchResult = myScore >= theirScore ? "win" : "lose";
      this.onEvent({ type: "matchover", result: this.matchResult });
    }
  }

  // =====================================================================
  // combat
  // =====================================================================
  private forwardVec(): THREE.Vector3 {
    return new THREE.Vector3(
      -Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      -Math.cos(this.yaw) * Math.cos(this.pitch),
    ).normalize();
  }



  private currentSpread(): number {
    const def = this.weapon.def;
    let spread = def.spreadStand;
    const speed = Math.hypot(this.pvx, this.pvz);
    const moveFactor = clamp(speed / 5.2, 0, 1);
    spread += def.spreadMove * moveFactor;
    if (!this.onGround) spread += def.spreadMax * 0.6;
    if (this.crouching) spread *= 0.55;
    spread += Math.min(this.shotsInBurst, 10) * def.spreadMax * 0.08;
    if (this.scoped) spread = 0.0004;
    return Math.min(spread, def.spreadMax * 1.6 + 0.02);
  }

  private tryShoot() {
    if (this.chatOpen) return;
    const w = this.weapon;
    const def = w.def;
    if (!this.alive || !this.locked || this.paused) return;
    if (this.roundState !== "live") return;
    if (this.deployTimer > 0 || this.reloadTimer > 0) return;
    if (def.slot === 3) {
      this.knifeAttack(false);
      return;
    }
    if (def.slot === 4) {
      this.throwGrenade();
      return;
    }
    if (this.fireTimer > 0) return;
    if (w.mag <= 0) {
      if (this.shotPressed) {
        this.audio.empty();
        if (w.reserve > 0) this.startReload();
      }
      return;
    }
    if (!def.auto && !this.shotPressed) return;

    this.fireTimer = 60 / def.rpm;
    this.inspectTimer = 0;
    const eye = new THREE.Vector3(this.px, this.feetY + (this.crouching ? 1.18 : 1.62), this.pz);
    let dir = this.forwardVec();
    const spread = this.currentSpread();
    if (spread > 0.0001) {
      const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      const up = new THREE.Vector3().crossVectors(right, dir).normalize();
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * spread;
      dir = dir.add(right.multiplyScalar(Math.cos(a) * r)).add(up.multiplyScalar(Math.sin(a) * r)).normalize();
    }
    this.shotsFired++;
    this.shotsInBurst++;
    if (this.netRole === "client") this.netShotSinceLast++;

    const hitBot = this.raycastBots(eye, dir, def.range);
    const hitRemote = this.raycastRemotes(eye, dir, def.range);
    const worldHit = this.raycastWorldHit(eye, dir, def.range);
    const muzzle = eye.clone().add(dir.clone().multiplyScalar(0.5));

    if (this.netRole === "client" && hitBot) {
      // report the hit to the host, which owns the bots' health
      this.netHitBatch.push({ botId: hitBot.bot.id, dmg: this.weapon.def.dmg, head: hitBot.zone === "head" });
      this.hitMarker = 0.22;
      this.hitMarkerHead = hitBot.zone === "head";
      this.hitGlow = Math.max(this.hitGlow, 0.5);
      this.audio.hitConfirm(hitBot.zone === "head");
      const point = eye.clone().add(dir.clone().multiplyScalar(hitBot.t));
      this.spawnImpact(point.x, point.y, point.z, -dir.x, -dir.y, -dir.z, true);
      this.spawnTracer(muzzle, point, def.trace);
    } else if (hitRemote && (!worldHit || hitRemote.t < worldHit.t) && (!hitBot || hitRemote.t < hitBot.t)) {
      // shooting another human: always report to the host
      this.netHitBatch.push({ botId: -1, dmg: this.weapon.def.dmg, head: hitRemote.head, playerId: hitRemote.player.id });
      this.hitMarker = 0.22;
      this.hitMarkerHead = hitRemote.head;
      this.hitGlow = Math.max(this.hitGlow, 0.5);
      this.audio.hitConfirm(hitRemote.head);
      const point = eye.clone().add(dir.clone().multiplyScalar(hitRemote.t));
      this.spawnImpact(point.x, point.y, point.z, -dir.x, -dir.y, -dir.z, true);
      this.spawnTracer(muzzle, point, def.trace);
    } else if (hitBot && (!worldHit || hitBot.t < worldHit.t)) {
      const dist = hitBot.t;
      const baseDmg = def.dmg * clamp(1 - (dist - def.falloff) / (def.range - def.falloff + 0.001), 0.45, 1);
      const dmg = baseDmg * (hitBot.zone === "head" ? def.headMul : hitBot.zone === "leg" ? def.legMul : 1);
      const point = eye.clone().add(dir.clone().multiplyScalar(dist));
      const killed = hitBot.bot.takeDamage(dmg, hitBot.zone === "head", this.px, this.pz, dir);
      this.spawnImpact(point.x, point.y, point.z, -dir.x, -dir.y, -dir.z, true);
      this.shotsHit++;
      this.hitMarker = 0.22;
      this.hitGlow = Math.max(this.hitGlow, 0.55);
      this.hitGlowDecay = 1.5;
      this.hitMarkerHead = hitBot.zone === "head";
      this.hitFlash = 0.25;
      if (hitBot.zone === "head") this.audio.headshot();
      else this.audio.flesh();
      if (killed) {
        this.kills++;
        this.hitGlow = 1;
        this.hitGlowDecay = 1.0; // kill flare
        if (hitBot.zone === "head") this.headshots++;
        this.money = Math.min(MAX_MONEY, Math.max(0, this.money + def.killReward));
        this.addKill(this.playerName, this.team, hitBot.bot.name, hitBot.bot.team, def.short, hitBot.zone === "head", true, false);
        this.onEvent({ type: "damage", amount: Math.round(dmg), headshot: hitBot.zone === "head", killed: true });
      } else {
        this.onEvent({ type: "damage", amount: Math.round(dmg), headshot: hitBot.zone === "head", killed: false });
      }
      this.spawnTracer(muzzle, point, def.trace);
    } else if (worldHit) {
      const point = eye.clone().add(dir.clone().multiplyScalar(worldHit.t));
      this.spawnImpact(point.x, point.y, point.z, worldHit.normal[0], worldHit.normal[1], worldHit.normal[2], false);
      this.audio.impact(Math.hypot(this.px - point.x, this.pz - point.z));
      this.spawnTracer(muzzle, point, def.trace);
    } else {
      const point = eye.clone().add(dir.clone().multiplyScalar(def.range));
      this.spawnTracer(muzzle, point, def.trace);
    }

    if (def.slot !== 3) w.mag = Math.max(0, w.mag - 1);
    if (def.id === "nova" || def.id === "xm1014") this.pumpTimer = def.id === "nova" ? 0.42 : 0.18;
    if (def.slot !== 3) this.alertNearbyBots(def.id === "usp" || def.id === "mp5" ? 20 : 42);
    if (def.slot !== 3) {
      this.audio.casing();
      // eject a brass casing from the right of the view
      const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      const p0 = eye.clone().add(right.multiplyScalar(0.35)).add(new THREE.Vector3(0, 0.25, 0));
      this.spawnCasing(p0, right.multiplyScalar(2.2).add(new THREE.Vector3(0, 2.4, 0)));
    }
    this.audio.shoot(def.sound);
    this.flashMuzzleView(0.045);
    const revP = def.recoilPitch * (this.crouching ? 0.85 : 1) * (this.scoped ? 1.4 : 1);
    const revY = (Math.random() - 0.5) * def.recoilYaw * 2;
    this.pitch += revP;
    this.yaw += revY;
    this.pitch = clamp(this.pitch, -1.5, 1.5);
    this.recoilRecoverP += revP;
    this.recoilRecoverY += revY;
    this.vmRecoil += def.kick * 8;
    this.vmKick += def.kick * 0.6;
    this.roll += (Math.random() - 0.5) * 0.02;
  }

  private raycastWorldHit(o: THREE.Vector3, d: THREE.Vector3, maxDist: number) {
    let best: { t: number; normal: [number, number, number] } | null = null;
    for (const b of this.colliders) {
      const t = rayBox(o.x, o.y, o.z, d.x, d.y, d.z, b);
      if (t === null || t < 0.05 || t > maxDist) continue;
      if (best && t >= best.t) continue;
      const p: [number, number, number] = [o.x + d.x * t, o.y + d.y * t, o.z + d.z * t];
      const eps = 0.02;
      const n: [number, number, number] = [0, 0, 0];
      if (Math.abs(p[0] - b.minX) < eps) n[0] = -1;
      else if (Math.abs(p[0] - b.maxX) < eps) n[0] = 1;
      else if (Math.abs(p[1] - b.maxY) < eps) n[1] = 1;
      else if (Math.abs(p[1] - b.minY) < eps) n[1] = -1;
      else if (Math.abs(p[2] - b.minZ) < eps) n[2] = -1;
      else n[2] = 1;
      best = { t, normal: n };
    }
    return best;
  }

  private raycastBots(
    o: THREE.Vector3,
    d: THREE.Vector3,
    maxDist: number,
  ): { bot: Bot; t: number; zone: "head" | "body" | "leg" } | null {
    let best: { bot: Bot; t: number; zone: "head" | "body" | "leg" } | null = null;
    for (const bot of this.bots) {
      if (!bot.alive) continue;
      const zones: { zone: "head" | "body" | "leg"; c: Collider }[] = [
        { zone: "head", c: { minX: bot.x - 0.17, maxX: bot.x + 0.17, minY: bot.y + 1.42, maxY: bot.y + 1.76, minZ: bot.z - 0.17, maxZ: bot.z + 0.17 } },
        { zone: "body", c: { minX: bot.x - 0.34, maxX: bot.x + 0.34, minY: bot.y + 0.72, maxY: bot.y + 1.45, minZ: bot.z - 0.26, maxZ: bot.z + 0.26 } },
        { zone: "leg", c: { minX: bot.x - 0.28, maxX: bot.x + 0.28, minY: bot.y, maxY: bot.y + 0.74, minZ: bot.z - 0.22, maxZ: bot.z + 0.22 } },
      ];
      for (const z of zones) {
        const t = rayBox(o.x, o.y, o.z, d.x, d.y, d.z, z.c);
        if (t === null || t < 0.05 || t > maxDist) continue;
        if (!best || t < best.t) best = { bot, t, zone: z.zone };
      }
    }
    return best;
  }

  /** hitscan against remote human players (head / body split) */
  private raycastRemotes(
    o: THREE.Vector3,
    d: THREE.Vector3,
    maxDist: number,
  ): { player: RemotePlayer; t: number; head: boolean } | null {
    if (!this.remotes.size) return null;
    let best: { player: RemotePlayer; t: number; head: boolean } | null = null;
    for (const rp of this.remotes.values()) {
      if (!rp.alive || rp.team === this.team) continue; // no friendly fire
      const boxes: [boolean, Collider][] = [
        [true, { minX: rp.x - 0.18, maxX: rp.x + 0.18, minY: rp.y + 1.42, maxY: rp.y + 1.78, minZ: rp.z - 0.18, maxZ: rp.z + 0.18 }],
        [false, { minX: rp.x - 0.34, maxX: rp.x + 0.34, minY: rp.y + 0.1, maxY: rp.y + 1.45, minZ: rp.z - 0.26, maxZ: rp.z + 0.26 }],
      ];
      for (const [head, box] of boxes) {
        const t = rayBox(o.x, o.y, o.z, d.x, d.y, d.z, box);
        if (t === null || t < 0.05 || t > maxDist) continue;
        if (!best || t < best.t) best = { player: rp, t, head };
      }
    }
    return best;
  }

  private playerCollider(): Collider {
    const h = this.crouching ? 1.25 : 1.72;
    return {
      minX: this.px - 0.42,
      maxX: this.px + 0.42,
      minY: this.feetY,
      maxY: this.feetY + h,
      minZ: this.pz - 0.42,
      maxZ: this.pz + 0.42,
    };
  }

  // ---- BotHost implementation ----
  getTargets(team: Team): TargetInfo[] {
    const out: TargetInfo[] = [];
    if (!botsAllowedIn(this.netRole)) return out; // no bots means no bot targets
    if (team !== this.team) {
      out.push({
        id: "player",
        name: this.L("feed.you"),
        team: this.team,
        x: this.px,
        y: this.feetY,
        z: this.pz,
        eyeY: this.feetY + (this.crouching ? 1.18 : 1.62),
        alive: this.alive,
      });
    }
    for (const b of this.bots) {
      if (b.team === team) continue;
      out.push({ id: `bot${b.id}`, name: b.name, team: b.team, x: b.x, y: b.y, z: b.z, eyeY: b.eyeY, alive: b.alive });
    }
    return out;
  }

  botCanSee(bot: Bot, t: TargetInfo): boolean {
    return bot.rayFromEye(this, t.x, t.y + (t.id === "player" ? (this.crouching ? 1.0 : 1.35) : 1.35), t.z);
  }

  /** map-agnostic objectives: attackers push the enemy base, defenders hold their own half */
  objectivePoints(team: Team): { x: number; z: number }[] {
    return this.objectives[team];
  }

  private computeObjectives() {
    const nav = this.world.nav;
    if (!nav.nodes.length) return;
    const mid = (list: Spawn[]) => ({
      x: list.reduce((a, s) => a + s.x, 0) / list.length,
      z: list.reduce((a, s) => a + s.z, 0) / list.length,
    });
    const bases: Record<Team, { x: number; z: number }> = {
      ct: mid(this.world.ctSpawns),
      t: mid(this.world.tSpawns),
    };
    const dist = (p: { x: number; z: number }, q: { x: number; z: number }) => Math.hypot(p.x - q.x, p.z - q.z);
    const pickRandom = <T,>(arr: T[], n: number) => {
      const copy = [...arr];
      const out: T[] = [];
      while (copy.length && out.length < n) out.push(copy.splice(Math.floor(Math.random() * copy.length), 1)[0]);
      return out;
    };
    (["ct", "t"] as Team[]).forEach((team) => {
      const foeBase = team === "ct" ? bases.t : bases.ct;
      const ownBase = team === "ct" ? bases.ct : bases.t;
      const deepPush = nav.nodes.filter((n) => dist(n, foeBase) < 34);
      const midField = nav.nodes.filter((n) => dist(n, foeBase) >= 34 && dist(n, foeBase) < 80);
      const hold = nav.nodes.filter((n) => dist(n, ownBase) < 32);
      const points = team === "t" ? [...pickRandom(deepPush, 16), ...pickRandom(midField, 8)] : [...pickRandom(hold, 10), ...pickRandom(midField, 10)];
      this.objectives[team] = points.length ? points : pickRandom(nav.nodes, 12);
    });
  }

  botFire(bot: Bot, dir: THREE.Vector3) {
    const eye = new THREE.Vector3(bot.x, bot.eyeY, bot.z);
    const def = bot.def;
    const burstWorse = bot.def.auto ? (6 - Math.min(6, Math.max(0, bot.burstLeft))) * 0.005 : 0;
    const movePenalty = bot.speed > 1.4 ? 0.018 : 0;
    const inacc =
      ((0.9 - bot.skill * 0.5) * 0.06 + 0.022 + burstWorse + movePenalty) * this.botAccuracyMul;
    const right = new THREE.Vector3(Math.cos(bot.yaw), 0, -Math.sin(bot.yaw));
    const up = new THREE.Vector3().crossVectors(right, dir).normalize();
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random()) * inacc;
    const d = dir
      .clone()
      .add(right.multiplyScalar(Math.cos(a) * r))
      .add(up.multiplyScalar(Math.sin(a) * r))
      .normalize();

    const worldHit = this.raycastWorldHit(eye, d, def.range);
    let bestT = worldHit ? worldHit.t : def.range;
    let hitPlayer = false;
    let hitBot: Bot | null = null;
    let zone: "head" | "body" | "leg" = "body";

    // ---- remote human players are valid targets for bots (host side) ----
    let hitRemote: RemotePlayer | null = null;
    if (this.netRole === "host") {
      for (const rp of this.remotes.values()) {
        if (!rp.alive || rp.team === bot.team) continue;
        const t = rayBox(eye.x, eye.y, eye.z, d.x, d.y, d.z, {
          minX: rp.x - 0.34,
          maxX: rp.x + 0.34,
          minY: 0,
          maxY: 1.78,
          minZ: rp.z - 0.26,
          maxZ: rp.z + 0.26,
        });
        if (t !== null && t > 0.05 && t < bestT) {
          bestT = t;
          hitRemote = rp;
          hitPlayer = false;
        }
      }
    }

    if (this.alive) {
      const pc = this.playerCollider();
      const t = rayBox(eye.x, eye.y, eye.z, d.x, d.y, d.z, pc);
      if (t !== null && t > 0.05 && t < bestT) {
        bestT = t;
        hitPlayer = true;
        const hy = pc.maxY - 0.3;
        const py0 = eye.y + d.y * t;
        zone = py0 > hy ? "head" : py0 < pc.minY + (pc.maxY - pc.minY) * 0.45 ? "leg" : "body";
      }
    }
    for (const b of this.bots) {
      if (!b.alive || b === bot) continue;
      const t = rayBox(eye.x, eye.y, eye.z, d.x, d.y, d.z, {
        minX: b.x - 0.32,
        maxX: b.x + 0.32,
        minY: b.y,
        maxY: b.y + 1.76,
        minZ: b.z - 0.25,
        maxZ: b.z + 0.25,
      });
      if (t !== null && t > 0.05 && t < bestT) {
        bestT = t;
        hitBot = b;
        hitPlayer = false;
      }
    }

    const point = eye.clone().add(d.clone().multiplyScalar(bestT));
    this.spawnTracer(eye.clone().add(d.clone().multiplyScalar(0.5)), point, def.trace);

    if (hitRemote) {
      // authoritative damage: the host tells that client it got hit
      const dist = bestT;
      let dmg = this.botDamageScale * def.dmg * clamp(1 - (dist - def.falloff) / (def.range - def.falloff + 0.001), 0.5, 1);
      dmg *= bot.team === this.team ? 0 : 1;
      this.spawnImpact(point.x, point.y, point.z, -d.x, -d.y, -d.z, true);
      this.net?.sendEvent("damage", { kind: "player", target: hitRemote.id, amount: Math.round(dmg), angle: 0 });
    } else if (hitPlayer) {
      const dist = bestT;
      let dmg = this.botDamageScale * def.dmg * clamp(1 - (dist - def.falloff) / (def.range - def.falloff + 0.001), 0.5, 1);
      if (zone === "head") dmg *= def.headMul * (this.helmet ? 0.35 : 1);
      else if (zone === "leg") dmg *= def.legMul;
      this.damagePlayer(dmg, bot.x, bot.z, bot.name, def.short);
      this.spawnImpact(point.x, point.y, point.z, -d.x, -d.y, -d.z, true);
    } else if (hitBot) {
      const dist = bestT;
      const dmg = this.botDamageScale * def.dmg * clamp(1 - (dist - def.falloff) / (def.range - def.falloff + 0.001), 0.5, 1);
      if (hitBot.team !== bot.team) {
        const killed = hitBot.takeDamage(dmg, false, bot.x, bot.z, d);
        this.spawnImpact(point.x, point.y, point.z, -d.x, -d.y, -d.z, true);
        if (killed) {
          this.addKill(bot.name, bot.team, hitBot.name, hitBot.team, def.short, false, false, false);
        }
      }
    } else if (worldHit) {
      this.spawnImpact(point.x, point.y, point.z, worldHit.normal[0], worldHit.normal[1], worldHit.normal[2], false);
    }
  }

  private damagePlayer(dmg: number, fromX: number, fromZ: number, killer = "Enemy", weapon = "AK-47") {
    if (!this.alive) return;
    let d = dmg;
    if (this.armor > 0) {
      const absorbed = d * 0.5;
      this.armor = Math.max(0, this.armor - absorbed * 1.3);
      if (this.armor <= 0) this.helmet = false;
      d -= absorbed;
    }
    this.hp = Math.max(0, this.hp - d);
    this.hurtFlash = Math.min(1, 0.4 + d / 60);
    this.lastDamageAngle = Math.atan2(fromX - this.px, -(fromZ - this.pz)) - this.yaw;
    this.audio.hurt();
    this.onEvent({ type: "hurt", amount: Math.round(d), angle: this.lastDamageAngle, hp: Math.max(0, Math.round(this.hp)) });
    if (this.hp <= 0) {
      this.hp = 0;
      this.alive = false;
      this.deaths++;
      this.triggerHeld = false;
      this.scoped = false;
      this.pitch = clamp(this.pitch, -1.5, 0.4);
      const enemyTeam: Team = this.team === "ct" ? "t" : "ct";
      this.addKill(killer, enemyTeam, this.playerName, this.team, weapon, false, false, true);
      // ---- dying costs you the loadout: guns, armour and grenades are lost ----
      this.inventory.clear();
      this.armor = 0;
      this.helmet = false;
      this.activeSlot = 2;
      this.onEvent({ type: "buy", ok: false, text: this.L("buy.gearLost") });
      this.banner = this.L("banner.died");
      this.bannerSub = this.L("banner.diedSub");
      this.spectPos = this.camera.position.clone().add(this.forwardVec().multiplyScalar(-1.4));
      this.pitch = clamp(this.pitch, -1.5, -0.15);
      this.bannerTimer = 3;
      this.onEvent({ type: "banner", text: this.banner, sub: this.bannerSub });
    }
  }

  spawnTracer(from: THREE.Vector3, to: THREE.Vector3, color: number) {
    const slot = this.tracerPool.find((t) => t.life <= 0) ?? this.tracerPool[0];
    const pos = slot.line.geometry.getAttribute("position") as THREE.BufferAttribute;
    pos.setXYZ(0, from.x, from.y, from.z);
    pos.setXYZ(1, to.x, to.y, to.z);
    pos.needsUpdate = true;
    const mat = slot.line.material as THREE.LineBasicMaterial;
    mat.color.setHex(color);
    mat.opacity = 0.9;
    slot.line.visible = true;
    slot.life = 0.07;
  }

  spawnImpact(x: number, y: number, z: number, nx: number, ny: number, nz: number, flesh: boolean) {
    for (let i = 0; i < (flesh ? 6 : 4); i++) {
      const slot = this.impactPool.find((s) => s.life <= 0);
      if (!slot) return;
      const spr = slot.sprite;
      spr.position.set(x, y, z);
      spr.visible = true;
      const mat = spr.material as THREE.SpriteMaterial;
      mat.color.setHex(flesh ? 0xa8221d : 0xc9b48a);
      mat.opacity = 0.95;
      spr.scale.setScalar(flesh ? 0.12 : 0.1);
      slot.life = flesh ? 0.3 : 0.35;
      slot.vy = (flesh ? 1.2 : 0.9) * Math.random() + 0.2;
      const dir = new THREE.Vector3(nx, Math.max(0.1, ny), nz).normalize().multiplyScalar(0.6);
      spr.position.add(dir);
    }
    if (!flesh) {
      const decal = this.decalPool.find((d) => d.life <= 0);
      if (decal) {
        decal.mesh.visible = true;
        decal.mesh.position.set(x + nx * 0.02, y + ny * 0.02, z + nz * 0.02);
        const n = new THREE.Vector3(nx, ny, nz).normalize();
        decal.mesh.lookAt(decal.mesh.position.clone().add(n));
        decal.life = 25;
      }
    }
  }

  muzzleFlash(bot: Bot, on: boolean) {
    bot.parts.flash.visible = on;
    bot.parts.flash.rotation.z = Math.random() * Math.PI;
    if (on) this.botFireTimes.set(bot.id, performance.now());
  }

  botReported(bot: Bot, x: number, z: number) {
    if (this.commTimer > 0 && this.commTimerLast === bot.id) return;
    this.commTimer = 1.4;
    this.commTimerLast = bot.id;
    for (const other of this.bots) {
      if (other.team === bot.team && other.alive && other !== bot) {
        const d = Math.hypot(other.x - x, other.z - z);
        other.receiveContact(x, z, d < 32);
      }
    }
  }

  private commTimer = 0;
  private commTimerLast = -1;

  playerAlive() {
    return this.alive;
  }

  playerPos() {
    return { x: this.px, z: this.pz, alive: this.alive };
  }

  private scoreEntry(name: string, team: Team, isPlayer: boolean) {
    const key = `${team}:${name}`;
    let e = this.scores.get(key);
    if (!e) {
      e = { name, team, kills: 0, deaths: 0, isPlayer };
      this.scores.set(key, e);
    }
    return e;
  }

  // =====================================================================
  // multiplayer
  // =====================================================================
  attachNet(net: NetSession | null) {
    if (this.net === net && net !== null) return; // idempotent
    this.netUnsubscribe?.();
    this.netUnsubscribe = null;
    this.net = net;
    if (!net) {
      this.netRole = "off";
      return;
    }
    this.netRole = net.role;
    // ---- multiplayer is PvP: remove every bot that single player created ----
    if (this.bots.length) {
      for (const b of this.bots) this.scene.remove(b.group);
      this.bots = [];
      this.killfeed = [];
      for (const [key, entry] of [...this.scores.entries()]) {
        if (!entry.isPlayer && !net.players.has(entry.name)) this.scores.delete(key);
      }
    }
    // ---- client: world state comes from the host ----
    net.cb.onSnapshot = (snap) => this.applySnapshot(snap);
    net.cb.onEvent = (kind, payload) => {
      if (kind === "banner") {
        this.banner = String(payload.text ?? "");
        this.bannerSub = payload.sub ? String(payload.sub) : null;
        this.bannerTimer = Number(payload.time ?? 4);
      }
      if (kind === "damage" && payload.kind === "player") {
        const amount = Number(payload.amount ?? 0);
        this.hitFlash = 0.25;
        this.onEvent({ type: "hurt", amount, angle: Number(payload.angle ?? 0) });
      }
    };
    net.cb.onClosed = (reason) => {
      this.banner = "MULTIPLAYER DISCONNECTED";
      this.bannerSub = reason;
      this.bannerTimer = 6;
    };
    // ---- host: apply client inputs to the shared world ----
    if (net.role === "host") {
      net.cb.onInput = (state, shots, hits) => this.onRemoteInput(state, shots, hits);
    }
    // chat + handed-over grenades arrive as events from any peer.
    // A listener (not a callback overwrite) keeps this idempotent across the
    // map restarts that a multiplayer vote triggers.
    this.netUnsubscribe = net.addListener((kind, payload) => {
      if (kind === "chat") {
        const scope = (payload.scope === "team" ? "team" : "all") as "all" | "team";
        const fromTeam = payload.team as Team;
        if (scope === "team" && fromTeam !== this.team) return; // team chat stays in the team
        this.onChat?.({
          from: String(payload.from ?? "?"),
          team: fromTeam,
          text: String(payload.text ?? ""),
          scope,
        });
      }
      if (kind === "throw" && net.role === "host") {
        const kindOf = payload.kind as "he" | "flash" | "smoke";
        const team = payload.team as Team;
        this.audio.pinPull();
        this.spawnGrenade(
          kindOf,
          new THREE.Vector3(Number(payload.x), Number(payload.y), Number(payload.z)),
          new THREE.Vector3(Number(payload.dx), Number(payload.dy), Number(payload.dz)),
          team,
        );
      }
      if (kind === "damage" && payload.target === this.net?.myId) {
        // the host told *me* I got hit
        const amount = Number(payload.amount ?? 0);
        this.hp = Math.max(0, this.hp - amount);
        this.hurtFlash = Math.min(1, 0.4 + amount / 60);
        this.hitFlash = 0.25;
        this.audio.hurt();
        this.onEvent({ type: "hurt", amount, angle: 0 });
      }
    });
    this.banner = net.role === "host" ? "SERVER ONLINE" : "CONNECTED";
    this.bannerSub = net.role === "host" ? "Waiting for players…" : null;
    this.bannerTimer = 4;
  }

  /** the player is typing: suspend gameplay but keep the match running */
  beginTextInput() {
    this.setChatOpen(true);
    this.softUnlock = true; // tells the lock handler not to pause the game
    this.exitLock();
  }

  /** typing finished: re-grab the mouse if we can */
  endTextInput() {
    this.setChatOpen(false);
    this.requestLock();
  }

  setChatOpen(open: boolean) {
    this.chatOpen = open;
    if (open) {
      this.keys.clear();
      this.triggerHeld = false;
      this.shotPressed = false;
    }
  }

  /** send a chat line (works in single player too — it just echoes locally) */
  sendChat(text: string, scope: "all" | "team") {
    const clean = text.trim().slice(0, 120);
    if (!clean) return;
    const payload = { from: this.playerName, team: this.team, text: clean, scope, t: Date.now() };
    if (this.net) this.net.sendEvent("chat", payload);
    this.onChat?.({ from: this.playerName, team: this.team, text: clean, scope, self: true });
  }

  /** host side: relay a client's hit reports onto the bots */
  private onRemoteInput(state: NetPlayerState, shots: number, hits: { botId: number; dmg: number; head: boolean; playerId?: string }[]) {
    const entry = this.scoreEntry(state.name, state.team, false);
    entry.kills = state.kills;
    entry.deaths = state.deaths;
    for (const h of hits) {
      if (h.playerId) {
        // another human was shot: apply authoritative damage and tell them
        const victim = this.net?.players.get(h.playerId);
        if (!victim || !victim.alive || victim.id === state.id) continue;
        let dmg = h.dmg;
        if (victim.armor > 0) {
          victim.armor = Math.max(0, victim.armor - dmg * 0.5);
          dmg *= 0.5;
        }
        victim.hp = Math.max(0, victim.hp - Math.round(dmg));
        const died = victim.hp <= 0;
        if (died) victim.alive = false;
        this.net?.sendEvent("damage", { target: h.playerId, amount: Math.round(dmg), angle: 0 });
        if (died) this.addKill(state.name, state.team, victim.name, victim.team, "RIFLE", h.head, false, false);
        continue;
      }
      const bot = this.bots.find((b) => b.id === h.botId);
      if (!bot || !bot.alive) continue;
      const killed = bot.takeDamage(h.dmg, h.head, state.x, state.z);
      if (killed) {
        this.addKill(state.name, state.team, bot.name, bot.team, "RIFLE", h.head, false, false);
        this.net?.sendEvent("event" as never, {});
      }
    }
    for (let i = 0; i < shots; i++) {
      // clients shoot: give the host a tracer to draw toward that player
      const rp = this.remotes.get(state.id);
      if (rp) rp.muzzleTimer = 0.06;
    }
  }

  /** client side: rebuild the world from a host snapshot */
  private applySnapshot(snap: Snapshot) {
    this.round = snap.round.round;
    this.scoreCT = snap.round.scoreCT;
    this.scoreT = snap.round.scoreT;
    if (this.roundState !== snap.round.state) {
      const wasFreeze = this.roundState === "freeze";
      this.roundState = snap.round.state;
      if (wasFreeze && snap.round.state === "live") {
        this.banner = this.L("banner.live");
        this.bannerSub = null;
        this.bannerTimer = 2.5;
      }
    }
    this.roundTimer = snap.round.time;
    // ---- bots: driven by the host, no local AI ----
    for (const bs of snap.bots) {
      const bot = this.bots.find((b) => b.id === bs.id);
      if (!bot) continue;
      const prevAlive = bot.alive;
      bot.applyNetState(bs.x, bs.z, bs.y, bs.yaw, bs.hp, bs.alive);
      if (prevAlive && !bs.alive) this.audio.death();
    }
    // ---- remote players ----
    const seen = new Set<string>();
    for (const ps of snap.players) {
      if (ps.id === this.net?.myId) {
        // authoritative numbers for the local player
        this.hp = ps.hp;
        this.armor = ps.armor;
        this.money = ps.money;
        this.kills = ps.kills;
        this.deaths = ps.deaths;
        if (!ps.alive && this.alive) this.killLocalFromNet();
        continue;
      }
      seen.add(ps.id);
      this.upsertRemote(ps);
    }
    for (const [id, rp] of this.remotes) {
      if (!seen.has(id)) {
        this.scene.remove(rp.model.group);
        this.scene.remove(rp.tag);
        this.remotes.delete(id);
      }
    }
    // ---- grenades owned by the host: mirror them for visuals ----
    const grenadeIds = new Set<number>();
    for (const g of snap.grenades ?? []) {
      grenadeIds.add(g.id);
      let mesh = this.netGrenadeMeshes.get(g.id);
      if (!mesh) {
        mesh = new THREE.Mesh(
          new THREE.SphereGeometry(0.11, 10, 8),
          new THREE.MeshStandardMaterial({
            color: g.kind === "he" ? 0x3f4a2f : g.kind === "flash" ? 0x9aa2ad : 0x2f5d8a,
            roughness: 0.6,
            metalness: 0.35,
          }),
        );
        this.scene.add(mesh);
        this.netGrenadeMeshes.set(g.id, mesh);
      }
      mesh.position.set(g.x, g.y, g.z);
    }
    for (const [id, mesh] of this.netGrenadeMeshes) {
      if (grenadeIds.has(id)) continue;
      // it detonated on the host — play the effect locally
      this.audio.explosion(0);
      this.scene.remove(mesh);
      (mesh.geometry as THREE.BufferGeometry).dispose();
      (mesh.material as THREE.Material).dispose();
      this.netGrenadeMeshes.delete(id);
    }
  }

  private killLocalFromNet() {
    this.alive = false;
    this.triggerHeld = false;
    this.scoped = false;
    this.inventory.clear();
    this.armor = 0;
    this.helmet = false;
    this.spectPos = this.camera.position.clone().add(this.forwardVec().multiplyScalar(-1.4));
    this.banner = this.L("banner.died");
    this.bannerSub = this.L("banner.diedSub");
    this.bannerTimer = 3;
  }

  /** create or update the mesh of a remote human player */
  private upsertRemote(ps: NetPlayerState) {
    let rp = this.remotes.get(ps.id);
    if (!rp) {
      const model = buildHumanoid(ps.team);
      this.scene.add(model.group);
      const tag = buildNameTag(ps.name, ps.team === "t" ? "#ffb47a" : "#8fd0ff");
      model.group.add(tag);
      rp = {
        id: ps.id,
        name: ps.name,
        team: ps.team,
        x: ps.x,
        z: ps.z,
        y: ps.y,
        yaw: ps.yaw,
        pitch: ps.pitch,
        hp: ps.hp,
        armor: ps.armor,
        alive: ps.alive,
        kills: ps.kills,
        deaths: ps.deaths,
        money: ps.money,
        targetX: ps.x,
        targetZ: ps.z,
        targetYaw: ps.yaw,
        model,
        tag,
        muzzleTimer: 0,
      };
      this.remotes.set(ps.id, rp);
    }
    const wasAlive = rp.alive;
    const entry = this.scores.get(`${ps.team}:${ps.name}`) ?? { name: ps.name, team: ps.team, kills: 0, deaths: 0, isPlayer: false };
    entry.kills = ps.kills;
    entry.deaths = ps.deaths;
    this.scores.set(`${ps.team}:${ps.name}`, entry);
    rp.hp = ps.hp;
    rp.armor = ps.armor;
    rp.alive = ps.alive;
    rp.kills = ps.kills;
    rp.deaths = ps.deaths;
    rp.money = ps.money;
    rp.targetX = ps.x;
    rp.targetZ = ps.z;
    rp.targetYaw = ps.yaw;
    rp.pitch = ps.pitch;
    rp.team = ps.team;
    rp.model.group.visible = ps.alive;
    rp.tag.visible = ps.alive;
    if (wasAlive && !ps.alive) this.audio.death();
  }

  /** host side: build a snapshot of everything clients must know */
  private buildSnapshot(): Snapshot {
    const players: NetPlayerState[] = [
      {
        id: this.net?.myId ?? "host",
        name: this.playerName,
        team: this.team,
        x: this.px,
        z: this.pz,
        y: this.feetY,
        yaw: this.yaw,
        pitch: this.pitch,
        hp: Math.max(0, Math.round(this.hp)),
        armor: Math.round(this.armor),
        alive: this.alive,
        kills: this.kills,
        deaths: this.deaths,
        money: this.money,
      },
      ...(this.net ? [...this.net.players.values()] : []),
    ];
    return {
      t: performance.now(),
      seq: 0,
      round: { round: this.round, state: this.roundState, time: this.roundTimer, scoreCT: this.scoreCT, scoreT: this.scoreT },
      bots: this.bots.map((b) => ({ id: b.id, x: b.x, z: b.z, y: b.y, yaw: b.yaw, hp: Math.max(0, Math.round(b.hp)), alive: b.alive })),
      players,
      grenades: this.grenades.map((g) => ({ id: g.id, kind: g.kind, x: g.mesh.position.x, y: g.mesh.position.y, z: g.mesh.position.z })),
    };
  }

  private localNetState(): NetPlayerState {
    return {
      id: this.net?.myId ?? "local",
      name: this.playerName,
      team: this.team,
      x: this.px,
      z: this.pz,
      y: this.feetY,
      yaw: this.yaw,
      pitch: this.pitch,
      hp: Math.max(0, Math.round(this.hp)),
      armor: Math.round(this.armor),
      alive: this.alive,
      kills: this.kills,
      deaths: this.deaths,
      money: this.money,
    };
  }

  /** called every frame: 20 Hz snapshot/uplink + remote interpolation */
  private updateNet(dt: number) {
    if (!this.net) return;
    for (const rp of this.remotes.values()) {
      if (!rp.alive) continue;
      // smooth interpolation towards the latest received position
      const k = Math.min(1, dt * 12);
      rp.x += (rp.targetX - rp.x) * k;
      rp.z += (rp.targetZ - rp.z) * k;
      rp.y += (0 - rp.y) * k;
      rp.yaw += angleDelta(rp.yaw, rp.targetYaw) * k;
      rp.model.group.position.set(rp.x, rp.y, rp.z);
      rp.model.group.rotation.y = rp.yaw;
      rp.model.parts.head.rotation.x = clamp(rp.pitch, -0.6, 0.6);
      // simple walk sway so remotes look alive
      const speed = Math.hypot(rp.targetX - rp.x, rp.targetZ - rp.z);
      const swing = Math.sin(performance.now() * 0.006) * Math.min(1, speed * 3) * 0.6;
      rp.model.parts.legL.rotation.x = swing;
      rp.model.parts.legR.rotation.x = -swing;
      rp.model.parts.armL.rotation.x = 0.9 - swing * 0.3;
      rp.model.parts.armR.rotation.x = 0.9 + swing * 0.3;
      rp.muzzleTimer = Math.max(0, rp.muzzleTimer - dt);
      rp.model.parts.flash.visible = rp.muzzleTimer > 0;
      // hide remotes that are very close to the camera (they'd block the view)
      const d = Math.hypot(rp.x - this.px, rp.z - this.pz);
      rp.model.group.visible = d > 0.9;
    }

    this.netSendTimer += dt;
    if (this.netSendTimer >= 0.05) {
      this.netSendTimer = 0;
      if (this.netRole === "client") {
        this.net.sendInput(this.localNetState(), this.netShotSinceLast, this.netHitBatch);
        this.netShotSinceLast = 0;
        this.netHitBatch = [];
      } else if (this.netRole === "host") {
        this.net.sendSnapshot(this.buildSnapshot());
      }
    }
  }

  private addKill(
    killer: string,
    killerTeam: Team,
    victim: string,
    victimTeam: Team,
    weapon: string,
    headshot: boolean,
    killByPlayer: boolean,
    victimIsPlayer: boolean,
  ) {
    this.killfeed.push({
      id: this.killfeedId++,
      killer,
      killerTeam,
      victim,
      victimTeam,
      weapon,
      headshot,
      killByPlayer,
      victimIsPlayer,
      time: performance.now(),
    });
    if (this.killfeed.length > 6) this.killfeed.shift();
    if (!killByPlayer || killer !== this.playerName) this.scoreEntry(killer, killerTeam, killer === this.playerName).kills++;
    this.scoreEntry(victim, victimTeam, victim === this.playerName).deaths++;
  }

  private flashMuzzleView(dur: number) {
    this.muzzleTimer = dur;
    this.vmFlash.visible = true;
    this.vmFlash.rotation.z = Math.random() * Math.PI;
    this.muzzleLight.intensity = 2.4;
    this.muzzleLight.position.copy(this.camera.position).add(this.forwardVec().multiplyScalar(1.2));
  }

  // =====================================================================
  // knife: light slash (LMB) / heavy stab (RMB) with 3x backstab damage
  // =====================================================================
  private knifeAttack(heavy: boolean) {
    if (this.chatOpen) return;
    if (!this.alive || !this.locked || this.paused) return;
    if (this.roundState !== "live") return;
    if (this.deployTimer > 0 || this.reloadTimer > 0) return;
    if (this.knifeTimer > 0) return;
    this.inspectTimer = 0;
    this.scoped = false;

    const duration = heavy ? 0.85 : 0.42;
    this.knifeTimer = duration;
    this.knifeHeavy = heavy;
    if (heavy) this.audio.knifeStab();
    else this.audio.knifeWhoosh();
    // damage lands at the end of the strike, like a real swing
    window.setTimeout(() => this.knifeResolve(), duration * (heavy ? 0.5 : 0.4) * 1000);
  }

  /** called mid-swing so the hit lands together with the animation */
  private knifeResolve() {
    if (!this.alive || this.roundState !== "live") return;
    const heavy = this.knifeHeavy;
    const eye = new THREE.Vector3(this.px, this.feetY + (this.crouching ? 1.18 : 1.62), this.pz);
    const dir = this.forwardVec();
    const range = heavy ? 2.8 : 2.2;
    const hit = this.raycastBots(eye, dir, range);
    if (!hit) return;

    const fx = -Math.sin(hit.bot.yaw);
    const fz = -Math.cos(hit.bot.yaw);
    const tx = this.px - hit.bot.x;
    const tz = this.pz - hit.bot.z;
    const tl = Math.hypot(tx, tz) || 1;
    const facing = (fx * tx + fz * tz) / tl;
    const backstab = facing < 0.35;

    let dmg = heavy ? 78 : 44;
    if (backstab) dmg *= 2.6;
    if (hit.zone === "head") dmg *= 2;

    const killed = hit.bot.takeDamage(dmg, false, this.px, this.pz, dir);
    const point = eye.clone().add(dir.clone().multiplyScalar(hit.t));
    this.spawnImpact(point.x, point.y, point.z, -dir.x, -dir.y, -dir.z, true);
    this.shotsFired++;
    this.shotsHit++;
    this.hitMarker = 0.22;
    this.hitMarkerHead = false;
    this.hitFlash = 0.3;
    this.audio.knifeHit();
    if (backstab) this.onEvent({ type: "buy", ok: true, text: this.L("buy.backstab", { dmg: Math.round(dmg) }) });
    if (killed) {
      this.kills++;
      this.money = Math.min(MAX_MONEY, Math.max(0, this.money + 1500));
      this.addKill(this.playerName, this.team, hit.bot.name, hit.bot.team, backstab ? "KNIFE-BS" : "KNIFE", false, true, false);
      this.onEvent({ type: "damage", amount: Math.round(dmg), headshot: false, killed: true });
    } else {
      this.onEvent({ type: "damage", amount: Math.round(dmg), headshot: false, killed: false });
    }
  }

  // =====================================================================
  // grenades (slot 4, thrown with G)
  // =====================================================================
  throwGrenade() {
    if (this.chatOpen) return;
    if (!this.alive || !this.locked || this.paused) return;
    if (this.roundState !== "live") return;
    if (this.deployTimer > 0 || this.reloadTimer > 0 || this.grenadeCooldown > 0) return;
    const w = this.weapon;
    if (w.def.slot !== 4) return;
    this.inspectTimer = 0;
    this.grenadeCooldown = 1.1;
    this.audio.pinPull();

    const kind = w.def.id as "he" | "flash" | "smoke";
    const eye = new THREE.Vector3(this.px, this.feetY + (this.crouching ? 1.18 : 1.62), this.pz);
    const dir = this.forwardVec().multiplyScalar(19);
    dir.y += 5.2;
    if (this.net && this.netRole === "client") {
      // multiplayer clients hand the throw to the host (it owns physics + damage)
      this.net.sendEvent("throw", { kind, x: eye.x, y: eye.y, z: eye.z, dx: dir.x, dy: dir.y, dz: dir.z, team: this.team });
    } else {
      this.spawnGrenade(kind, eye, dir, this.team);
    }

    // consume it, then fall back to the primary weapon
    w.mag = 0;
    w.reserve = 0;
    this.inventory.delete(4);
    if (this.lastSlot === 4) this.lastSlot = 2;
    this.activeSlot = this.inventory.has(1) ? 1 : this.inventory.has(2) ? 2 : 3;
    this.deployTimer = this.weapon.def.deploy;
    this.updateViewModel();
  }

  /** BotHost: a bot lobs a grenade along a ballistic arc */
  botThrowGrenade(bot: Bot, tx: number, tz: number, kind: "he" | "flash" | "smoke") {
    const from = new THREE.Vector3(bot.x, bot.eyeY - 0.25, bot.z);
    const dist = Math.hypot(tx - from.x, tz - from.z);
    const t = clamp(dist / 17, 0.7, 2.4); // flight time
    const vel = new THREE.Vector3((tx - from.x) / t, (0.4 - from.y) / t + 0.5 * 22 * t, (tz - from.z) / t);
    this.audio.pinPull();
    this.spawnGrenade(kind, from, vel, bot.team);
  }

  spawnGrenade(kind: "he" | "flash" | "smoke", pos: THREE.Vector3, vel: THREE.Vector3, ownerTeam: Team = this.team) {
    const gid = this.nextGrenadeId++;
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 10, 8),
      new THREE.MeshStandardMaterial({
        color: kind === "he" ? 0x3f4a2f : kind === "flash" ? 0x9aa2ad : 0x2f5d8a,
        roughness: 0.6,
        metalness: 0.35,
      }),
    );
    mesh.position.copy(pos);
    this.scene.add(mesh);
    // fuse: smoke pops almost immediately, HE/flash follow the classic ~3 s timer
    this.grenades.push({ id: gid, kind, mesh, vel: vel.clone(), timer: kind === "smoke" ? 1.1 : 2.6, ownerTeam });
  }

  private updateGrenades(dt: number) {
    for (let i = this.grenades.length - 1; i >= 0; i--) {
      const gr = this.grenades[i];
      const p = gr.mesh.position;
      gr.vel.y -= 22 * dt;
      const nx = p.x + gr.vel.x * dt;
      const nz = p.z + gr.vel.z * dt;
      const ny = p.y + gr.vel.y * dt;
      // bounce off the world
      const hitX = this.colliders.some(
        (c) => nx > c.minX - 0.12 && nx < c.maxX + 0.12 && p.z > c.minZ - 0.12 && p.z < c.maxZ + 0.12 && ny > c.minY && ny < c.maxY,
      );
      const hitZ = this.colliders.some(
        (c) => p.x > c.minX - 0.12 && p.x < c.maxX + 0.12 && nz > c.minZ - 0.12 && nz < c.maxZ + 0.12 && ny > c.minY && ny < c.maxY,
      );
      if (hitX) gr.vel.x *= -0.42;
      if (hitZ) gr.vel.z *= -0.42;
      let ground = 0;
      for (const c of this.colliders) {
        if (nx > c.minX && nx < c.maxX && nz > c.minZ && nz < c.maxZ && c.maxY <= p.y + 0.1) ground = Math.max(ground, c.maxY);
      }
      if (ny <= ground && gr.vel.y < 0) {
        p.set(nx, ground + 0.11, nz);
        gr.vel.y = Math.abs(gr.vel.y) * 0.32;
        gr.vel.x *= 0.62;
        gr.vel.z *= 0.62;
      } else {
        p.set(nx, ny, nz);
      }
      gr.mesh.rotation.x += dt * 6;
      gr.mesh.rotation.z += dt * 4;

      gr.timer -= dt;
      if (gr.timer <= 0) {
        if (this.roundState === "live") this.detonate(gr.kind, p.x, p.y, p.z, gr.ownerTeam);
        this.scene.remove(gr.mesh);
        (gr.mesh.geometry as THREE.BufferGeometry).dispose();
        this.grenades.splice(i, 1);
      }
    }
    // billboard the smoke puffs / flash stars / shockwave rings
    for (const s of [...this.smokes, ...this.flashStars]) {
      const wasLife = s.life;
      s.life -= dt;
      if (s.ring) {
        const age = s.startLife - Math.max(0, s.life);
        const r = s.ring.r0 + s.ring.speed * age * (1 - age * 0.5);
        if (!s.ringCenter) s.ringCenter = { x: s.sprite.position.x, y: s.sprite.position.y, z: s.sprite.position.z };
        s.sprite.position.x = s.ringCenter.x + Math.cos(s.ring.a) * r;
        s.sprite.position.z = s.ringCenter.z + Math.sin(s.ring.a) * r;
        s.sprite.scale.setScalar(s.baseScale * (1 + age * 2.2));
      }
      const age = s.startLife - Math.max(0, s.life);
      // gravity is opt-in: smoke must hover, only debris / embers fall
      if (s.gravity) {
        s.vy -= s.gravity * dt;
        s.sprite.position.y += s.vy * dt;
      } else if (s.vy) {
        // rising gas: floats up to a ceiling then holds
        s.sprite.position.y += s.vy * dt;
        if (s.ceiling !== undefined && s.sprite.position.y >= s.ceiling) {
          s.sprite.position.y = s.ceiling;
          s.vy = 0;
        }
      }
      if (s.minY !== undefined && s.sprite.position.y < s.minY) s.sprite.position.y = s.minY;
      const mat = s.sprite.material as THREE.SpriteMaterial;
      // hold full opacity, fade in quickly and fade out only near the end
      const fadeIn = s.fadeIn ?? 0.15;
      const fadeOut = s.fadeOut ?? s.fadeMax ?? 1;
      mat.opacity = Math.min(1, age / fadeIn, Math.max(0, s.life / fadeOut)) * (s.maxOpacity ?? 1);
      s.sprite.scale.setScalar(s.baseScale + (s.grow ?? 0) * age);
      if (s.life <= 0 && wasLife > 0) {
        this.scene.remove(s.sprite);
        (s.sprite.material as THREE.SpriteMaterial).dispose();
        const idx = this.smokes.indexOf(s);
        if (idx >= 0) this.smokes.splice(idx, 1);
        const jdx = this.flashStars.indexOf(s);
        if (jdx >= 0) this.flashStars.splice(jdx, 1);
      }
    }
    for (let i = this.explosionLights.length - 1; i >= 0; i--) {
      const l = this.explosionLights[i];
      l.life -= dt;
      l.light.intensity = Math.max(0, l.life / 0.55) * 26;
      if (l.life <= 0) {
        this.scene.remove(l.light);
        l.light.dispose();
        this.explosionLights.splice(i, 1);
      }
    }
  }

  private detonate(kind: "he" | "flash" | "smoke", x: number, y: number, z: number, ownerTeam: Team) {
    if (kind === "he") {
      this.audio.explosion(Math.hypot(this.px - x, this.pz - z));
      const radius = 9;
      for (const b of this.bots) {
        if (!b.alive || b.team === ownerTeam) continue; // no friendly fire from nades
        const d = Math.hypot(b.x - x, b.z - z, b.y + 0.9 - y);
        if (d > radius) continue;
        const dmg = 98 * (1 - d / radius) * (1 - d / radius);
        const push = new THREE.Vector3(b.x - x, 0.35, b.z - z).normalize();
        b.takeDamage(dmg, false, x, z, push);
      }
      if (this.alive && this.roundState === "live" && this.team !== ownerTeam) {
        const d = Math.hypot(this.px - x, this.pz - z, this.feetY + 1 - y);
        if (d < radius) this.damagePlayer(98 * (1 - d / radius) * (1 - d / radius), x, z, this.weaponLabel(WEAPONS.he), "HE");
      }
      // ---- explosion animation: fireball core, expanding ring, embers, dust ----
      const light = new THREE.PointLight(0xffb060, 26, 26, 2);
      light.position.set(x, y + 0.6, z);
      this.scene.add(light);
      this.explosionLights.push({ light, life: 0.55 });
      // core fireball
      for (let i = 0; i < 18; i++) {
        const s = this.makeEffectSprite(i % 2 ? 0xfff0b0 : 0xff9a3c, true);
        s.sprite.position.set(x + (Math.random() - 0.5) * 1.2, y + 0.2 + Math.random() * 0.8, z + (Math.random() - 0.5) * 1.2);
        s.baseScale = 1.1 + Math.random();
        s.grow = 2.6;
        s.startLife = s.life = 0.55 + Math.random() * 0.3;
        s.fadeIn = 0.05;
        s.fadeOut = 0.5;
        s.maxOpacity = 1;
        s.vy = 1.2 + Math.random() * 2.2;
        s.gravity = 3.2; // embers arc and fall
        s.minY = y + 0.15;
        this.smokes.push(s);
      }
      // expanding shockwave ring (flat disc of puffs racing outward)
      for (let i = 0; i < 26; i++) {
        const a = (i / 26) * Math.PI * 2;
        const s = this.makeEffectSprite(0xffd08a, true);
        s.sprite.position.set(x, y + 0.25, z);
        s.ring = { a, r0: 0.6, speed: 12 };
        s.baseScale = 1.0;
        s.grow = 0.0;
        s.startLife = s.life = 0.42;
        s.fadeIn = 0.03;
        s.fadeOut = 0.4;
        s.maxOpacity = 0.9;
        s.vy = 0;
        this.smokes.push(s);
      }
      // lingering smoke + dust
      for (let i = 0; i < 26; i++) {
        const s = this.makeEffectSprite(0x6a625a, false);
        s.sprite.position.set(x + (Math.random() - 0.5) * 3, y + Math.random() * 1.6, z + (Math.random() - 0.5) * 3);
        s.baseScale = 2.0 + Math.random();
        s.grow = 0.35;
        s.startLife = s.life = 6 + Math.random() * 3;
        s.fadeIn = 0.6;
        s.fadeOut = 2.2;
        s.maxOpacity = 0.6;
        s.vy = 0.8 + Math.random();
        s.ceiling = y + 4;
        s.gravity = 0;
        this.smokes.push(s);
      }
    } else if (kind === "flash") {
      this.audio.flashbang(Math.hypot(this.px - x, this.pz - z));
      const eye = new THREE.Vector3(this.px, this.feetY + 1.4, this.pz);
      const toG = new THREE.Vector3(x, y, z).sub(eye);
      const dist = toG.length();
      const look = this.forwardVec();
      const dot = toG.normalize().dot(look);
      // your own flash blinds you as well — you only get punished for looking at it
      if (this.alive && this.roundState === "live" && dist < 32 && dot > -0.4) {
        const strength = clamp(1 - dist / 32, 0.2, 1) * (dot > 0.6 ? 1 : dot > 0 ? 0.8 : 0.55);
        const duration = 4.0 + 1.6 * strength; // 4.0 - 5.6 s, never less than 4 s
        this.flashBlind = Math.max(this.flashBlind, duration);
        this.flashBlindMax = Math.max(this.flashBlindMax, this.flashBlind);
        this.audio.flashbang(Math.hypot(this.px - x, this.pz - z));
      }
      for (const b of this.bots) {
        if (!b.alive) continue;
        const bd = Math.hypot(b.x - x, b.z - z);
        if (bd < 30) b.blindTimer = Math.max(b.blindTimer, 3.4 * clamp(1 - bd / 30, 0.2, 1));
      }
      for (let i = 0; i < 14; i++) {
        const s = this.makeEffectSprite(0xffffff, true);
        s.sprite.position.set(x, y, z);
        s.baseScale = 0.25;
        s.grow = 1.4;
        s.startLife = s.life;
        s.vy = 2.4;
        this.flashStars.push(s);
      }
    } else {
      this.audio.smokePop();
      // ---- smoke: 92 puffs spread over an 11 m disc, hovering for 20-26 s ----
      for (let i = 0; i < 92; i++) {
        const a = Math.random() * Math.PI * 2;
        const r = Math.pow(Math.random(), 0.6) * 5.5;
        const s = this.makeEffectSprite(0xd9d9d9, false);
        const y0 = y + Math.random() * 3.2;
        s.sprite.position.set(x + Math.cos(a) * r, y0, z + Math.sin(a) * r);
        const scale = 2.4 + Math.random() * 1.7;
        s.sprite.scale.setScalar(scale);
        s.baseScale = scale;
        s.grow = 0.045; // barely grows: size stays as tuned
        const life = 20 + Math.random() * 6;
        s.startLife = s.life = life;
        s.fadeIn = 0.5;
        s.fadeOut = 2.2; // full density for ~18-24 s, then a soft dissolve
        s.maxOpacity = 0.85;
        s.vy = 0.22 + Math.random() * 0.2;
        s.ceiling = y0 + 1.8; // hover, never sink
        s.minY = y0 - 0.4;
        s.gravity = 0; // no falling gas
        this.smokes.push(s);
      }
      this.flashBlind = Math.max(0, this.flashBlind - 0.35); // smoke also dampens blinding
    }
  }

  private makeEffectSprite(color: number, additive: boolean) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 32;
    const ctx = canvas.getContext("2d")!;
    const grd = ctx.createRadialGradient(16, 16, 0, 16, 16, 15);
    grd.addColorStop(0, `#${color.toString(16).padStart(6, "0")}`);
    grd.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, 32, 32);
    const tex = new THREE.CanvasTexture(canvas);
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending }),
    );
    this.scene.add(sprite);
    return {
      sprite,
      life: 0.9,
      vy: 0,
      baseScale: 0.4,
      grow: 0,
      startLife: 0.9,
      fadeMax: 1.1,
      fadeIn: 0.15,
      fadeOut: 0.9,
      maxOpacity: 1,
    } as EffectSprite;
  }

  private startInspect() {
    if (!this.alive || this.paused || !this.locked || this.scoped) return;
    if (this.reloadTimer > 0 || this.deployTimer > 0 || this.grenadeCooldown > 0.2) return;
    if (this.inspectTimer > 0 || this.knifeTimer > 0) return;
    this.inspectTimer = INSPECT_TIME[this.weapon.def.slot] ?? 1.35;
    this.audio.switchWeapon();
  }

  /** Enemy bots within earshot react to your gunfire. */
  private alertNearbyBots(radius: number) {
    for (const b of this.bots) {
      if (!b.alive || b.team === this.team) continue;
      if (Math.hypot(b.x - this.px, b.z - this.pz) < radius) b.receiveContact(this.px, this.pz, false);
    }
  }

  private toggleScope() {
    if (this.weapon.def.zoom === null) return;
    this.scoped = !this.scoped;
    this.audio.switchWeapon();
  }

  // =====================================================================
  // per-frame update
  // =====================================================================
  private updatePlayer(dt: number) {
    // ---- arrow keys: always-available keyboard look (also used in free-look) ----
    if (this.locked || this.lookFallback) {
      const kYaw = (this.keys.has("ArrowLeft") ? 1 : 0) - (this.keys.has("ArrowRight") ? 1 : 0);
      const kPitch = (this.keys.has("ArrowUp") ? 1 : 0) - (this.keys.has("ArrowDown") ? 1 : 0);
      if (kYaw) this.yaw += kYaw * 2.1 * dt;
      if (kPitch) this.pitch = clamp(this.pitch + kPitch * 1.5 * dt, -1.52, 1.52);
    }
    const sens = 0.0021 * this.settings.sensitivity * (this.scoped ? 0.34 : 1);
    this.yaw -= this.lookDx * sens;
    this.pitch -= this.lookDy * sens * (this.settings.invertY ? -1 : 1);
    this.pitch = clamp(this.pitch, -1.52, 1.52);
    this.lookDx = 0;
    this.lookDy = 0;

    const rec = Math.exp(-7 * dt);
    const rp = Math.abs(this.recoilRecoverP) * Math.min(1, dt * 9);
    const ry = Math.abs(this.recoilRecoverY) * Math.min(1, dt * 9);
    this.pitch -= rp * Math.sign(this.recoilRecoverP);
    this.yaw -= ry * Math.sign(this.recoilRecoverY);
    this.recoilRecoverP *= rec;
    this.recoilRecoverY *= rec;

    if (this.alive) {
      const def = this.weapon.def;
      const crouch = this.keys.has("ControlLeft") || this.keys.has("KeyC");
      this.crouching = crouch;
      // freezetime: you can look around and buy, but not move (CS rule)
      const frozen = this.roundState === "freeze" || this.chatOpen || this.voting;
      let maxSpeed = 5.35 * def.moveMul;
      if (this.keys.has("ShiftLeft")) maxSpeed *= 0.52;
      if (crouch) maxSpeed *= 0.42;
      if (this.scoped) maxSpeed *= 0.5;

      let ix = 0;
      let iz = 0;
      if (!frozen) {
        if (this.keys.has("KeyW")) iz -= 1;
        if (this.keys.has("KeyS")) iz += 1;
        if (this.keys.has("KeyA")) ix -= 1;
        if (this.keys.has("KeyD")) ix += 1;
      }
      const fx = -Math.sin(this.yaw);
      const fz = -Math.cos(this.yaw);
      const rx = Math.cos(this.yaw);
      const rz = -Math.sin(this.yaw);
      let wishX = fx * -iz + rx * ix;
      let wishZ = fz * -iz + rz * ix;
      const wl = Math.hypot(wishX, wishZ);
      if (wl > 0.0001) {
        wishX /= wl;
        wishZ /= wl;
      }

      const accel = this.onGround ? 58 : 14;
      this.pvx += wishX * accel * dt;
      this.pvz += wishZ * accel * dt;
      const sp = Math.hypot(this.pvx, this.pvz);
      if (sp > maxSpeed) {
        this.pvx = (this.pvx / sp) * maxSpeed;
        this.pvz = (this.pvz / sp) * maxSpeed;
      }
      if (wl < 0.0001 && this.onGround) {
        const damp = Math.exp(-12 * dt);
        this.pvx *= damp;
        this.pvz *= damp;
      }

      if (!frozen && this.keys.has("Space") && this.onGround) {
        this.pvy = 6.7;
        this.onGround = false;
        this.audio.footstep(0.16);
      }
      if (frozen) {
        this.pvx = 0;
        this.pvz = 0;
      }
      this.pvy -= 22 * dt;

      const body = {
        x: this.px,
        z: this.pz,
        y: this.feetY,
        radius: 0.42,
        height: crouch ? 1.25 : 1.72,
        feetY: this.feetY,
      };
      moveAndCollide(body, this.pvx * dt, this.pvz * dt, this.colliders);
      this.px = body.x;
      this.pz = body.z;

      const wasOnGround = this.onGround;
      this.feetY += this.pvy * dt;
      const gh = groundHeight(this.px, this.pz, 0.42, this.colliders, Math.max(this.feetY, 0));
      if (this.feetY <= gh) {
        if (!wasOnGround && this.pvy < -4) this.audio.footstep(0.3);
        this.feetY = gh;
        this.pvy = 0;
        this.onGround = true;
      } else {
        this.onGround = false;
      }

      const speed = Math.hypot(this.pvx, this.pvz);
      if (this.onGround && speed > 0.6) {
        const before = Math.floor(this.bobT / 2.1);
        this.bobT += speed * dt;
        if (Math.floor(this.bobT / 2.1) > before) {
          this.audio.footstep(speed > 4.4 ? 0.3 : 0.15);
          if (!this.crouching) this.alertNearbyBots(speed > 4.4 ? 17 : 7);
        }
      }
      this.roll += (-0.02 * ix - this.roll) * Math.min(1, dt * 5);
      this.roll += (Math.random() - 0.5) * (speed / 5) * 0.003;
    } else {
      // ---------- free cam: fly around the map while waiting for the next round
      if (!this.spectPos) this.spectPos = this.camera.position.clone();
      const fwd = this.forwardVec();
      const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      let mx = 0;
      let my = 0;
      let mz = 0;
      if (this.locked) {
        if (this.keys.has("KeyW")) { mx += fwd.x; my += fwd.y; mz += fwd.z; }
        if (this.keys.has("KeyS")) { mx -= fwd.x; my -= fwd.y; mz -= fwd.z; }
        if (this.keys.has("KeyA")) { mx -= right.x; mz -= right.z; }
        if (this.keys.has("KeyD")) { mx += right.x; mz += right.z; }
        if (this.keys.has("Space")) my += 1;
        if (this.keys.has("ControlLeft") || this.keys.has("KeyC")) my -= 1;
      }
      const len = Math.hypot(mx, my, mz);
      if (len > 0.0001) {
        const speed = 19 * (this.keys.has("ShiftLeft") ? 3.2 : 1);
        this.spectPos.x += (mx / len) * speed * dt;
        this.spectPos.y += (my / len) * speed * dt;
        this.spectPos.z += (mz / len) * speed * dt;
      }
      const lim = this.mapDef.size + 24;
      this.spectPos.x = clamp(this.spectPos.x, -lim, lim);
      this.spectPos.z = clamp(this.spectPos.z, -lim, lim);
      this.spectPos.y = clamp(this.spectPos.y, 0.7, 90);
      this.crouching = false;
      this.onGround = false;
      this.pvx = 0;
      this.pvz = 0;
    }

    const targetEye = this.crouching ? 1.18 : 1.62;
    const speed2 = Math.hypot(this.pvx, this.pvz);
    const bob = this.onGround ? Math.sin((this.bobT / 2.1) * Math.PI) * 0.032 * (speed2 / 5) : 0;
    this.py += (targetEye - this.py) * Math.min(1, dt * 12);
    if (!this.alive && this.spectPos) {
      this.camera.position.copy(this.spectPos);
      this.camera.rotation.set(this.pitch, this.yaw, 0);
    } else {
      this.camera.position.set(this.px, this.feetY + this.py + bob, this.pz);
      this.camera.rotation.set(this.pitch, this.yaw, this.roll + bob * 0.4);
    }

    const targetFov = this.scoped && this.weapon.def.zoom ? this.weapon.def.zoom : this.settings.fov + (speed2 > 1 ? 1.6 : 0);
    this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 14);
    this.camera.updateProjectionMatrix();
  }

  private updateWeapon(dt: number) {
    this.fireTimer = Math.max(0, this.fireTimer - dt);
    this.deployTimer = Math.max(0, this.deployTimer - dt);

    if (this.reloadTimer > 0) {
      const def = this.weapon.def;
      const prev = 1 - this.reloadTimer / def.reload;
      this.reloadTimer -= dt;
      const now = 1 - Math.max(0, this.reloadTimer) / def.reload;
      const stages: [number, 0 | 1 | 2][] = [
        [0.08, 0],
        [0.5, 1],
        [0.88, 2],
      ];
      for (const [stage, idx] of stages) {
        if (prev < stage && now >= stage) this.audio.reload(idx);
      }
      if (this.reloadTimer <= 0) {
        this.reloadTimer = 0;
        this.finishReload();
      }
    } else if (this.shotsInBurst > 0) {
      this.shotsInBurst = Math.max(0, this.shotsInBurst - dt * 4.5);
    }

    if (this.triggerHeld && this.weapon.def.auto) this.tryShoot();
    else if (this.shotPressed) this.tryShoot();
    this.shotPressed = false;
    if (this.heavyPressed) {
      if (this.weapon.def.slot === 3) this.knifeAttack(true);
      this.heavyPressed = false;
    }
    this.knifeTimer = Math.max(0, this.knifeTimer - dt);
    this.inspectTimer = Math.max(0, this.inspectTimer - dt);
    this.grenadeCooldown = Math.max(0, this.grenadeCooldown - dt);
    this.pumpTimer = Math.max(0, this.pumpTimer - dt);
    // pump-action shotguns lock the trigger until the forearm cycles
    if (this.pumpTimer > 0) this.fireTimer = Math.max(this.fireTimer, 0.12);

    // ---- view model animation ----
    this.vmRecoil *= Math.exp(-11 * dt);
    this.vmKick *= Math.exp(-9 * dt);
    const speed = Math.hypot(this.pvx, this.pvz);
    const bobX = Math.sin((this.bobT / 2.1) * Math.PI) * 0.012 * (speed / 5);
    const bobY = Math.abs(Math.cos((this.bobT / 2.1) * Math.PI)) * 0.014 * (speed / 5);
    const def = this.weapon.def;
    const reloadT = this.reloadTimer > 0 ? Math.sin((1 - this.reloadTimer / Math.max(0.01, def.reload)) * Math.PI) : 0;
    const deployT = this.deployTimer / Math.max(0.01, def.deploy);

    let knifeRotX = 0;
    let knifeRotZ = 0;
    let knifeRotY = 0;
    let knifeZ = 0;
    let knifeX = 0;
    let knifeY = 0;
    if (this.knifeTimer > 0) {
      const dur = this.knifeHeavy ? 0.85 : 0.42;
      const p = clamp(1 - this.knifeTimer / dur, 0, 1);
      const smooth = (t: number) => {
        const x = clamp(t, 0, 1);
        return x * x * (3 - 2 * x); // smoothstep
      };
      if (this.knifeHeavy) {
        // ===== RMB: straight thrust forward, then glide back to the hand =====
        const pull = smooth(p / 0.22); // small anticipation
        const push = p < 0.22 ? 0 : smooth((p - 0.22) / 0.34); // fast extension
        const ret = p < 0.56 ? 0 : smooth((p - 0.56) / 0.44); // slow, smooth return
        const ext = pull * 0.1 + push * 0.62 - ret * 0.72;
        knifeZ = -ext * 1.05; // straight along the view axis
        knifeX = ext * 0.045;
        knifeY = -ext * 0.03;
        knifeRotX = ext * 0.16; // slight downward pitch on impact
        knifeRotY = -ext * 0.12;
        knifeRotZ = ext * 0.06;
      } else {
        // ===== LMB: horizontal lunge across the screen; the blade rolls 90°
        //            to the right and then smoothly returns to the hand =====
        const out = smooth(p / 0.34); // lunge out (fast)
        const ret = p < 0.5 ? 0 : smooth((p - 0.5) / 0.5); // smooth return
        const amt = out * (1 - ret);
        knifeX = 0.34 - 0.66 * amt; // sweeps from the right across to the left
        knifeY = 0.02 * amt;
        knifeZ = -0.16 * amt;
        knifeRotZ = -1.5 * amt; // ~90°: the knife lies over onto its side
        knifeRotY = 0.3 * amt;
        knifeRotX = -0.12 * amt;
      }
    }
    // ---- inspect (F): forward vertical flip (two spins, slightly slower) ----
    let insY = 0;
    let insX = 0;
    let insZ = 0;
    let insPitch = 0;
    if (this.inspectTimer > 0) {
      const dur = INSPECT_TIME[this.weapon.def.slot] ?? 1.35;
      const p = 1 - this.inspectTimer / dur;
      const fast = Math.min(1, p * 1.3);
      const eased = 1 - Math.pow(1 - fast, 3); // accelerates, then eases out
      insPitch = -eased * Math.PI * 4; // two forward vertical flips
      const lift = Math.sin(Math.PI * Math.min(1, p * 1.12));
      insX = lift * 0.03;
      insY = lift * 0.06;
      insZ = lift * -0.07;
    }

    this.vmGroup.position.set(
      0.19 + bobX + insX + knifeX,
      -0.2 + bobY - reloadT * 0.16 - deployT * 0.18 + this.vmRecoil * 0.02 + insY + knifeY,
      -0.34 + this.vmKick * 0.5 + reloadT * 0.1 + knifeZ + insZ,
    );
    this.vmGroup.rotation.set(
      this.vmKick * 3 + reloadT * 0.9 + deployT * 0.5 + knifeRotX + insPitch,
      -0.04 + knifeRotY,
      this.vmRecoil * 0.3 + knifeRotZ,
    );
    this.vmGroup.visible = !this.scoped && this.alive;
    this.vmFlash.visible = this.muzzleTimer > 0;
    this.vmFlash.scale.setScalar(0.7 + Math.random() * 0.6);
    this.muzzleTimer = Math.max(0, this.muzzleTimer - dt);
    this.muzzleLight.intensity *= Math.exp(-14 * dt);
    if (this.hitMarker > 0) this.hitMarker = Math.max(0, this.hitMarker - dt);
    if (this.hitGlow > 0) this.hitGlow = Math.max(0, this.hitGlow - dt * this.hitGlowDecay);
    if (this.hitFlash > 0) this.hitFlash = Math.max(0, this.hitFlash - dt);
    if (this.hurtFlash > 0) this.hurtFlash = Math.max(0, this.hurtFlash - dt * 1.5);
  }

  private updateEffects(dt: number) {
    for (const t of this.tracerPool) {
      if (t.life <= 0) continue;
      t.life -= dt;
      (t.line.material as THREE.LineBasicMaterial).opacity = Math.max(0, t.life / 0.07) * 0.9;
      if (t.life <= 0) t.line.visible = false;
    }
    for (const s of this.impactPool) {
      if (s.life <= 0) continue;
      s.life -= dt;
      s.sprite.position.y += s.vy * dt * 0.4;
      s.vy -= 4 * dt;
      (s.sprite.material as THREE.SpriteMaterial).opacity = clamp(s.life * 3, 0, 1);
      if (s.life <= 0) s.sprite.visible = false;
    }
    for (const d of this.decalPool) {
      if (d.life <= 0) continue;
      d.life -= dt;
      if (d.life < 3) (d.mesh.material as THREE.MeshBasicMaterial).opacity = (d.life / 3) * 0.75;
      if (d.life <= 0) d.mesh.visible = false;
    }
    this.vmMuzzle.visible = this.muzzleTimer > 0;
  }

  private updateRound(dt: number) {
    this.roundTimer -= dt;
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) this.banner = null;
    }
    if (this.commTimer > 0) this.commTimer -= dt;

    if (this.roundState === "freeze") {
      if (this.roundTimer <= 0) {
        this.roundState = "live";
        this.roundTimer = ROUND_TIME;
        this.banner = this.L("banner.live");
        this.bannerSub = null;
        this.bannerTimer = 2.5;
        this.onEvent({ type: "banner", text: this.banner });
      }
      return;
    }
    if (this.roundState === "live") {
      // multiplayer clients never decide rounds — the host streams them
      if (this.netRole === "client") return;
      let tAlive: number;
      let ctAlive: number;
      if (this.netRole === "host") {
        // ---- PvP: only humans exist, so count warm bodies per team ----
        const humans = this.net ? [...this.net.players.values()] : [];
        // while the server waits for its first opponent the round must not end
        // instantly on "all enemies eliminated" — the clock decides instead
        if (humans.length === 0) return;
        const countTeam = (team: Team) =>
          (this.team === team && this.alive ? 1 : 0) + humans.filter((p) => p.team === team && p.alive).length;
        tAlive = countTeam("t");
        ctAlive = countTeam("ct");
      } else {
        tAlive = this.bots.filter((b) => b.team === "t" && b.alive).length + (this.team === "t" && this.alive ? 1 : 0);
        ctAlive = this.bots.filter((b) => b.team === "ct" && b.alive).length + (this.team === "ct" && this.alive ? 1 : 0);
      }
      if (tAlive === 0) this.endRound("ct");
      else if (ctAlive === 0) this.endRound("t");
      else if (this.roundTimer <= 0) {
        // CT role: the bomb goes off if you cannot clear the site in time.
        // T role: the attack fails if you cannot clear the defenders in time.
        this.endRound(this.team === "ct" ? "t" : "ct", "sure");
      } else if (this.roundTimer < 11 && Math.floor(this.roundTimer + dt) > Math.floor(this.roundTimer)) {
        this.audio.bombBeep();
      }
      return;
    }
    if (this.roundState === "over") {
      if (this.roundTimer <= 0) this.startRound(this.round + 1);
    }
  }

  private updateBots(dt: number) {
    if (!botsAllowedIn(this.netRole)) return; // PvP: nothing to drive
    for (const b of this.bots) b.update(dt, this);
  }

  private buildHud(): HudSnapshot {
    const now = performance.now();
    // multiplayer: only humans exist, so the bot list is always empty
    const bots = (botsAllowedIn(this.netRole) ? this.bots : []).map((b) => {
      const dx = b.x - this.px;
      const dz = b.z - this.pz;
      const dist = Math.hypot(dx, dz);
      let spotted = false;
      if (b.alive) {
        const isMate = b.team === this.team;
        const firedRecently = now - (this.botFireTimes.get(b.id) ?? -99999) < 2500;
        const close = dist < 11;
        // map-wide line of sight: a scoped enemy on the open flank is revealed
        // on the radar as well (no more 60 m cap)
        const los = dist < 150 && b.rayFromEye(this, this.px, this.feetY + 1.1, this.pz);
        const fwdDot = (dx * -Math.sin(this.yaw) + dz * -Math.cos(this.yaw)) / Math.max(0.001, dist);
        spotted = isMate || close || firedRecently || (los && fwdDot > 0.35);
      }
      return {
        id: b.id,
        name: b.name,
        team: b.team,
        alive: b.alive,
        hp: Math.round(b.hp),
        x: b.x,
        z: b.z,
        yaw: b.yaw,
        spotted,
        lastKnownX: b.lastSeen.x,
        lastKnownZ: b.lastSeen.y,
      };
    });
    // ---- remote human players ride along in the same array the radar reads ----
    let remoteIdx = 0;
    for (const rp of this.remotes.values()) {
      bots.push({
        id: 9000 + remoteIdx++,
        name: rp.name,
        team: rp.team,
        alive: rp.alive,
        hp: Math.max(0, Math.round(rp.hp)),
        x: rp.x,
        z: rp.z,
        yaw: rp.yaw,
        spotted: true, // humans are always shown, exactly like teammates
        lastKnownX: rp.x,
        lastKnownZ: rp.z,
      });
    }
    const w = this.weapon;
    return {
      hp: Math.max(0, Math.round(this.hp)),
      armor: Math.round(this.armor),
      helmet: this.helmet,
      money: this.money,
      roundNumber: this.round,
      scoreCT: this.scoreCT,
      scoreT: this.scoreT,
      roundTime: Math.max(0, this.roundTimer),
      frozen: this.roundState === "freeze",
      intermission: this.roundState === "over",
      hpFlash: this.hurtFlash,
      hitFlash: this.hitFlash,
      hitMarker: this.hitMarker,
      hitMarkerHead: this.hitMarkerHead,
      damageDealtFacing: this.lastDamageAngle,
      weaponName: this.weaponLabel(w.def),
      ammoMag: w.mag,
      ammoReserve: w.reserve,
      slot: this.activeSlot,
      reloading: this.reloadTimer > 0,
      scoped: this.scoped,
      deaths: this.deaths,
      kills: this.kills,
      headshots: this.headshots,
      shotsFired: this.shotsFired,
      shotsHit: this.shotsHit,
      alive: this.alive,
      bots,
      killfeed: [...this.killfeed],
      spread: this.currentSpread(),
      banner: this.banner,
      matchOver: this.roundState === "matchover",
      matchResult: this.matchResult,
      weapons: [...this.inventory.values()]
        .sort((a, b) => a.def.slot - b.def.slot)
        .map((x) => ({
          id: x.def.id,
          name: this.weaponLabel(x.def),
          slot: x.def.slot,
          mag: x.mag,
          reserve: x.reserve,
          active: x.def.slot === this.activeSlot,
        })),
      tAlive: this.bots.filter((b) => b.team === "t" && b.alive).length + (this.team === "t" && this.alive ? 1 : 0),
      ctAlive: this.bots.filter((b) => b.team === "ct" && b.alive).length + (this.team === "ct" && this.alive ? 1 : 0),
      bannerSub: this.bannerSub,
      mapName: this.mapDef.name,
      playerTeam: this.team,
      ownedBuyIds: this.ownedBuyIds(),
      scores: [...this.scores.values()].map((s) => ({
        ...s,
        name: s.isPlayer ? this.playerName : s.name,
        isPlayer: s.isPlayer,
      })),
      showScores: this.showScores,
      flashBlind: this.flashAmount,
      hitGlow: this.hitGlow,
      freeLook: this.lookFallback,
      netRole: this.netRole,
      netPlayers: this.net ? this.net.playerCount() : 0,
      playerX: this.px,
      playerZ: this.pz,
      playerYaw: this.yaw,
    };
  }

  getRadarRects(): RadarRect[] {
    return this.colliders
      .filter((c) => c.maxY - c.minY >= 1.4 && c.maxX - c.minX + (c.maxZ - c.minZ) > 3)
      .map((c) => ({ x1: c.minX, x2: c.maxX, z1: c.minZ, z2: c.maxZ, h: c.maxY - c.minY }));
  }

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    let dt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    if (dt > 0.1) dt = 0.1;

    if (!this.paused) {
      try {
        this.updatePlayer(dt);
        this.updateWeapon(dt);
        if (this.netRole !== "client") this.updateBots(dt); // clients replay host snapshots
        this.updateRound(dt);
        this.updateEffects(dt);
        this.updateGrenades(dt);
        this.updateDustMotes(dt);
        this.updateCasings(dt);
        this.updateNet(dt);
        this.flashBlind = Math.max(0, this.flashBlind - dt);
      } catch (err) {
        // keep the match alive even if a single frame hits an unexpected error
        if (!this.frameErrorLogged) {
          console.error("Inhibitor: recovered from a frame error", err);
          this.frameErrorLogged = true;
        }
      }
    } else {
      if (!this.alive && this.spectPos) this.camera.position.copy(this.spectPos);
      else this.camera.position.set(this.px, this.feetY + this.py, this.pz);
      this.camera.rotation.set(this.pitch, this.yaw, this.roll);
    }

    this.renderer.autoClear = false;
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    if (this.vmGroup.visible) {
      this.renderer.clearDepth();
      this.renderer.render(this.vmScene, this.vmCamera);
    }

    this.hudTimer += dt;
    if (this.hudTimer > 0.033) {
      this.hudTimer = 0;
      this.onHud(this.buildHud());
    }
  };

  applySettings(s: Settings) {
    this.settings = { ...s };
    this.audio.setVolume(s.volume);
    if (!this.renderer) return;
    this.renderer.toneMappingExposure = s.brightness;
    this.renderer.shadowMap.enabled = s.shadows;
    const size = s.graphics === "ultra" ? 4096 : s.shadowQuality === "high" ? 2048 : 1024;
    // glow is a material tweak — it can never break rendering
    const glowLevel = s.graphics === "ultra" ? 2.2 : s.bloom ? 1.8 : s.graphics === "high" ? 1.15 : 1;
    this.applyGlow(glowLevel);
    try {
      this.audio.setReverb(s.graphics === "ultra" ? 0.24 : 0.16);
    } catch {
      /* audio not ready yet — safe to ignore */
    }
    const anisotropy = s.graphics === "ultra" ? 8 : s.graphics === "high" ? 4 : 2;
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mat = mesh.material as THREE.MeshStandardMaterial | THREE.MeshStandardMaterial[];
      const list = Array.isArray(mat) ? mat : [mat];
      for (const m of list) {
        if (m && m.map) m.map.anisotropy = anisotropy;
      }
    });
    if (this.sun) {
      this.sun.castShadow = s.shadows;
      if (this.sun.shadow.mapSize.x !== size || this.sun.shadow.mapSize.y !== size) {
        this.sun.shadow.mapSize.set(size, size);
        this.sun.shadow.map?.dispose();
        // three.js rebuilds the shadow map when map is cleared
        (this.sun.shadow as unknown as { map: THREE.WebGLRenderTarget | null }).map = null;
      }
    }
    this.renderer.setPixelRatio(clamp(window.devicePixelRatio * s.renderScale, 0.6, 2));
    if (this.canvas.clientWidth > 0 && this.canvas.clientHeight > 0) this.resize();
  }
}

/** shortest signed angle difference (used for smoothing remote players) */
function angleDelta(a: number, b: number) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
