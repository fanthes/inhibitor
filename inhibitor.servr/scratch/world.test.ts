import { MAPS, buildWorld } from "../src/game/world";
import { WEAPONS, BUY_LIST } from "../src/game/weapons";
import * as THREE from "three";
export function run() {
  const log: string[] = [], fail: string[] = [];
  const ok = (c: boolean, m: string) => (c ? log.push("OK   " + m) : fail.push("FAIL " + m));
  const scene = new THREE.Scene();
  for (const def of MAPS) {
    const w = buildWorld(scene, def);
    ok(w.nav.nodes.length > 200, `${def.id}: builds (${w.nav.nodes.length} nav nodes, ${w.colliders.length} colliders)`);
    const bad = [...w.ctSpawns, ...w.tSpawns].filter((p) =>
      w.colliders.some((c) => c.maxY >= 0.5 && p.x > c.minX - 0.7 && p.x < c.maxX + 0.7 && p.z > c.minZ - 0.7 && p.z < c.maxZ + 0.7));
    ok(bad.length === 0, `${def.id}: no spawn inside geometry`);
    scene.remove(w.group);
  }
  ok(BUY_LIST.length === 18 && Object.keys(WEAPONS).length === 16, "shop 18 items / 16 weapon defs");
  return { log, fail };
}
