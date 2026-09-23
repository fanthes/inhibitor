export interface Collider {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export function makeCollider(
  x: number,
  z: number,
  w: number,
  d: number,
  h: number,
  y = 0,
): Collider {
  return {
    minX: x - w / 2,
    maxX: x + w / 2,
    minY: y,
    maxY: y + h,
    minZ: z - d / 2,
    maxZ: z + d / 2,
  };
}

/** Slab-method ray/AABB intersection. Returns hit distance (t) or null. */
export function rayBox(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  b: Collider,
): number | null {
  let tmin = 0;
  let tmax = Infinity;
  // X
  if (Math.abs(dx) < 1e-8) {
    if (ox < b.minX || ox > b.maxX) return null;
  } else {
    const inv = 1 / dx;
    let t1 = (b.minX - ox) * inv;
    let t2 = (b.maxX - ox) * inv;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  if (Math.abs(dy) < 1e-8) {
    if (oy < b.minY || oy > b.maxY) return null;
  } else {
    const inv = 1 / dy;
    let t1 = (b.minY - oy) * inv;
    let t2 = (b.maxY - oy) * inv;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  if (Math.abs(dz) < 1e-8) {
    if (oz < b.minZ || oz > b.maxZ) return null;
  } else {
    const inv = 1 / dz;
    let t1 = (b.minZ - oz) * inv;
    let t2 = (b.maxZ - oz) * inv;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  return tmin;
}

export interface WorldHit {
  t: number;
  point: [number, number, number];
  normal: [number, number, number];
}

export function raycastWorld(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  boxes: Collider[],
  maxDist: number,
): WorldHit | null {
  let best: WorldHit | null = null;
  for (const b of boxes) {
    const t = rayBox(ox, oy, oz, dx, dy, dz, b);
    if (t === null || t < 0 || t > maxDist) continue;
    if (best && t >= best.t) continue;
    const p: [number, number, number] = [ox + dx * t, oy + dy * t, oz + dz * t];
    const eps = 1e-3;
    const n: [number, number, number] = [0, 0, 0];
    if (Math.abs(p[0] - b.minX) < eps) n[0] = -1;
    else if (Math.abs(p[0] - b.maxX) < eps) n[0] = 1;
    else if (Math.abs(p[1] - b.minY) < eps) n[1] = -1;
    else if (Math.abs(p[1] - b.maxY) < eps) n[1] = 1;
    else if (Math.abs(p[2] - b.minZ) < eps) n[2] = -1;
    else n[2] = 1;
    best = { t, point: p, normal: n };
  }
  return best;
}

/** 2D (XZ) clearance test for a line with a given radius, used by nav-graph building and AI. */
export function segmentClear(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  radius: number,
  boxes: Collider[],
  ignoreBelow = 0.5,
): boolean {
  const probes: [number, number][] = [[0, 0]];
  if (radius > 0.01) {
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len;
    const nz = dx / len;
    for (const s of [1, -1]) {
      probes.push([nx * radius * s, nz * radius * s]);
      probes.push([dx / len * radius * s * 0.7, dz / len * radius * s * 0.7]);
    }
  }
  for (const b of boxes) {
    if (b.maxY < ignoreBelow) continue;
    for (const [ox, oz] of probes) {
      const t = rayBox(ax + ox, 0.45, az + oz, bx - ax, 0, bz - az, b);
      if (t !== null && t >= 0 && t <= 1) return false;
    }
  }
  return true;
}

interface Body {
  x: number;
  z: number;
  y: number;
  radius: number;
  height: number;
  feetY: number;
}

/** Axis-separated sliding collision of a cylinder-ish body against world boxes. */
export function moveAndCollide(body: Body, dx: number, dz: number, boxes: Collider[]) {
  body.x += dx;
  for (const b of boxes) {
    if (!overlapsVertical(body, b)) continue;
    if (body.x + body.radius > b.minX && body.x - body.radius < b.maxX && body.z + body.radius > b.minZ && body.z - body.radius < b.maxZ) {
      if (dx > 0) body.x = b.minX - body.radius;
      else if (dx < 0) body.x = b.maxX + body.radius;
    }
  }
  body.z += dz;
  for (const b of boxes) {
    if (!overlapsVertical(body, b)) continue;
    if (body.x + body.radius > b.minX && body.x - body.radius < b.maxX && body.z + body.radius > b.minZ && body.z - body.radius < b.maxZ) {
      if (dz > 0) body.z = b.minZ - body.radius;
      else if (dz < 0) body.z = b.maxZ + body.radius;
    }
  }
}

function overlapsVertical(body: Body, b: Collider) {
  // curbs, cables, rails and painted hazard strips are low enough to step over
  if (b.maxY - b.minY <= 0.35 && b.minY <= body.feetY + 0.05) return false;
  const feet = body.feetY;
  const head = body.feetY + body.height;
  return feet + 0.05 < b.maxY && head > b.minY + 0.05;
}

/** Returns ground height under the body (0 for the floor, crate tops for boxes). */
export function groundHeight(x: number, z: number, radius: number, boxes: Collider[], feetY: number): number {
  let g = 0;
  for (const b of boxes) {
    if (b.maxY > feetY + 0.12) continue;
    if (x + radius > b.minX && x - radius < b.maxX && z + radius > b.minZ && z - radius < b.maxZ) {
      g = Math.max(g, b.maxY);
    }
  }
  return g;
}
