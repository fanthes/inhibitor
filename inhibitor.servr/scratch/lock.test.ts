import { lockDelayMs } from "../src/game/engine";
export function run() {
  const log: string[] = [], fail: string[] = [];
  const ok = (c: boolean, m: string) => (c ? log.push("OK   " + m) : fail.push("FAIL " + m));
  const COOLDOWN = 1500;
  const exitAt = 1000, clickAt = 1200; // player starts a match 200 ms after an ESC exit
  const d = lockDelayMs(clickAt, exitAt, 0);
  ok(d > 0, `request right after an exit is deferred by ${d} ms`);
  ok(clickAt + d > exitAt + COOLDOWN, "deferred request lands outside the browser cooldown window");
  ok(lockDelayMs(9000, exitAt, 0) === 0, "no recent exit -> the request fires immediately");
  ok(lockDelayMs(9000, 0, 2) > lockDelayMs(9000, 0, 1), "repeated failures back off progressively");
  return { log, fail };
}
