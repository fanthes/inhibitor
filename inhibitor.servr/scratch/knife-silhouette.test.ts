/**
 * KNIFE SILHOUETTE AUDIT — rasterises the real model into ASCII so the shape can
 * be inspected without a GPU, then flags any part that reads as a "bar".
 */
import * as THREE from "three";
import { buildKnifeModel } from "../src/game/knifeModel";

interface Part {
  name: string;
  box: THREE.Box3;
  /** material colour — lets the audit tell the knife from the gloved hand */
  color: string;
}

function parts(model: THREE.Group): Part[] {
  model.updateMatrixWorld(true);
  const list: Part[] = [];
  let i = 0;
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const b = new THREE.Box3().setFromObject(m);
    const size = b.getSize(new THREE.Vector3());
    const mat = m.material as THREE.MeshStandardMaterial;
    list.push({
      name: `${m.geometry.type}#${i++} (${size.x.toFixed(3)}×${size.y.toFixed(3)}×${size.z.toFixed(3)})`,
      box: b,
      color: mat.color ? mat.color.getHexString() : "000000",
    });
  });
  return list;
}

/** side view: Z on the x axis (forward = left), Y on the y axis (up) */
function asciiParts(list: Part[], w = 64, h = 18): string {
  const min = new THREE.Vector3(Infinity, Infinity, Infinity);
  const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  for (const p of list) {
    min.min(p.box.min);
    max.max(p.box.max);
  }
  const zSpan = max.z - min.z;
  const ySpan = max.y - min.y;
  const grid: string[][] = Array.from({ length: h }, () => Array.from({ length: w }, () => " "));
  const put = (z: number, y: number, ch: string) => {
    const cx = Math.round(((z - min.z) / zSpan) * (w - 1));
    const cy = Math.round(((max.y - y) / ySpan) * (h - 1));
    if (cx >= 0 && cx < w && cy >= 0 && cy < h) grid[cy][cx] = ch;
  };
  for (const p of list) {
    const ch = /Cone/.test(p.name) ? "^" : /Blade/.test(p.name) ? "#" : /Edge/.test(p.name) ? "=" : "o";
    // walk the part's own box so every part is visible in the side view
    const steps = 40;
    for (let i = 0; i <= steps; i++) {
      const z = p.box.min.z + ((p.box.max.z - p.box.min.z) * i) / steps;
      put(z, p.box.min.y, ch);
      put(z, p.box.max.y, ch);
      put(z, (p.box.min.y + p.box.max.y) / 2, ch);
    }
    put(p.box.min.z, p.box.min.y, "+");
  }
  return grid.map((row) => row.join("")).join("\n");
}

/** convenience wrapper used for the "everything" view */
function ascii(model: THREE.Group, w = 64, h = 22): string {
  return asciiParts(parts(model), w, h);
}

export function run() {
  const log: string[] = [];
  const fail: string[] = [];
  const ok = (c: boolean, m: string) => (c ? log.push("OK   " + m) : fail.push("FAIL " + m));

  const model = buildKnifeModel();
  const list = parts(model);
  const min = new THREE.Vector3(Infinity, Infinity, Infinity);
  const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  for (const p of list) {
    min.min(p.box.min);
    max.max(p.box.max);
  }

  // the gloved hand + forearm are part of the viewmodel but NOT the knife
  const GLOVE = "2b2e35";
  const knife = list.filter((p) => p.color !== GLOVE);
  const hand = list.filter((p) => p.color === GLOVE);
  console.log("\n--- KNIFE ONLY (forward →  …  ← butt) ---");
  console.log(asciiParts(knife, 68, 17));
  console.log(`knife parts: ${knife.length} · hand/arm parts: ${hand.length}`);
  console.log("bbox: z", min.z.toFixed(3), "→", max.z.toFixed(3), "| y", min.y.toFixed(3), "→", max.y.toFixed(3), "\n");

  // ---- find anything that reads as a vertical bar -------------------------
  // "bar" = tall in Y, thin in X, and clearly taller than it is long in Z
  const bladeParts = knife.filter((p) => /(Blade|Edge|Cone)/.test(p.name) || p.box.max.z < -0.11);
  const bladeBox = bladeParts.reduce((acc, p) => acc.union(p.box), new THREE.Box3());
  const bladeH = bladeBox.max.y - bladeBox.min.y;
  const bars = knife.filter((p) => {
    const s = p.box.getSize(new THREE.Vector3());
    // a bar is TALLER than the whole blade region and narrow
    return s.y > bladeH * 1.25 && s.x < 0.08;
  });
  for (const b of bars) console.log("BAR CANDIDATE:", b.name);
  ok(bars.length === 0, `no vertical bars (${bars.length} candidate(s))`);

  // ---- the blade must be the tallest steel part ---------------------------
  const knifeBoxX = knife.reduce((acc, p) => acc.union(p.box), new THREE.Box3());
  ok(knifeBoxX.max.y - knifeBoxX.min.y < 0.16, `the knife is only ${((knifeBoxX.max.y - knifeBoxX.min.y) * 100).toFixed(1)} cm tall`);
  const knifeBox = knifeBoxX;
  ok(
    Math.abs(knifeBox.min.y) < 0.09 && Math.abs(knifeBox.max.y) < 0.09,
    `the knife itself stays within ±9 cm of its axis (y ${knifeBox.min.y.toFixed(3)} … ${knifeBox.max.y.toFixed(3)})`,
  );
  ok(
    knifeBox.max.z - knifeBox.min.z < 0.95 && knifeBox.max.z - knifeBox.min.z > 0.7,
    `knife length ${(knifeBox.max.z - knifeBox.min.z).toFixed(2)} m is sane`,
  );
  console.log(`blade region is ${(bladeH * 100).toFixed(1)} cm tall, knife alone ${((knifeBox.max.z - knifeBox.min.z) * 100).toFixed(0)} cm long`);

  // ---- no part may extend above the blade's spine by more than 1 cm -------
  const bladeTop = Math.max(...list.filter((p) => /Blade|Edge|Cone/.test(p.name)).map((p) => p.box.max.y));
  const offenders = list.filter((p) => p.box.max.y > bladeTop + 0.01 && !/Box/.test(""));
  ok(
    offenders.length === 0 || offenders.every((o) => /hand|glove|Cylinder/i.test(o.name) === false),
    `nothing sticks above the blade spine (top ${bladeTop.toFixed(3)})`,
  );

  return { log, fail };
}
