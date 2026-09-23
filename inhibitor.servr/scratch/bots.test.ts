/** Multiplayer must never spawn (or keep) a single bot. */
import { botsAllowedIn } from "../src/game/engine";

export function run() {
  const log: string[] = [], fail: string[] = [];
  const ok = (c: boolean, m: string) => (c ? log.push("OK   " + m) : fail.push("FAIL " + m));

  ok(botsAllowedIn("off") === true, "single player: bots allowed");
  ok(botsAllowedIn("host") === false, "hosting a server: bots denied (PvP)");
  ok(botsAllowedIn("client") === false, "joining a server: bots denied (PvP)");

  // the policy is used by: bot spawning, the AI loop, target lists and the HUD.
  // Guard the wiring itself with a source scan so a future edit cannot silently
  // re-introduce bots in multiplayer.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const fs = require("fs") as typeof import("fs");
  const src = fs.readFileSync("src/game/engine.ts", "utf8") as string;
  const guards = [
    ["spawn", /if \(!botsAllowedIn\(this\.netRole\)\) \{\n\s+(?:if \(this\.bots\.length\) \{\n\s+)?for \(const b of this\.bots\) this\.scene\.remove/],
    ["AI loop", /private updateBots\(dt: number\) \{\n\s+if \(!botsAllowedIn\(this\.netRole\)\) return;/],
    ["round purge", /if \(!botsAllowedIn\(this\.netRole\) && this\.bots\.length\)/],
    ["HUD list", /\(botsAllowedIn\(this\.netRole\) \? this\.bots : \[\]\)/],
    ["targets", /if \(!botsAllowedIn\(this\.netRole\)\) return out;/],
    ["attach", /this\.netRole = net\.role;\n\s+\/\/ ---- multiplayer is PvP: remove every bot/],
  ] as const;
  for (const [name, re] of guards) {
    ok(re.test(src), `guard wired: ${name}`);
  }
  // and no legacy guard may remain that would let bots slip through
  ok(!/netRole !== "off" && this\.bots\.length/.test(src), "no stale guard left behind");
  ok((src.match(/botsAllowedIn\(this\.netRole\)/g) ?? []).length >= 5, "the policy is enforced in at least 5 places");

  return { log, fail };
}
