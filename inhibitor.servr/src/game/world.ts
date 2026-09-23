import * as THREE from "three";
import type { Collider } from "./physics";

export interface Spawn {
  x: number;
  z: number;
  yaw: number;
}

export interface NavGraph {
  nodes: { x: number; z: number }[];
  adj: number[][];
}

export interface WorldData {
  colliders: Collider[];
  nav: NavGraph;
  playerSpawn: Spawn;
  ctSpawns: Spawn[];
  tSpawns: Spawn[];
  group: THREE.Group;
}

type Kind = "wall" | "crate" | "low" | "concrete" | "bg";
interface BoxSpec {
  x1: number;
  x2: number;
  z1: number;
  z2: number;
  h: number;
  y?: number;
  kind: Kind;
  /** when set the block glows (neon strips, lava, lamps) */
  emissive?: number;
}

export interface Theme {
  sky: [string, string, string, string];
  clear: number;
  fogColor: number;
  fogNear: number;
  fogFar: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  sunColor: number;
  sunIntensity: number;
  sunHigh: number;
  wallBase: string;
  wallAccent: string;
  concreteBase: string;
  concreteAccent: string;
  groundBase: string;
  groundAccent: string;
  crateBase: string;
  crateAccent: string;
  bgBase: string;
  bgAccent: string;
  lowTint: number;
}

export interface MapDef {
  id: string;
  /** Turkish display name (default for the tr locale) */
  name: string;
  blurb: string;
  /** English display name / blurb */
  nameEn: string;
  blurbEn: string;
  /** authored coordinates are scaled down by this factor */
  scale?: number;
  /** playable half extent after scaling (metres) */
  size: number;
  theme: Theme;
  swatch: string[];
  blocks: BoxSpec[];
  ctSpawns: Spawn[];
  tSpawns: Spawn[];
}

// =====================================================================
// helpers
// =====================================================================
const K = (x1: number, x2: number, z1: number, z2: number, h: number, kind: Kind, y?: number, emissive?: number): BoxSpec => ({
  x1,
  x2,
  z1,
  z2,
  h,
  kind,
  y,
  emissive,
});

const mz = (list: BoxSpec[]): BoxSpec[] => [...list, ...list.map((s) => ({ ...s, z1: -s.z2, z2: -s.z1 }))];
const mx = (list: BoxSpec[]): BoxSpec[] => [...list, ...list.map((s) => ({ ...s, x1: -s.x2, x2: -s.x1 }))];
const quad = (list: BoxSpec[]): BoxSpec[] => mx(mz(list));

const perimeter = (lim: number, h = 8): BoxSpec[] => [
  K(-lim - 1, -lim, -lim - 1, lim + 1, h, "wall"),
  K(lim, lim + 1, -lim - 1, lim + 1, h, "wall"),
  K(-lim - 1, lim + 1, -lim - 1, -lim, h, "wall"),
  K(-lim - 1, lim + 1, lim, lim + 1, h, "wall"),
];

/** deterministic decorated skyline */
function ringBuildings(size: number, heightMul: number): BoxSpec[] {
  let seed = Math.round(size * 7919) + 13;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const out: BoxSpec[] = [];
  for (let i = 0; i < 26; i++) {
    const ang = (i / 26) * Math.PI * 2 + rnd() * 0.15;
    const dist = size + 26 + rnd() * 70;
    const cx = Math.cos(ang) * dist;
    const cz = Math.sin(ang) * dist;
    const w = 26 + rnd() * 52;
    const d = 26 + rnd() * 52;
    const h = (14 + rnd() * 34) * heightMul;
    out.push(K(cx - w / 2, cx + w / 2, cz - d / 2, cz + d / 2, h, "bg"));
  }
  return out;
}

// =====================================================================
// textures
// =====================================================================
function makeNoiseTexture(draw: (c: CanvasRenderingContext2D, s: number) => void, size = 256) {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  draw(ctx, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

function speckle(ctx: CanvasRenderingContext2D, size: number, amount: number, alpha: number, light: number) {
  const tint = (v: number) => Math.max(0, Math.min(255, light + v));
  for (let i = 0; i < amount; i++) {
    const v = Math.random() * 60 - 30;
    ctx.fillStyle = `rgba(${tint(v)},${tint(v)},${tint(v * 0.9)},${alpha})`;
    ctx.beginPath();
    ctx.arc(Math.random() * size, Math.random() * size, Math.random() * 3 + 0.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

function brickTexture(t: Theme) {
  return makeNoiseTexture((ctx, s) => {
    ctx.fillStyle = t.wallBase;
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 32) {
      ctx.globalAlpha = 0.16 + Math.random() * 0.12;
      ctx.fillStyle = t.wallAccent;
      ctx.fillRect(0, y, s, 2);
    }
    ctx.globalAlpha = 0.1;
    for (let i = 0; i < 24; i++) {
      ctx.fillStyle = t.wallAccent;
      ctx.beginPath();
      ctx.ellipse(Math.random() * s, Math.random() * s, Math.random() * 26 + 8, Math.random() * 14 + 5, Math.random() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    speckle(ctx, s, 2200, 0.11, 175);
  });
}

function panelTexture(base: string, accent: string, seams: number) {
  return makeNoiseTexture((ctx, s) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, s, s);
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = accent;
    for (let y = 0; y < s; y += seams) {
      ctx.fillRect(0, y, s, 3);
      ctx.globalAlpha = 0.12;
      for (let x = 0; x < s; x += seams) ctx.fillRect(x, y, 3, seams);
      ctx.globalAlpha = 0.22;
    }
    ctx.globalAlpha = 1;
    speckle(ctx, s, 1600, 0.1, 150);
  });
}

function groundTexture(t: Theme) {
  return makeNoiseTexture((ctx, s) => {
    ctx.fillStyle = t.groundBase;
    ctx.fillRect(0, 0, s, s);
    speckle(ctx, s, 4000, 0.13, 165);
    for (let i = 0; i < 110; i++) {
      ctx.globalAlpha = 0.25 + Math.random() * 0.2;
      ctx.fillStyle = t.groundAccent;
      ctx.beginPath();
      ctx.arc(Math.random() * s, Math.random() * s, Math.random() * 6 + 1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  });
}

function crateTexture(t: Theme) {
  return makeNoiseTexture((ctx, s) => {
    ctx.fillStyle = t.crateBase;
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 42) {
      ctx.globalAlpha = 0.4;
      ctx.fillStyle = "#20160c";
      ctx.fillRect(0, y, s, 4);
      ctx.globalAlpha = 0.18;
      ctx.fillStyle = t.crateAccent;
      ctx.fillRect(0, y + 4, s, 36);
    }
    ctx.globalAlpha = 0.45;
    ctx.strokeStyle = "#241a0e";
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, s - 16, s - 16);
    ctx.globalAlpha = 1;
    speckle(ctx, s, 900, 0.08, 140);
  });
}

function bgTexture(t: Theme) {
  return makeNoiseTexture((ctx, s) => {
    const g = ctx.createLinearGradient(0, 0, 0, s);
    g.addColorStop(0, t.bgBase);
    g.addColorStop(1, t.bgAccent);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
    speckle(ctx, s, 700, 0.07, 150);
  });
}

// =====================================================================
// navigation grid + A*
// =====================================================================
const NAV_STEP = 4;

function freeAt(x: number, z: number, r: number, colliders: Collider[], lim: number) {
  if (x < -lim - 0.5 || x > lim + 0.5 || z < -lim - 0.5 || z > lim + 0.5) return false;
  for (const c of colliders) {
    if (c.maxY < 0.5) continue;
    if (x > c.minX - r && x < c.maxX + r && z > c.minZ - r && z < c.maxZ + r) return false;
  }
  return true;
}

function buildNav(colliders: Collider[], lim: number): NavGraph {
  const nodes: { x: number; z: number }[] = [];
  const index = new Map<string, number>();
  const count = Math.floor((lim * 2) / NAV_STEP);
  const start = -Math.floor(lim / NAV_STEP) * NAV_STEP;
  for (let iz = 0; iz <= count; iz++) {
    for (let ix = 0; ix <= count; ix++) {
      const x = start + ix * NAV_STEP;
      const z = start + iz * NAV_STEP;
      if (!freeAt(x, z, 0.85, colliders, lim)) continue;
      index.set(`${ix},${iz}`, nodes.length);
      nodes.push({ x, z });
    }
  }
  const adj: number[][] = nodes.map(() => []);
  const offsets: [number, number][] = [
    [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1],
  ];
  for (let iz = 0; iz <= count; iz++) {
    for (let ix = 0; ix <= count; ix++) {
      const a = index.get(`${ix},${iz}`);
      if (a === undefined) continue;
      for (const [ox, oz] of offsets) {
        const nb = index.get(`${ix + ox},${iz + oz}`);
        if (nb === undefined) continue;
        const p = nodes[a];
        const q = nodes[nb];
        const ok =
          freeAt((p.x + q.x) / 2, (p.z + q.z) / 2, 0.8, colliders, lim) &&
          (ox === 0 || oz === 0 ||
            (freeAt((p.x * 3 + q.x) / 4, (p.z + q.z * 3) / 4, 0.7, colliders, lim) &&
              freeAt((p.x + q.x * 3) / 4, (p.z * 3 + q.z) / 4, 0.7, colliders, lim)));
        if (!ok) continue;
        adj[a].push(nb);
      }
    }
  }
  const reachable = new Set<number>(nodes.length ? [0] : []);
  const queue = nodes.length ? [0] : [];
  while (queue.length) {
    const c = queue.shift()!;
    for (const nb of adj[c]) {
      if (!reachable.has(nb)) {
        reachable.add(nb);
        queue.push(nb);
      }
    }
  }
  for (let i = 0; i < nodes.length; i++) {
    if (reachable.has(i)) continue;
    let best = -1;
    let bestD = Infinity;
    for (const j of reachable) {
      const d = Math.hypot(nodes[i].x - nodes[j].x, nodes[i].z - nodes[j].z);
      if (d < bestD) {
        bestD = d;
        best = j;
      }
    }
    if (best >= 0) {
      adj[i].push(best);
      adj[best].push(i);
      reachable.add(i);
    }
  }
  return { nodes, adj };
}

export function nearestNode(nav: NavGraph, x: number, z: number): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < nav.nodes.length; i++) {
    const n = nav.nodes[i];
    const d = (n.x - x) * (n.x - x) + (n.z - z) * (n.z - z);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

class MinHeap {
  private keys: number[] = [];
  private vals: number[] = [];
  get size() {
    return this.keys.length;
  }
  push(key: number, val: number) {
    this.keys.push(key);
    this.vals.push(val);
    let i = this.keys.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p] <= this.keys[i]) break;
      this.swap(i, p);
      i = p;
    }
  }
  pop(): number {
    const top = this.vals[0];
    const lastKey = this.keys.pop()!;
    const lastVal = this.vals.pop()!;
    if (this.keys.length) {
      this.keys[0] = lastKey;
      this.vals[0] = lastVal;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < this.keys.length && this.keys[l] < this.keys[m]) m = l;
        if (r < this.keys.length && this.keys[r] < this.keys[m]) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return top;
  }
  private swap(a: number, b: number) {
    [this.keys[a], this.keys[b]] = [this.keys[b], this.keys[a]];
    [this.vals[a], this.vals[b]] = [this.vals[b], this.vals[a]];
  }
}

export function findPath(nav: NavGraph, fromX: number, fromZ: number, toX: number, toZ: number): { x: number; z: number }[] {
  if (!nav.nodes.length) return [{ x: toX, z: toZ }];
  const start = nearestNode(nav, fromX, fromZ);
  const goal = nearestNode(nav, toX, toZ);
  const direct = [{ x: toX, z: toZ }];
  if (start === goal) return direct;
  const open = new MinHeap();
  const cameFrom = new Int32Array(nav.nodes.length).fill(-1);
  const gScore = new Float32Array(nav.nodes.length).fill(Infinity);
  const closed = new Uint8Array(nav.nodes.length);
  const h = (i: number) => Math.hypot(nav.nodes[i].x - toX, nav.nodes[i].z - toZ);
  gScore[start] = 0;
  open.push(h(start), start);
  let guard = 0;
  while (open.size && guard++ < 20000) {
    const current = open.pop();
    if (current === goal) {
      const path: { x: number; z: number }[] = [];
      let c = goal;
      while (c !== -1 && c !== start) {
        path.push({ ...nav.nodes[c] });
        c = cameFrom[c];
      }
      path.reverse();
      path.push({ x: toX, z: toZ });
      return path;
    }
    if (closed[current]) continue;
    closed[current] = 1;
    for (const nb of nav.adj[current]) {
      if (closed[nb]) continue;
      const tent = gScore[current] + Math.hypot(nav.nodes[nb].x - nav.nodes[current].x, nav.nodes[nb].z - nav.nodes[current].z);
      if (tent < gScore[nb]) {
        gScore[nb] = tent;
        cameFrom[nb] = current;
        open.push(tent + h(nb), nb);
      }
    }
  }
  return direct;
}

// =====================================================================
// MAP 1 — DUST OUTPOST (three lanes + outer ring + long mid hall)
// =====================================================================
const DUST = 96;
const DUST_LANES_CT = [-10, -18, -26, -34, -42];
const DUST_LANES_T = [6, 14, 22, 30, 38];


/**
 * MAP 1 — DUST OUTPOST (remake from scratch): a walled KASBAH in the middle of a
 * desert market town. Four routes cross the map: the mid lane, the souk lane, the
 * outer road and the ring around the fortress. The kasbah ring covers the whole
 * x band used by the spawns at z = 0, so no spawn can ever see the other spawn,
 * while the flanks stay wide open for long-range duels.
 */
const dustBlocks: BoxSpec[] = [
  ...perimeter(DUST),
  ...mz([
    // spawn hall walls with three gates
    K(-DUST, -30, 72.5, 74, 7, "wall"),
    K(-20, -3, 72.5, 74, 7, "wall"),
    K(3, 20, 72.5, 74, 7, "wall"),
    K(30, DUST, 72.5, 74, 7, "wall"),
    // mid lane walls
    K(-9, -8, 26, 62, 6, "wall"),
    K(8, 9, 26, 62, 6, "wall"),
    // souk lane divider with a break at z 34..44
    K(34, 35, 14, 34, 6, "wall"),
    K(34, 35, 44, 62, 6, "wall"),
    // outer road wall with a break at z 30..40
    K(60, 61, 8, 30, 6, "wall"),
    K(60, 61, 40, 62, 6, "wall"),
    // souk stalls
    K(12, 16, 30, 33, 1.8, "crate"),
    K(20, 24, 44, 47, 1.8, "crate"),
    K(11, 14, 52, 54, 1.0, "low"),
    K(26, 30, 22, 25, 1.8, "crate"),
    // mid lane cover
    K(-4, -2, 34, 37, 1.8, "crate"),
    K(2, 5, 50, 53, 1.8, "crate"),
    K(-6, -3, 54, 55.4, 1.0, "low"),
    // outer road cover
    K(44, 48, 16, 20, 1.8, "crate"),
    K(50, 54, 40, 43, 1.0, "low"),
    K(66, 70, 22, 26, 1.8, "crate"),
    K(72, 76, 46, 50, 1.8, "crate"),
    K(84, 88, 30, 34, 1.8, "crate"),
    K(86, DUST, 52, 53.4, 1.0, "low"),
    // spawn hall cover
    K(-40, -36, 78, 80, 1.8, "crate"),
    K(38, 42, 78, 80, 1.8, "crate"),
    K(-8, -2, 78, 79.4, 1.0, "low"),
    K(2, 8, 78, 79.4, 1.0, "low"),
  ]),
  // ---- KASBAH outer ring: covers x -30..26 at z = 0 (no spawn sightlines) ----
  K(-30, -24, 24, 26, 8, "concrete"),
  K(-16, 4, 24, 26, 8, "concrete"),
  K(12, 26, 24, 26, 8, "concrete"),
  K(-30, -20, -26, -24, 8, "concrete"),
  K(-12, 6, -26, -24, 8, "concrete"),
  K(14, 26, -26, -24, 8, "concrete"),
  K(24, 26, 14, 26, 8, "concrete"),
  K(24, 26, -26, 6, 8, "concrete"),
  K(-30, -28, -26, -14, 8, "concrete"),
  K(-30, -28, -6, 26, 8, "concrete"),
  // corner towers
  K(-30, -22, 18, 26, 9, "concrete"),
  K(18, 26, 18, 26, 9, "concrete"),
  K(-30, -22, -26, -18, 9, "concrete"),
  K(18, 26, -26, -18, 9, "concrete"),
  // ---- keep: the spine wall + two towers ----
  K(-22, 18, -1.6, 1.6, 8, "concrete"),
  K(-22, -14, -8, 8, 9, "concrete"),
  K(10, 18, -8, 8, 9, "concrete"),
  // walkable annex roof with a proper 1 m stair chain
  K(10, 18, -12.5, -8, 2.8, "concrete"),
  K(16, 18, -14.4, -12.7, 1.8, "crate"),
  K(19.5, 22, -14.4, -12.7, 1.0, "low"),
  // courtyard cover
  K(-6, 0, 3, 9, 1.0, "low"),
  K(-16, -12, 6, 9, 1.8, "crate"),
  K(2, 6, 12, 15, 1.8, "crate"),
  K(-14, -10, -12, -9, 1.8, "crate"),
  K(-4, 0, -18, -15, 1.0, "low"),
  K(4, 8, -18, -15, 1.8, "crate"),
  K(-26, -24, 4, 10, 1.0, "low"),
  K(6, 10, 6, 9, 1.0, "low"),
];

// =====================================================================
// MAP 2 — NIVALIS (open snowfield, staggered container maze, no lanes)
// =====================================================================
const ICE = 72;
/**
 * Nivalis centrepiece: a glacier shelf with a crashed cargo aircraft wedged into
 * it. The ice mass (x -22..-2) plus the fuselage spine (x -2..18) cover the whole
 * crossing band at z = 0, while the snowfields either side stay wide open for
 * long-range duels.
 */
const ICE_CENTER: BoxSpec[] = [
  // glacier shelf (walk up the stepped ice ridges on its flanks)
  K(-22, -2, -20, 20, 6, "concrete"),
  K(-24, -6, -4, 4, 1.6, "concrete"), // ice ramp step (west, south side)
  K(-24, -6, 4, 12, 1.6, "concrete"), // ice ramp step (west, north side)
  K(-22, -13, -1.4, 1.4, 7, "concrete"), // crevasse wall (still part of the spine)
  // crashed cargo aircraft: fuselage + wing + broken tail
  K(-2, 18, -2.2, 2.2, 4, "concrete"), // fuselage spine (covers x -2..18 at z 0)
  K(2, 18, -16, -2, 4, "concrete"), // rear fuselage
  K(2, 18, 2, 9, 2.4, "concrete"), // wing slab (walkable)
  K(8, 15, 9, 15, 3, "concrete"), // tail section leaning into the snow
  K(-2, 4, -18, -12, 2.6, "concrete"), // nose buried in the ice
  // debris field
  K(20, 26, -8, -4, 1.8, "crate"),
  K(-26, -22, 26, 30, 1.8, "crate"),
  K(24, 30, 26, 29, 1.0, "low"),
  K(-30, -24, -26, -22, 1.8, "crate"),
];

const iceBlocks: BoxSpec[] = [
  ...perimeter(ICE, 9),
  
...ICE_CENTER,
  ...quad([
    // staggered container blocks — deliberately avoids straight lanes
    K(14, 32, 14, 19, 5, "crate"),
    K(22, 40, 26, 31, 5, "crate"),
    K(12, 26, 40, 45, 5, "crate"),
    K(34, 50, 36, 41, 5, "crate"),
    K(46, 60, 16, 21, 5, "crate"),
    K(44, 50, 50, 55, 5, "crate"),
    // container wall wedges
    K(50, 58, 30, 34, 5, "crate"),
    K(16, 20, 52, 60, 5, "crate"),
    // bunkers: three solid sides + a 3 m entrance gap on the east wall
    K(50, 64, 58, 59, 6, "concrete"),
    K(50, 51, 58, 68, 6, "concrete"),
    K(50, 64, 67, 68, 6, "concrete"),
    K(63, 64, 58, 61, 6, "concrete"),
    K(63, 64, 64, 68, 6, "concrete"),
    K(52, 56, 62, 64, 1.0, "low"),
    // ice ridges and small cover
    K(26, 30, 58, 59.4, 1.0, "low"),
    K(36, 40, 12, 14, 1.8, "crate"),
    K(44, 47, 22, 25, 1.8, "crate"),
    K(58, 64, 44, 45.4, 1.0, "low"),
    K(30, 34, 46, 48, 1.8, "crate"),
  ]),
];

// =====================================================================
// MAP 3 — FOUNDRY (radial furnace with climbable steps + catwalk halls)
// =====================================================================
const FOUNDRY = 70;
/**
 * Foundry centrepiece: a stepped, climbable blast furnace on a raised slab with
 * glowing slag channels. The furnace spine sits across the z = 0 band while the
 * machine halls to the east and west form the long lanes.
 */
const FOUNDRY_CENTER: BoxSpec[] = [
  K(-22, 18, -16, 16, 0.9, "concrete"), // main slab
  K(-15, 15, -16, 16, 0.9, "concrete", 1.8), // second furnace tier
  K(-9, 9, -12, 12, 0.9, "concrete", 2.7), // third tier
  K(-22, 18, -1.5, 1.5, 4.4, "concrete"), // spine wall through the furnace
  K(-26, -23, -22, 22, 0.14, "low", 0, 0xff5a1e), // glowing slag channel (west)
  K(19, 22, -22, 22, 0.14, "low", 0, 0xff5a1e), // glowing slag channel (east)
  K(-22, -14, -22, -16, 0.45, "concrete"),
  K(14, 22, 16, 22, 0.45, "concrete"), // approach ramp north-east
  K(-6, -3, 8, 12, 1.8, "crate"),
  K(3, 6, -12, -8, 1.8, "crate"),
  K(-22, -16, -12, -8, 1.0, "low"),
  K(16, 22, -12, -8, 1.0, "low"),
];

const foundryBlocks: BoxSpec[] = [
  ...perimeter(FOUNDRY, 8),
  
...FOUNDRY_CENTER,
  // ---- central stepped blast furnace (bisected by the portal walls) ----
  K(-13, 13, 8, 24, 0.9, "concrete"),
  K(-9, 9, 10, 22, 0.9, "concrete", 0.9),
  K(-5, 5, 12, 20, 0.9, "concrete", 1.8),
  K(-13, 13, -24, -8, 0.9, "concrete"),
  K(-9, 9, -22, -10, 0.9, "concrete", 0.9),
  K(-5, 5, -20, -12, 0.9, "concrete", 1.8),
  // slag channels (glowing)
  K(-15, -13, 8, 24, 0.4, "low", 0, 0xff5a1e),
  K(13, 15, 8, 24, 0.4, "low", 0, 0xff5a1e),
  K(-15, -13, -24, -8, 0.4, "low", 0, 0xff5a1e),
  K(13, 15, -24, -8, 0.4, "low", 0, 0xff5a1e),
  ...quad([
    // machine halls / catwalk avenues
    K(20, 46, 12, 16, 5, "concrete"),
    K(20, 46, 28, 32, 5, "concrete"),
    K(52, FOUNDRY, 16, 40, 6, "concrete"),
    K(24, 28, 38, 56, 1.8, "crate"),
    K(36, 40, 40, 44, 1.0, "low"),
    K(52, 56, 46, 52, 1.8, "crate"),
    K(30, 34, 60, 61.4, 1.0, "low"),
    K(46, 49, 44, 48, 1.8, "crate"),
    K(28, 40, 4, 6, 1.8, "crate"),
    // pipe racks
    K(48, 62, 58, 59.5, 1.0, "low"),
  ]),
  // spawn halls with a single tall gate
  ...mz([
    K(-FOUNDRY, 16, 62, 64, 6, "concrete"),
    K(24, FOUNDRY, 62, 64, 6, "concrete"),
    K(34, 38, 54, 57, 1.8, "crate"),
    K(-20, -14, 56, 58, 1.8, "crate"),
    K(-52, -46, 64, 65.4, 1.0, "low"),
    K(40, 46, 66, 68, 1.8, "crate"),
  ]),
];

// =====================================================================
// MAP 4 — VERDANT TEMPLE (east–west axis: engagement runs left to right)
// =====================================================================
const TEMPLE = 66;

/**
 * MAP 2 — VERDANT TEMPLE (remake from scratch): an east-west map built around a
 * stepped ZIGGURAT sanctum. You fight along the x axis through the garden
 * terraces, climb the tiers for height, and duck into the roofed gallery
 * alcoves. The spine tower keeps every spawn-to-spawn line blocked.
 */
const templeBlocks: BoxSpec[] = [
  ...perimeter(TEMPLE, 7),
  // ---- SUNKEN CLOISTER: a real building you can walk INTO ----
  // 4 outer walls built from segments so each side has a 6 m entrance gate
  K(-26, -3, 14.4, 18, 7, "concrete"), // north wall (gate x -3..3)
  K(3, 26, 14.4, 18, 7, "concrete"),
  K(-26, -3, -18, -14.4, 7, "concrete"), // south wall (gate x -3..3)
  K(3, 26, -18, -14.4, 7, "concrete"),
  K(-26, -22.4, 3, 18, 7, "concrete"), // west wall (gate z -3..3)
  K(-26, -22.4, -18, -3, 7, "concrete"),
  K(22.4, 26, 3, 18, 7, "concrete"), // east wall (gate z -3..3)
  K(22.4, 26, -18, -3, 7, "concrete"),
  // interior hall: two cross walls + a central shrine = pocket fights inside
  K(-16, -6, -1.4, 1.4, 7, "concrete"),
  K(6, 16, -1.4, 1.4, 7, "concrete"),
  K(-6, 6, -6, 6, 7, "concrete"),
  K(-7.5, 7.5, -7.5, 7.5, 0.8, "concrete", 7), // stepped ziggurat top (visible)
  K(-5, 5, -5, 5, 0.8, "concrete", 7.8),
  K(-2, 2, -2, 2, 1.6, "low", 8.6, 0xd9b968), // gilded finial
  // pillars and benches inside the hall
  K(-19, -16.5, -11, -8.5, 1.8, "crate"),
  K(16.5, 19, 8.5, 11, 1.8, "crate"),
  K(-19, -16.5, 8.5, 11, 1.0, "low"),
  K(16.5, 19, -11, -8.5, 1.0, "low"),
  K(-12, -9, -12, -10, 1.0, "low"),
  K(9, 12, 10, 12, 1.0, "low"),
  // cornice ring on top of the walls (pure decoration, no collision issues)
  K(-27, 27, 14, 18.4, 0.5, "concrete", 7),
  K(-27, 27, -18.4, -14, 0.5, "concrete", 7),
  K(-27, -22, -18.4, 18.4, 0.5, "concrete", 7),
  K(22, 27, -18.4, 18.4, 0.5, "concrete", 7),
  // ---- green garden bands outside the cloister ----
  ...mz([
    K(-52, -46, 24, 28, 1.0, "low"),
    K(46, 52, 24, 28, 1.0, "low"),
    K(-40, -34, 34, 38, 1.8, "crate"),
    K(34, 40, 34, 38, 1.8, "crate"),
    K(-56, -50, 40, 44, 1.0, "low"),
    K(50, 56, 40, 44, 1.0, "low"),
    // pond + planters in the mid lane
    K(-7, 7, 34, 40, 0.5, "concrete"),
    K(-6, 6, 35, 39, 0.08, "low", 0.5, 0x2e7fb8),
    K(-16, -12, 46, 49, 1.8, "crate"),
    K(12, 16, 46, 49, 1.8, "crate"),
    K(-3, 3, 52, 56, 1.0, "low"),
    // spawn hall walls (three gates)
    K(-TEMPLE, -24, 56, 58, 6, "wall"),
    K(-16, -4, 56, 58, 6, "wall"),
    K(4, 16, 56, 58, 6, "wall"),
    K(24, TEMPLE, 56, 58, 6, "wall"),
    // spawn hall cover
    K(-34, -30, 48, 50, 1.8, "crate"),
    K(30, 34, 48, 50, 1.8, "crate"),
    K(-8, -2, 50, 51.4, 1.0, "low"),
    K(2, 8, 50, 51.4, 1.0, "low"),
  ]),
];

// =====================================================================
// MAP 5 — NEON BAZAAR (dense stall maze, glowing signs, short sightlines)
// =====================================================================
const NEON = 62;
/**
 * Neon centrepiece: a covered market mall you fight through. Lanes of food
 * stalls, neon strips, and an escalator-like spine of crates. Inside sightlines
 * are short, but the neon street around the mall is long and open.
 */
const NEON_CENTER: BoxSpec[] = [
  K(-20, 16, -1.2, 1.2, 7, "concrete"), // mall spine
  K(-20, 16, 16, 18, 7, "concrete"), // north wall
  K(0, 16, 16, 18, 7, "concrete"),
  K(-20, -8, 16, 18, 7, "concrete"),
  K(-20, 16, -18, -16, 7, "concrete"), // south wall
  K(6, 16, -18, -16, 7, "concrete"),
  K(-20, -2, -18, -16, 7, "concrete"),
  K(14, 16, -16, -6, 7, "concrete"), // east wall + gate
  K(14, 16, 4, 16, 7, "concrete"),
  K(-20, -18, -16, -6, 7, "concrete"), // west wall + gate
  K(-20, -18, 4, 16, 7, "concrete"),
  // food court inside
  K(-16, -8, 4, 12, 3, "crate"),
  K(2, 10, 4, 12, 3, "crate"),
  K(-16, -12, -14, -10, 3, "crate"),
  K(0, 8, -14, -10, 3, "crate"),
  K(-10, 0, -6, -2, 1.0, "low"),
  K(4, 12, -2, 2, 1.8, "crate"),
  // neon signage
  K(-18, 14, 14.6, 16, 0.14, "low", 4.4, 0xff2fa0),
  K(-18, 14, -16, -14.6, 0.14, "low", 4.4, 0x22e0ff),
  K(14, 16, -14, 16, 0.14, "low", 4.4, 0xffe14d),
  K(-18, -16.4, -14, 16, 0.14, "low", 4.4, 0x39ff88),
];

const neonBlocks: BoxSpec[] = [
  ...perimeter(NEON, 10),
  
...NEON_CENTER,
  ...quad([
    // dense market stalls forming tight alleys
    K(24, 34, 14, 20, 3, "crate"),
    K(40, 48, 24, 30, 3, "crate"),
    K(26, 32, 36, 41, 3, "crate"),
    K(44, 52, 44, 49, 3, "crate"),
    K(16, 18, 8, 14, 4, "wall"),
    K(32, 34, 34, 52, 4, "wall"),
    K(34, 42, 32, 34, 4, "wall"),
    // counters / low cover
    K(18, 26, 26, 27.6, 1.0, "low"),
    K(36, 40, 16, 18, 1.8, "crate"),
    K(50, 54, 34, 36, 1.8, "crate"),
    K(20, 24, 48, 50, 1.8, "crate"),
    // neon signs (glowing)
    K(24, 34, 13.4, 14, 0.4, "low", 0, 0xffe14d),
    K(44, 52, 49, 49.6, 0.4, "low", 0, 0x39ff88),
    K(16, 16.6, 14, 26, 0.4, "low", -1, 0x22e0ff),
    K(34, 34.6, 34, 44, 0.4, "low", -1, 0xff2fa0),
    K(40, 48, 23.4, 24, 4, "concrete"),
  ]),
  // one wide gate wall on the north (T) side only
  K(NEON, 6, 52, 56, 7, "wall"),
  K(-NEON, -6, 52, 56, 7, "wall"),
];

// =====================================================================
// MAP 6 — MIRAGE (roofed arcades, plaza with fountain, corner chambers)
// =====================================================================
const MIRAGE = 58;
/**
 * Mirage centrepiece: a palace around a fountain court, with roofed arcades you
 * can walk under and a wet water channel on the spine. The bazaar lanes outside
 * are open and long.
 */
const MIRAGE_CENTER: BoxSpec[] = [
  K(-20, 14, -1.2, 1.2, 6.5, "concrete"), // palace spine
  K(-20, 14, 16, 18, 6.5, "concrete"), // north wall (gate x -10..-2)
  K(-8, 14, 16, 18, 6.5, "concrete"),
  K(-20, -10, 16, 18, 6.5, "concrete"),
  K(-20, 14, -18, -16, 6.5, "concrete"), // south wall (gate x 0..8)
  K(0, 14, -18, -16, 6.5, "concrete"),
  K(12, 14, -16, -6, 6.5, "concrete"), // east wall + gate
  K(12, 14, 4, 16, 6.5, "concrete"),
  K(-20, -18, -16, 16, 6.5, "concrete"), // solid west wall
  // fountain court
  K(-10, 4, 2, 8, 1.0, "concrete"), // fountain basin
  K(-8, 2, 3.6, 6.4, 0.08, "low", 1.0, 0x2e7fb8), // water pool
  // roofed arcade rows inside the court
  K(-14, -10, -8, -4, 4.6, "concrete"),
  K(-8, -4, -8, -4, 4.6, "concrete"),
  K(-16, -2, -8, -4, 0.5, "concrete", 4.4),
  K(-16, -6, 12, 14, 4.6, "concrete"),
  K(-2, 6, 12, 14, 4.6, "concrete"),
  K(-16, 10, 12, 14, 0.5, "concrete", 4.4),
  K(2, 8, -12, -8, 1.8, "crate"),
  K(-8, -2, -14, -10, 1.0, "low"),
];

const mirageBlocks: BoxSpec[] = [
  ...perimeter(MIRAGE, 6.5),
  
...MIRAGE_CENTER,
  ...quad([
    // roofed arcades: pillars + a slab overhead you can walk under
    K(20, 22.6, 14, 16.6, 4.6, "concrete"),
    K(30, 32.6, 14, 16.6, 4.6, "concrete"),
    K(40, 42.6, 14, 16.6, 4.6, "concrete"),
    K(18, 44.6, 14, 16.6, 0.6, "concrete", 4.4),
    K(20, 22.6, 24, 26.6, 4.6, "concrete"),
    K(30, 32.6, 24, 26.6, 4.6, "concrete"),
    K(40, 42.6, 24, 26.6, 4.6, "concrete"),
    K(18, 44.6, 24, 26.6, 0.6, "concrete", 4.4),
    // plaza edge walls
    K(46, 47, 10, 26, 5, "wall"),
    K(46, 47, 32, 46, 5, "wall"),
    // corner chambers (single 6 m door)
    K(48, 56, 48, 49, 6, "concrete"),
    K(48, 49, 48, 52, 6, "concrete"),
    K(55, 56, 48, 56, 6, "concrete"),
    K(48, 56, 55, 56, 6, "concrete"),
    // market cover
    K(26, 30, 34, 36, 1.0, "low"),
    K(34, 38, 30, 33, 1.8, "crate"),
    K(40, 42, 38, 40, 1.8, "crate"),
    K(50, 54, 34, 37, 1.8, "crate"),
    K(24, 28, 40, 42, 1.0, "low"),
  ]),
  // central fountain inside the mid hall
  K(-4, 4, -2.4, 2.4, 1.0, "concrete"),
  // spawn walls with three narrow gates
  ...mz([
    K(MIRAGE, 6, 46, 49, 6, "wall"),
    K(0, 6, 46, 49, 6, "wall"),
    K(-MIRAGE, -30, 46, 49, 6, "wall"),
    K(30, 40, 42, 45, 1.8, "crate"),
    K(-44, -40, 40, 42, 1.0, "low"),
    K(20, 26, 42, 44, 1.8, "crate"),
  ]),
];

export const MAPS: MapDef[] = [
  {
    id: "dust",
    name: "Dust Outpost",
    blurb: "Üç şerit + geniş dış ring koridoru. Ortada uzun bir mid holü ve kaydırılmış iki kapı.",
    nameEn: "Dust Outpost",
    blurbEn: "Three lanes plus a wide outer ring. A long mid hall with two staggered gates.",
    scale: 0.72,
    size: 72,
    theme: {
      sky: ["#4b86c4", "#9fc0dd", "#d9cfb4", "#c8b492"],
      clear: 0xc6d3dd,
      fogColor: 0xd9cfb4,
      fogNear: 60,
      fogFar: 330,
      hemiSky: 0xffe8c0,
      hemiGround: 0xb09a70,
      hemiIntensity: 0.85,
      sunColor: 0xfff2d8,
      sunIntensity: 1.35,
      sunHigh: 1,
      wallBase: "#c3ab84",
      wallAccent: "rgb(120,100,72)",
      concreteBase: "#b7a68d",
      concreteAccent: "#6d6450",
      groundBase: "#cbb289",
      groundAccent: "rgba(150,126,92,0.55)",
      crateBase: "#a9713a",
      crateAccent: "#c08a4a",
      bgBase: "#d9c9a6",
      bgAccent: "#b9a481",
      lowTint: 0xbfa06a,
    },
    swatch: ["#c3ab84", "#a9713a", "#4b86c4"],
    blocks: dustBlocks,
    ctSpawns: DUST_LANES_CT.map((x) => ({ x, z: -63, yaw: Math.PI })),
    tSpawns: DUST_LANES_T.map((x) => ({ x, z: 63, yaw: 0 })),
  },
  {
    id: "nivalis",
    name: "Nivalis",
    blurb: "Açık buz sahası: şerit yok, kaydırılmış konteyner labirenti ve tek girişli bunkerlar.",
    nameEn: "Nivalis",
    blurbEn: "Open snowfield: no lanes, a staggered container maze and single-entrance bunkers.",
    size: ICE,
    theme: {
      sky: ["#2f6ea8", "#8fc0e4", "#e8f3fa", "#d4e6f2"],
      clear: 0xd7e7f2,
      fogColor: 0xdfeaf4,
      fogNear: 70,
      fogFar: 340,
      hemiSky: 0xeaf6ff,
      hemiGround: 0x9db8cc,
      hemiIntensity: 0.95,
      sunColor: 0xf2f8ff,
      sunIntensity: 1.15,
      sunHigh: 1.1,
      wallBase: "#cfe2ef",
      wallAccent: "rgb(120,150,175)",
      concreteBase: "#b9cbd8",
      concreteAccent: "#7c93a6",
      groundBase: "#e6f0f7",
      groundAccent: "rgba(150,180,205,0.6)",
      crateBase: "#7d94a8",
      crateAccent: "#9fb4c6",
      bgBase: "#cfe0ec",
      bgAccent: "#9db4c6",
      lowTint: 0x9fbdd4,
    },
    swatch: ["#cfe2ef", "#7d94a8", "#8fc0e4"],
    blocks: iceBlocks,
    ctSpawns: [-42, -34, -26, -18, -10].map((x) => ({ x, z: -64, yaw: Math.PI })),
    tSpawns: [38, 30, 22, 14, 6].map((x) => ({ x, z: 64, yaw: 0 })),
  },
  {
    id: "foundry",
    name: "Foundry",
    blurb: "Merkezde tırmanılabilir dev fırın, çevresinde akkor cüruf kanalları ve makine salonları.",
    nameEn: "Foundry",
    blurbEn: "A climbable blast furnace in the middle, glowing slag channels and machine halls around it.",
    size: FOUNDRY,
    theme: {
      sky: ["#2b2119", "#5a3a2a", "#a0552a", "#4a3327"],
      clear: 0x50392b,
      fogColor: 0x4a3524,
      fogNear: 45,
      fogFar: 260,
      hemiSky: 0xffb066,
      hemiGround: 0x3a2c22,
      hemiIntensity: 0.5,
      sunColor: 0xffb877,
      sunIntensity: 0.8,
      sunHigh: 0.55,
      wallBase: "#635247",
      wallAccent: "rgb(70,52,40)",
      concreteBase: "#5c5a58",
      concreteAccent: "#3c3a38",
      groundBase: "#4a4644",
      groundAccent: "rgba(90,70,55,0.6)",
      crateBase: "#6b4a34",
      crateAccent: "#8a5f42",
      bgBase: "#3a2f28",
      bgAccent: "#241d18",
      lowTint: 0x8a6a4c,
    },
    swatch: ["#5c5a58", "#a0552a", "#ff5a1e"],
    blocks: foundryBlocks,
    ctSpawns: [-40, -32, -24, -16, -8].map((x) => ({ x, z: -67, yaw: Math.PI })),
    tSpawns: [36, 28, 20, 12, 4].map((x) => ({ x, z: 67, yaw: 0 })),
  },
  {
    id: "temple",
    name: "Verdant Temple",
    blurb: "Tapınak doğu–batı ekseninde: ateş hatları sağdan sola akar, uzun sütunlu revaklar.",
    nameEn: "Verdant Temple",
    blurbEn: "Processions run east to west: long pillared galleries and a stepped ziggurat shrine.",
    size: TEMPLE,
    theme: {
      sky: ["#26463a", "#4d7a5e", "#9bbf86", "#4f6b4a"],
      clear: 0x4e6b50,
      fogColor: 0x6c8464,
      fogNear: 40,
      fogFar: 240,
      hemiSky: 0xd9ffcc,
      hemiGround: 0x33472f,
      hemiIntensity: 0.62,
      sunColor: 0xffeec0,
      sunIntensity: 0.95,
      sunHigh: 0.75,
      wallBase: "#8d9a72",
      wallAccent: "rgb(58,74,48)",
      concreteBase: "#94998a",
      concreteAccent: "#5f6555",
      groundBase: "#7d8a5f",
      groundAccent: "rgba(56,72,44,0.6)",
      crateBase: "#7a5a34",
      crateAccent: "#95714a",
      bgBase: "#5d7050",
      bgAccent: "#33452f",
      lowTint: 0x9d9a70,
    },
    swatch: ["#8d9a72", "#4f6b4a", "#9bbf86"],
    blocks: templeBlocks,
    ctSpawns: [-10, -18, -26, -34, -42].map((z) => ({ x: -63, z, yaw: -Math.PI / 2 })),
    tSpawns: [6, 14, 22, 30, 38].map((z) => ({ x: 63, z, yaw: Math.PI / 2 })),
  },
  {
    id: "neon",
    name: "Neon Bazaar",
    blurb: "Gece pazarı: neon tabelalar, sıkışık tezgah sokakları ve çok kısa görüş mesafesi.",
    nameEn: "Neon Bazaar",
    blurbEn: "Night market: neon signs, tight stall alleys and very short sightlines.",
    size: NEON,
    theme: {
      sky: ["#05060f", "#111a33", "#2a2a5c", "#120f26"],
      clear: 0x0b0d18,
      fogColor: 0x141a2e,
      fogNear: 30,
      fogFar: 190,
      hemiSky: 0x5c7bff,
      hemiGround: 0x1a1424,
      hemiIntensity: 0.45,
      sunColor: 0xffd9ff,
      sunIntensity: 0.35,
      sunHigh: 0.9,
      wallBase: "#2c2f45",
      wallAccent: "rgb(18,20,34)",
      concreteBase: "#33374d",
      concreteAccent: "#1d2130",
      groundBase: "#23263a",
      groundAccent: "rgba(90,70,140,0.5)",
      crateBase: "#3b3550",
      crateAccent: "#5b4f74",
      bgBase: "#1b1f33",
      bgAccent: "#0a0c16",
      lowTint: 0x4a4166,
    },
    swatch: ["#2c2f45", "#ff2fa0", "#22e0ff"],
    blocks: neonBlocks,
    ctSpawns: [38, 30, 22, 14, 6].map((x) => ({ x, z: -58, yaw: Math.PI })),
    tSpawns: [-38, -30, -22, -14, -6].map((x) => ({ x, z: 58, yaw: 0 })),
  },
  {
    id: "mirage",
    name: "Mirage",
    blurb: "Çöl sarayı: çatılı geçitler altından yürünen revaklar, ortada fiskiyeli meydan, köşe odaları.",
    nameEn: "Mirage",
    blurbEn: "Desert palace: roofed arcades you walk under, a fountain court and corner chambers.",
    size: MIRAGE,
    theme: {
      sky: ["#3f7fb5", "#94bfdc", "#f2e2bd", "#d9bf94"],
      clear: 0xdfd0ae,
      fogColor: 0xe4d6b4,
      fogNear: 55,
      fogFar: 300,
      hemiSky: 0xfff0d0,
      hemiGround: 0xc0a780,
      hemiIntensity: 0.9,
      sunColor: 0xfff6e0,
      sunIntensity: 1.4,
      sunHigh: 1.15,
      wallBase: "#dfc394",
      wallAccent: "rgb(150,116,72)",
      concreteBase: "#d8c49c",
      concreteAccent: "#a08658",
      groundBase: "#e3cfa6",
      groundAccent: "rgba(180,140,90,0.55)",
      crateBase: "#b07f42",
      crateAccent: "#cf9d5c",
      bgBase: "#e6d5ae",
      bgAccent: "#bfa87e",
      lowTint: 0xd7b47c,
    },
    swatch: ["#dfc394", "#b07f42", "#3f7fb5"],
    blocks: mirageBlocks,
    ctSpawns: [-42, -34, -26, -18, -10].map((x) => ({ x, z: -54, yaw: Math.PI })),
    tSpawns: [-18, -10, -2, 6, 14].map((x) => ({ x, z: 54, yaw: 0 })),
  },
];

// =====================================================================
// world assembly
// =====================================================================
/** localized map name */
export function mapName(def: MapDef, lang: "en" | "tr"): string {
  return lang === "en" ? def.nameEn : def.name;
}

/** localized one-line map description */
export function mapBlurb(def: MapDef, lang: "en" | "tr"): string {
  return lang === "en" ? def.blurbEn : def.blurb;
}

export function buildWorld(scene: THREE.Scene, def: MapDef): WorldData {
  const group = new THREE.Group();
  scene.add(group);
  const t = def.theme;
  const s = def.scale ?? 1;

  const tex = {
    wall: brickTexture(t),
    concrete: panelTexture(t.concreteBase, t.concreteAccent, 64),
    ground: groundTexture(t),
    crate: crateTexture(t),
    bg: bgTexture(t),
  };

  const colliders: Collider[] = [];
  const matCache = new Map<string, THREE.MeshStandardMaterial>();
  const getMat = (key: string, make: () => THREE.MeshStandardMaterial) => {
    let m = matCache.get(key);
    if (!m) {
      m = make();
      matCache.set(key, m);
    }
    return m;
  };
  const tiled = (tex2: THREE.Texture, repeat: number, color = 0xffffff) => {
    const map = tex2.clone();
    map.needsUpdate = true;
    map.repeat.set(repeat, repeat);
    return new THREE.MeshStandardMaterial({ map, color, roughness: 1, metalness: 0.02 });
  };

  const addBox = (spec: BoxSpec) => {
    const x1 = spec.x1 * s;
    const x2 = spec.x2 * s;
    const z1 = spec.z1 * s;
    const z2 = spec.z2 * s;
    const w = x2 - x1;
    const d = z2 - z1;
    const h = spec.h;
    const y = spec.y ?? 0;
    const key =
      spec.kind === "bg"
        ? "bg"
        : spec.kind === "crate"
          ? `crate${Math.max(1, Math.round(Math.max(w, d) / 2))}`
          : spec.kind === "low"
            ? `low${spec.emissive ?? t.lowTint}`
            : spec.kind === "concrete"
              ? "concrete"
              : "wall";
    const mat = getMat(key, () => {
      if (spec.kind === "bg") return tiled(tex.bg, 4);
      if (spec.kind === "crate") return tiled(tex.crate, Math.max(1, Math.round(Math.max(w, d) / 2)));
      if (spec.kind === "low")
        return new THREE.MeshStandardMaterial({
          map: tex.crate.clone(),
          color: spec.emissive ?? t.lowTint,
          roughness: 0.9,
          emissive: spec.emissive ?? 0x000000,
          emissiveIntensity: spec.emissive ? 1.2 : 0,
        });
      if (spec.kind === "concrete") return tiled(tex.concrete, 2.4);
      return tiled(tex.wall, 2.4);
    });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set((x1 + x2) / 2, y + h / 2, (z1 + z2) / 2);
    mesh.castShadow = spec.kind !== "bg";
    mesh.receiveShadow = true;
    group.add(mesh);
    if (spec.kind !== "bg") {
      colliders.push({ minX: x1, maxX: x2, minY: y, maxY: y + h, minZ: z1, maxZ: z2 });
    }
  };

  def.blocks.forEach(addBox);
  ringBuildings(def.size, t.sunHigh > 1 ? 1 : 0.7).forEach(addBox);

  const groundMap = tex.ground.clone();
  groundMap.repeat.set(60, 60);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(1000, 1000),
    new THREE.MeshStandardMaterial({ map: groundMap, roughness: 1, metalness: 0 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  group.add(ground);

  const nav = buildNav(colliders, def.size);

  // ---- spawns are authored in map coordinates, so they must be scaled too
  // (Dust uses 0.72 — unscaled spawns ended up behind the spawn-hall wall) ----
  const scaleSpawns = (list: Spawn[]): Spawn[] =>
    list.map((p) => {
      let x = p.x * s;
      let z = p.z * s;
      // safety net: if a spawn happens to sit inside geometry, slide it out
      if (!freeAt(x, z, 0.6, colliders, def.size)) {
        outer: for (let ring = 1; ring <= 10; ring++) {
          for (let a = 0; a < 12; a++) {
            const ang = (a / 12) * Math.PI * 2;
            const cx = x + Math.cos(ang) * ring * 1.5;
            const cz = z + Math.sin(ang) * ring * 1.5;
            if (freeAt(cx, cz, 0.6, colliders, def.size)) {
              x = cx;
              z = cz;
              break outer;
            }
          }
        }
      }
      return { x, z, yaw: p.yaw };
    });

  const ctSpawns = scaleSpawns(def.ctSpawns);
  const tSpawns = scaleSpawns(def.tSpawns);

  return {
    colliders,
    nav,
    group,
    playerSpawn: ctSpawns[0],
    ctSpawns,
    tSpawns,
  };
}
