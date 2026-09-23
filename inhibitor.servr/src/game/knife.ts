/**
 * Knife geometry, defined as a *pure profile* so it can be unit-tested without a
 * renderer. The engine turns this profile into meshes; the tests verify that the
 * shape actually reads as a knife (continuous taper, needle tip, sensible
 * proportions, everything on the blade axis).
 *
 * Axes (first-person, camera looks down -Z):
 *   • -Z = forward  → the point of the blade
 *   • +Z = backward → the butt of the grip
 *   •  X = blade flat (thickness), Y = blade height
 */

export interface KnifeSegment {
  /** distance from the guard, measured forward along -Z as a positive number */
  from: number;
  /** segment length along the blade */
  len: number;
  /** half width (thickness) at the start of the segment */
  halfWidth: number;
  /** half height at the start of the segment */
  halfHeight: number;
}

export interface KnifeProfile {
  /** blade segments from the ricasso (nearest the guard) to the tip */
  segments: KnifeSegment[];
  /** grip length measured backwards from the guard (+Z) */
  gripLength: number;
  gripHalfWidth: number;
  gripHalfHeight: number;
  /** guard block */
  guardWidth: number;
  guardHeight: number;
  guardThickness: number;
  /** total blade length */
  bladeLength: number;
  /** where the guard sits relative to the group origin (z) */
  guardZ: number;
  /** how far the brushed spine highlight reaches into the blade (0-1) */
  spineInset: number;
  /** how far the bright cutting edge strip reaches into the blade (0-1) */
  edgeInset: number;
}

/**
 * Real fighter-knife proportions: blade ≈ 1.45× the grip, thickness ≈ 1/6 of the
 * blade height, and a needle tip that is only ~8 % of the ricasso height.
 */
export function knifeProfile(): KnifeProfile {
  const guardZ = -0.11; // in front of the hand
  const bladeLength = 0.5;
  const ricassoHeight = 0.075; // 15 cm tall blade → thin, not a machete

  // 6 segments; every step is narrower than the one before (checked by tests)
  const steps = 6;
  const segments: KnifeSegment[] = [];
  let from = 0;
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1); // 0 → 1 towards the tip
    // taper curve: stays wide at the base, then falls off sharply near the tip
    const taper = 1 - Math.pow(t, 1.7) * 0.94;
    const len = bladeLength / steps;
    segments.push({
      from,
      len,
      halfWidth: 0.011 * (1 - t * 0.45), // thickness shrinks a bit too
      halfHeight: (ricassoHeight / 2) * taper,
    });
    from += len;
  }

  return {
    segments,
    gripLength: 0.345,
    gripHalfWidth: 0.019,
    gripHalfHeight: 0.042,
    // a real bolster: only slightly taller than the blade itself. Anything
    // taller reads as a "vertical bar" crossing the knife (that was the bug).
    guardWidth: 0.05,
    guardHeight: 0.055,
    guardThickness: 0.028,
    bladeLength,
    guardZ,
    spineInset: 0.34, // highlight hugs the top third of the blade
    edgeInset: 0.2, // razor strip hugs the bottom fifth
  };
}

/** absolute z centre of a blade segment (negative = in front of the guard) */
export function segmentZ(p: KnifeProfile, seg: KnifeSegment): number {
  return p.guardZ - (seg.from + seg.len / 2);
}

/** the very tip of the blade (most negative z) */
export function tipZ(p: KnifeProfile): number {
  return p.guardZ - p.bladeLength;
}

/** the very back of the grip (most positive z) */
export function buttZ(p: KnifeProfile): number {
  return p.guardZ + p.gripLength;
}
