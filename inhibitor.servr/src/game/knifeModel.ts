import * as THREE from "three";
import { buttZ, knifeProfile, segmentZ, tipZ } from "./knife";

/**
 * The knife model as a standalone, testable function.
 *
 * Everything is built from axis-aligned boxes on purpose: the silhouette must be
 * predictable. A geometry audit (scratch/knife-silhouette.test.ts) rasterises
 * this model into an ASCII side view so the shape can actually be inspected —
 * that is how the "tall bar" artefacts were tracked down for good.
 *
 * Local axes: -Z forward (the point), +Z backwards (the butt), Y height, X width.
 */
export function buildKnifeModel(): THREE.Group {
  const g = new THREE.Group();
  const p = knifeProfile();

  const steel = new THREE.MeshStandardMaterial({ color: 0xc3ccd7, roughness: 0.22, metalness: 0.98 });
  const bladeMat = new THREE.MeshStandardMaterial({ color: 0x9daab7, roughness: 0.3, metalness: 0.97 });
  const edgeMat = new THREE.MeshStandardMaterial({ color: 0xf7fbff, roughness: 0.04, metalness: 1 });
  const spineMat = new THREE.MeshStandardMaterial({ color: 0x707c89, roughness: 0.4, metalness: 0.92 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x191c21, roughness: 0.62, metalness: 0.45 });
  const gripMat = new THREE.MeshStandardMaterial({ color: 0x24272d, roughness: 0.95, metalness: 0.08 });
  const brassMat = new THREE.MeshStandardMaterial({ color: 0xc9a227, roughness: 0.28, metalness: 0.92 });
  const gloveMat = new THREE.MeshStandardMaterial({ color: 0x2b2e35, roughness: 0.88, metalness: 0.04 });

  const box = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
  ): THREE.Mesh => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    return m;
  };

  // ============================================================ blade
  // One flat plate, tapering in height along its length, built from segments.
  // (Width stays constant so the blade is a slab, not a wedge with fins.)
  for (const seg of p.segments) {
    const z = segmentZ(p, seg);
    g.add(box(seg.halfWidth * 2, seg.halfHeight * 2, seg.len, 0, 0, z, bladeMat));
    // razor edge: a slightly brighter slab inset inside the bottom of the plate
    g.add(
      box(
        seg.halfWidth * 2.02,
        seg.halfHeight * 2 * p.edgeInset,
        seg.len,
        0,
        -seg.halfHeight * (1 - p.edgeInset),
        z,
        edgeMat,
      ),
    );
    // brushed spine: inset inside the top of the plate
    g.add(
      box(
        seg.halfWidth * 1.98,
        seg.halfHeight * 2 * p.spineInset * 0.6,
        seg.len,
        0,
        seg.halfHeight * (1 - p.spineInset * 0.6),
        z,
        spineMat,
      ),
    );
  }
  // ---- needle tip -------------------------------------------------------
  // BUG THAT LIVED HERE FOR MANY RELEASES: ConeGeometry(1, tipLen, 4) has a
  // radius of **1 metre**. Scaling the mesh (halfWidth, halfHeight, 1) left the
  // radius along Z at a full metre, and the -90° rotation turned that into a
  // 2 m tall, 9 mm thin spike crossing the view — the "huge vertical bars".
  // Fix: bake the rotation into the geometry, then scale in world axes.
  const last = p.segments[p.segments.length - 1];
  const tipLen = 0.05;
  const tipGeo = new THREE.ConeGeometry(1, 1, 4);
  tipGeo.rotateX(-Math.PI / 2); // height now runs along ±Z, base radius in X/Y
  const tip = new THREE.Mesh(tipGeo, steel);
  tip.scale.set(last.halfWidth * 1.4, last.halfHeight * 1.4, tipLen); // width, height, length
  tip.position.set(0, 0, tipZ(p) + tipLen / 2);
  g.add(tip);

  // ============================================================ bolster
  // A real bolster is only a little taller than the blade and much shorter in Z.
  g.add(box(p.guardWidth, p.guardHeight, p.guardThickness, 0, 0, p.guardZ + p.guardThickness / 2, darkMat));

  // ============================================================ grip
  const gripZ = p.guardZ + p.guardThickness + p.gripLength / 2;
  g.add(box(p.gripHalfWidth * 2, p.gripHalfHeight * 2, p.gripLength, 0, 0, gripZ, gripMat));
  for (let i = 0; i < 5; i++) {
    g.add(
      box(
        p.gripHalfWidth * 2.04,
        p.gripHalfHeight * 2.04,
        0.01,
        0,
        0,
        p.guardZ + p.guardThickness + 0.045 + i * 0.06,
        darkMat,
      ),
    );
  }
  g.add(box(p.gripHalfWidth * 2.06, p.gripHalfHeight * 2.06, 0.02, 0, 0, buttZ(p), darkMat));
  // brass rivets (cylinders laid across the grip)
  for (let i = 0; i < 2; i++) {
    const rivet = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, p.gripHalfWidth * 2.3, 8), brassMat);
    rivet.rotation.z = Math.PI / 2;
    rivet.position.set(0, 0, p.guardZ + p.guardThickness + 0.1 + i * 0.13);
    g.add(rivet);
  }
  const buttScrew = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, p.gripHalfWidth * 2.2, 10), brassMat);
  buttScrew.rotation.z = Math.PI / 2;
  buttScrew.position.set(0, 0, buttZ(p) + 0.004);
  g.add(buttScrew);

  // ============================================================ gloved hand
  const fistZ = p.guardZ + p.guardThickness + p.gripLength * 0.5;
  g.add(box(0.09, 0.1, 0.14, 0, -0.008, fistZ, gloveMat));
  for (let i = 0; i < 3; i++) {
    g.add(box(0.035, 0.03, 0.042, 0.046, 0.016, fistZ - 0.035 + i * 0.036, gloveMat));
  }
  g.add(box(0.032, 0.032, 0.075, -0.037, 0.04, fistZ + 0.015, gloveMat));
  // wrist + forearm going back out of frame (kept slim so it never reads as a bar)
  g.add(box(0.098, 0.098, 0.026, 0.012, -0.018, fistZ + 0.075, darkMat));
  const forearm = box(0.096, 0.1, 0.4, 0.048, -0.15, fistZ + 0.23, gloveMat);
  forearm.rotation.x = -0.3;
  g.add(forearm);

  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.castShadow = false;
      m.receiveShadow = false;
    }
  });
  return g;
}
