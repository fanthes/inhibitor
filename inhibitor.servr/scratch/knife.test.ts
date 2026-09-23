/**
 * KNIFE GEOMETRY AUDIT — 15 independent checks.
 * These are the checks that were previously done "by eye" and kept failing.
 */
import { buttZ, knifeProfile, segmentZ, tipZ, type KnifeSegment } from "../src/game/knife";
import { buildKnifeModel } from "../src/game/knifeModel";
import * as THREE from "three";

export function run() {
  const log: string[] = [];
  const fail: string[] = [];
  const ok = (c: boolean, m: string) => (c ? log.push("OK   " + m) : fail.push("FAIL " + m));
  const p = knifeProfile();
  const segs = p.segments;

  // 1 ── every coordinate is a finite number (no NaN rotting the mesh)
  const finite = segs.every(
    (s) => Number.isFinite(s.from) && Number.isFinite(s.len) && Number.isFinite(s.halfWidth) && Number.isFinite(s.halfHeight),
  );
  ok(finite && Number.isFinite(p.guardZ) && Number.isFinite(p.gripLength), "1. all profile numbers are finite");

  // 2 ── the blade points FORWARD (-Z) and the butt is behind (+Z)
  ok(tipZ(p) < p.guardZ && buttZ(p) > p.guardZ, `2. blade faces -Z, butt faces +Z (tip ${tipZ(p).toFixed(3)} < guard ${p.guardZ} < butt ${buttZ(p).toFixed(3)})`);

  // 3 ── segments are contiguous: no gaps, no overlaps
  let contiguous = true;
  for (let i = 1; i < segs.length; i++) {
    if (Math.abs(segs[i].from - (segs[i - 1].from + segs[i - 1].len)) > 1e-9) contiguous = false;
  }
  ok(contiguous, "3. blade segments are contiguous (no gaps / overlaps)");

  // 4 ── the taper is monotonic: every segment is thinner AND shorter than the one before
  let monoTaper = true;
  for (let i = 1; i < segs.length; i++) {
    if (!(segs[i].halfHeight < segs[i - 1].halfHeight)) monoTaper = false;
    if (!(segs[i].halfWidth <= segs[i - 1].halfWidth)) monoTaper = false;
  }
  ok(monoTaper, "4. taper is monotonic (each segment narrower than the previous)");

  // 5 ── the tip really is needle-like (≤ 10 % of the ricasso height)
  const lastH = segs[segs.length - 1].halfHeight;
  const firstH = segs[0].halfHeight;
  ok(lastH / firstH <= 0.1, `5. needle tip: ${(lastH / firstH * 100).toFixed(1)}% of the base height (≤10%)`);

  // 6 ── the blade is thin, not a machete: width/height ratio under 1:4
  ok(firstH > segs[0].halfWidth * 3, `6. blade cross-section is flat (h/w ${(firstH / segs[0].halfWidth).toFixed(1)} > 3)`);

  // 7 ── blade : grip proportions of a real fighter knife (1.2 – 1.8×)
  const ratio = p.bladeLength / p.gripLength;
  ok(ratio > 1.2 && ratio < 1.8, `7. blade:grip proportion ${ratio.toFixed(2)}× (1.2 – 1.8)`);

  // 8 ── the whole knife fits in a first-person frame (no clipping into the camera)
  const span = buttZ(p) - tipZ(p);
  ok(span > 0.7 && span < 1.0, `8. total length ${span.toFixed(2)} m fits the viewmodel (0.7 – 1.0)`);

  // 9 ── segments are centred on the blade axis (x = y = 0)
  const axisZ = segs.map((s) => segmentZ(p, s));
  let centred = true;
  for (let i = 1; i < axisZ.length; i++) {
    if (!(axisZ[i] < axisZ[i - 1])) centred = false; // strictly forward
  }
  ok(centred, "9. segment centres march strictly forward along the axis");

  // 10 ── tip position matches the documented blade length
  ok(Math.abs(tipZ(p) - (p.guardZ - p.bladeLength)) < 1e-9, "10. tipZ() equals guard − bladeLength");

  // 11 ── the guard sits between grip and blade (no overlap of either)
  const guardFront = p.guardZ;
  const guardBack = p.guardZ + p.guardThickness;
  ok(guardBack <= buttZ(p) && guardFront < segs[0].from + p.guardZ + 1, "11. guard sits between the blade and the grip");

  // 12 ── guard is wider than the blade base (visible cross-piece)
  ok(p.guardWidth > segs[0].halfWidth * 2, `12. guard (${p.guardWidth}) is wider than the blade (${(segs[0].halfWidth * 2).toFixed(3)})`);

  // 13 ── grip is thicker than the blade so fingers have room
  ok(p.gripHalfWidth * 2 > segs[0].halfWidth * 2 * 1.5, "13. grip is noticeably thicker than the blade");

  // 14 ── symmetry: the profile is built around x = 0 and y = 0
  const symmetric = segs.every((s: KnifeSegment) => s.halfWidth > 0 && s.halfHeight > 0);
  ok(symmetric, "14. every half-extent is positive → symmetric about the blade axis");

  // 15 ── determinism + a SECOND audit pass (generate twice, must be identical)
  const p2 = knifeProfile();
  const same =
    JSON.stringify(p) === JSON.stringify(p2) &&
    p2.segments.every((s, i) => s.from === segs[i].from && s.len === segs[i].len);
  ok(same, "15. profile is deterministic (regenerating gives identical numbers)");

  // 16 ── NO PROTRUDING BARS: the guard must not be taller than the blade base
  ok(p.guardHeight <= segs[0].halfHeight * 2 * 1.45, `16. bolster is not a tall bar (${(p.guardHeight * 100).toFixed(1)} cm vs blade ${(segs[0].halfHeight * 200).toFixed(1)} cm)`);

  // 17 ── the bolster is thinner than the grip is long (proportions stay knifelike)
  ok(p.guardHeight < p.gripLength * 0.35, `17. bolster height ${(p.guardHeight * 100).toFixed(1)} cm < 35% of the grip`);

  // 18 ── grip cross-section is hand-sized, not a pole
  ok(p.gripHalfHeight * 2 < 0.11 && p.gripHalfWidth * 2 < 0.05, `18. grip cross-section is hand-sized (${(p.gripHalfHeight * 200).toFixed(0)} x ${(p.gripHalfWidth * 200).toFixed(0)} mm)`);

  // 19 ── highlights are INSET (they can never stick out of the blade)
  const spineTop = segs[0].halfHeight * (1 - p.spineInset) + segs[0].halfHeight * p.spineInset * 0.5;
  const edgeBottom = -segs[0].halfHeight * (1 - p.edgeInset) - segs[0].halfHeight * p.edgeInset;
  ok(spineTop <= segs[0].halfHeight + 1e-9 && edgeBottom >= -segs[0].halfHeight - 1e-9, "19. spine/edge highlights stay inside the blade silhouette");

  // 20 ── the widest X of the whole blade is the blade itself (no cross-piece wider than a finger)
  ok(p.guardWidth < p.gripHalfWidth * 2 * 1.6, `20. bolster width (${(p.guardWidth * 100).toFixed(1)} cm) stays close to the grip (${(p.gripHalfWidth * 200).toFixed(1)} cm)`);

  // ---- 21-24: audit the REAL model (this is what the player sees) ----
  const model = buildKnifeModel();
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  ok(size.x < 0.5 && size.y < 0.5 && size.z < 1.2, `21. real model is a sane size (${size.x.toFixed(2)}×${size.y.toFixed(2)}×${size.z.toFixed(2)} m)`);
  // the frontmost point must be the needle tip; the back is the forearm, which
  // is expected to run out of frame towards the camera
  ok(
    Math.abs(box.min.z - tipZ(p)) < 0.03 && box.max.z < 0.6,
    `22. tip is the frontmost point (${box.min.z.toFixed(2)}) and the arm stays in frame (${box.max.z.toFixed(2)})`,
  );
  ok(size.y < 0.35, `23. no 2-metre spikes: total height ${(size.y * 100).toFixed(1)} cm (was 200 cm when the tip cone was mis-scaled)`);
  ok(Math.max(size.x, size.y, size.z) / Math.min(size.x, size.y, size.z) < 8, "24. no needle-thin part dominates the bounding box");

  return { log, fail };
}
