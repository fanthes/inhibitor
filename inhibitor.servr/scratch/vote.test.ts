/** Map-vote logic: options, tallying, tie-breaking. */
import { pickVoteOptions, tallyVotes } from "../src/components/MapVotePanel";
import { MAPS } from "../src/game/world";

export function run() {
  const log: string[] = [], fail: string[] = [];
  const ok = (c: boolean, m: string) => (c ? log.push("OK   " + m) : fail.push("FAIL " + m));

  // ---- options: two distinct maps, never the one just played ----
  for (const current of MAPS.map((m) => m.id)) {
    const opts = pickVoteOptions(current, 2);
    ok(opts.length === 2, `options: 2 maps offered (current=${current})`);
    ok(!opts.includes(current), `options: the current map is never re-offered (${current})`);
    ok(new Set(opts).size === 2, "options: the two options are distinct");
    ok(opts.every((id) => MAPS.some((m) => m.id === id)), "options: every option exists");
  }

  // ---- tallying ----
  const votes = [
    { playerId: "a", mapId: "dust" },
    { playerId: "b", mapId: "neon" },
    { playerId: "c", mapId: "dust" },
  ];
  ok(tallyVotes(votes) === "dust", "tally: the most voted map wins");
  ok(tallyVotes([{ playerId: "a", mapId: "neon" }]) === "neon", "tally: a single vote decides");
  ok(tallyVotes([]) === null, "tally: no votes → no result");

  // ---- ties resolved (never a stalemate) ----
  const tie = [
    { playerId: "a", mapId: "dust" },
    { playerId: "b", mapId: "neon" },
  ];
  const picks = new Set(Array.from({ length: 40 }, () => tallyVotes(tie)));
  ok(picks.size === 2 && !picks.has(null as never), "tie: broken randomly between the tied maps");

  // ---- deterministic rng support (used by tests) ----
  ok(tallyVotes(tie, () => 0) === "dust", "tie: deterministic with an injected rng");

  return { log, fail };
}
