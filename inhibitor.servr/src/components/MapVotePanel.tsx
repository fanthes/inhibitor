import { useMemo } from "react";
import { MAPS, mapBlurb, mapName } from "../game/world";
import { t, type Lang } from "../i18n";

/** pick `count` distinct random maps, never the one that was just played */
export function pickVoteOptions(currentMapId: string, count = 2, rng: () => number = Math.random): string[] {
  const pool = MAPS.map((m) => m.id).filter((id) => id !== currentMapId);
  const out: string[] = [];
  while (out.length < count && pool.length) {
    const i = Math.floor(rng() * pool.length);
    out.push(pool.splice(i, 1)[0]);
  }
  return out;
}

/** most votes wins; ties are broken randomly so the result is never a stalemate */
export function tallyVotes(votes: { playerId: string; mapId: string }[], rng: () => number = Math.random): string | null {
  if (!votes.length) return null;
  const counts = new Map<string, number>();
  for (const v of votes) counts.set(v.mapId, (counts.get(v.mapId) ?? 0) + 1);
  let best = 0;
  for (const n of counts.values()) best = Math.max(best, n);
  const winners = [...counts.entries()].filter(([, n]) => n === best).map(([id]) => id);
  return winners[Math.floor(rng() * winners.length)];
}

interface Props {
  lang: Lang;
  options: string[];
  /** mapId -> number of votes (live from the host) */
  counts: Record<string, number>;
  myVote: string | null;
  totalPlayers: number;
  votersCount: number;
  secondsLeft: number;
  result: string | null;
  onVote: (mapId: string) => void;
}

export default function MapVotePanel({
  lang,
  options,
  counts,
  myVote,
  totalPlayers,
  votersCount,
  secondsLeft,
  result,
  onVote,
}: Props) {
  const L = (k: string, v?: Record<string, string | number>) => t(lang, k, v);
  const cards = useMemo(
    () => options.map((id) => ({ id, def: MAPS.find((m) => m.id === id) ?? MAPS[0] })),
    [options],
  );

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#06070a]/95">
      <div className="w-full max-w-[880px] px-6">
        <div className="cs-panel rounded-md p-5">
          <div className="mono mb-1 text-center text-[24px] font-black tracking-widest text-white">{L("vote.title")}</div>
          <div className="mono mb-4 text-center text-[11px] tracking-widest text-white/50">{L("vote.subtitle")}</div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {cards.map(({ id, def }) => {
              const count = counts[id] ?? 0;
              const mine = myVote === id;
              const winner = result === id;
              return (
                <button
                  key={id}
                  onClick={() => onVote(id)}
                  disabled={!!result}
                  className={`mono flex flex-col gap-3 rounded border p-4 text-left transition ${
                    winner
                      ? "border-emerald-400/80 bg-emerald-500/20"
                      : mine
                        ? "border-amber-400/80 bg-amber-500/15"
                        : "border-white/12 bg-white/[0.04] hover:bg-white/[0.09]"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[16px] font-bold tracking-wide text-white">{mapName(def, lang)}</span>
                    <span className="flex gap-1">
                      {def.swatch.map((c) => (
                        <span key={c} className="h-3.5 w-3.5 rounded-sm ring-1 ring-black/40" style={{ background: c }} />
                      ))}
                    </span>
                  </div>
                  <span className="text-[11px] leading-relaxed text-white/55">{mapBlurb(def, lang)}</span>
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-bold text-amber-300">{L("vote.votes", { n: count })}</span>
                    <span className="flex items-center gap-2 text-[10px] tracking-widest">
                      {mine && <span className="rounded bg-amber-500 px-1.5 py-[1px] font-black text-black">{L("vote.yourVote")}</span>}
                      {winner && <span className="rounded bg-emerald-500 px-1.5 py-[1px] font-black text-black">✓</span>}
                      <span className="text-white/40">
                        {def.size * 2}×{def.size * 2} m
                      </span>
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded bg-white/10">
                    <div
                      className="h-full rounded bg-amber-400 transition-all"
                      style={{ width: `${totalPlayers ? Math.round((count / Math.max(1, totalPlayers)) * 100) : 0}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>

          <div className="mono mt-4 flex items-center justify-between text-[11px] tracking-widest text-white/50">
            <span>
              {L("vote.waiting")} · {votersCount}/{totalPlayers}
            </span>
            {result ? (
              <span className="text-emerald-300">
                {L("vote.starting", { map: mapName(MAPS.find((m) => m.id === result) ?? MAPS[0], lang) })}
              </span>
            ) : (
              <span className="text-amber-200">{L("vote.timeLeft", { n: Math.max(0, Math.ceil(secondsLeft)) })}</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
