import type { RadarRect } from "../game/engine";
import type { HudSnapshot, KillFeedItem } from "../game/types";
import type { CrosshairSettings } from "../settings";
import { BUY_KEYS, WEAPONS } from "../game/weapons";
import { t, type Lang } from "../i18n";
import { BUILD_STAGE, GAME_NAME, VERSION } from "../version";
import Radar from "./Radar";
import ChatPanel, { type ChatMessage } from "./ChatPanel";

export interface DamageFloat {
  id: number;
  amount: number;
  headshot: boolean;
  killed: boolean;
  x: number;
}
export interface HurtArrow {
  id: number;
  angle: number;
}
export interface Toast {
  id: number;
  text: string;
  ok: boolean;
}

interface Props {
  hud: HudSnapshot;
  rects: RadarRect[];
  floats: DamageFloat[];
  arrows: HurtArrow[];
  toasts: Toast[];
  crosshair: CrosshairSettings;
  onBuy: (id: string) => void;
  onLock: () => void;
  lang: Lang;
  chatOpen: boolean;
  chatMessages: ChatMessage[];
  chatScope: "all" | "team";
  onChatScope: (s: "all" | "team") => void;
  onChatSend: (text: string, scope: "all" | "team") => void;
  onChatClose: () => void;
}

export const WEAPON_PRICES: Record<string, string> = {
  glock: "$200",
  usp: "$200",
  deagle: "$700",
  nova: "$1050",
  xm1014: "$2000",
  mp5: "$1500",
  galil: "$1800",
  ak47: "$2700",
  m4a1: "$3100",
  m249: "$5200",
  awp: "$4750",
  scar20: "$5000",
  he: "$300",
  flash: "$200",
  smoke: "$300",
  armor: "$650",
  armorhelmet: "$1000",
  ammo: "$80",
};

const BUY_IDS = [
  "glock",
  "usp",
  "deagle",
  "nova",
  "xm1014",
  "mp5",
  "galil",
  "ak47",
  "m4a1",
  "m249",
  "awp",
  "scar20",
  "he",
  "flash",
  "smoke",
  "armor",
  "armorhelmet",
  "ammo",
];

function TeamTag({ team }: { team: string }) {
  return team === "ct" ? (
    <span className="text-sky-400">CT</span>
  ) : (
    <span className="text-amber-400">T</span>
  );
}

function KillRow({ k }: { k: KillFeedItem }) {
  const isYou = k.killByPlayer;
  return (
    <div
      className={`mono flex items-center gap-1.5 rounded-sm px-2 py-[3px] text-[12px] tracking-tight ${
        isYou ? "bg-amber-500/20 ring-1 ring-amber-500/40" : "bg-black/55"
      }`}
    >
      <TeamTag team={k.killerTeam} />
      <span className={isYou ? "font-bold text-amber-200" : "text-white/90"}>{k.killer}</span>
      <span className="text-white/45">{k.headshot ? "☠" : "→"}</span>
      <span className="rounded bg-white/10 px-1 text-white/80">{k.weapon}</span>
      <span className="text-white/45">☠</span>
      <TeamTag team={k.victimTeam} />
      <span className={k.victimIsPlayer ? "font-bold text-red-300" : "text-white/70"}>{k.victim}</span>
      {k.headshot && <span className="text-[10px] font-bold text-red-400">HS</span>}
    </div>
  );
}

export default function Hud({
  hud,
  rects,
  floats,
  arrows,
  toasts,
  crosshair,
  onBuy,
  onLock,
  lang,
  chatOpen,
  chatMessages,
  chatScope,
  onChatScope,
  onChatSend,
  onChatClose,
}: Props) {
  const L = (k: string, v?: Record<string, string | number>) => t(lang, k, v);
  const cs = crosshair;
  // defensive copies: a partially built snapshot must never crash the React tree
  const weapons = hud.weapons ?? [];
  const killfeed = hud.killfeed ?? [];
  const scores = hud.scores ?? [];
  const ownedIds = hud.ownedBuyIds ?? [];
  const gap = cs.gap + (cs.dynamic ? hud.spread * 380 : 0);
  const barW = cs.thickness;
  const barL = cs.length;
  const lowHp = hud.hp <= 35 && hud.alive;
  const accuracy = hud.shotsFired > 0 ? Math.round((hud.shotsHit / hud.shotsFired) * 100) : 0;

  const minutes = Math.floor(hud.roundTime / 60);
  const seconds = Math.floor(hud.roundTime % 60);
  const timeColor = hud.frozen ? "text-sky-300" : hud.roundTime < 20 ? "text-red-400" : "text-amber-300";

  return (
    <div className="pointer-events-none absolute inset-0 select-none">
      {/* golden edge glow when you land hits */}
      {hud.hitGlow > 0.01 && (
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(ellipse at center, rgba(255,190,60,0) 52%, rgba(255,196,72,0.55) 88%, rgba(255,170,30,0.85) 100%)",
            opacity: Math.min(1, hud.hitGlow),
            mixBlendMode: "screen",
          }}
        />
      )}

      {/* damage tint + low health vignette */}
      <div
        className="absolute inset-0 transition-opacity duration-150"
        style={{
          background: "radial-gradient(circle at 50% 50%, rgba(120,0,0,0) 35%, rgba(150,0,0,0.75) 100%)",
          opacity: Math.min(0.95, hud.hpFlash),
        }}
      />
      <div
        className="absolute inset-0 transition-opacity duration-300"
        style={{
          background: "radial-gradient(circle at 50% 50%, rgba(0,0,0,0) 45%, rgba(130,0,0,0.85) 100%)",
          opacity: lowHp ? 0.5 + Math.sin(performance.now() / 300) * 0.18 : 0,
        }}
      />
      {!hud.alive && (
        <div className="absolute inset-0 bg-red-900/25" />
      )}

      {/* ---------------- crosshair (symmetric 4-bar + optional dot) ---------------- */}
      {!hud.scoped && (
        <svg
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
          width="120"
          height="120"
          viewBox="-60 -60 120 120"
        >
          {cs.outline && (
            <g fill="none" stroke="#000000" strokeLinecap="square" opacity="0.8" strokeWidth={barW + 2}>
              {!cs.tStyle && <line x1="0" y1={-gap} x2="0" y2={-(gap + barL)} />}
              <line x1="0" y1={gap} x2="0" y2={gap + barL} />
              <line x1={-gap} y1="0" x2={-(gap + barL)} y2="0" />
              <line x1={gap} y1="0" x2={gap + barL} y2="0" />
              {cs.dot && <circle cx="0" cy="0" r={barW} />}
            </g>
          )}
          <g stroke={cs.color} strokeLinecap="square" strokeWidth={barW}>
            {!cs.tStyle && <line x1="0" y1={-gap} x2="0" y2={-(gap + barL)} />}
            <line x1="0" y1={gap} x2="0" y2={gap + barL} />
            <line x1={-gap} y1="0" x2={-(gap + barL)} y2="0" />
            <line x1={gap} y1="0" x2={gap + barL} y2="0" />
          </g>
          {cs.dot && <circle cx="0" cy="0" r={Math.max(0.8, barW * 0.45)} fill={cs.color} />}
          <g fill="none" stroke={cs.color} strokeWidth="1" opacity="0.85">
            <line x1="0" y1={-(gap + barL + 6)} x2="0" y2={-(gap + barL + 11)} />
            <line x1="0" y1={gap + barL + 6} x2="0" y2={gap + barL + 11} />
            <line x1={-(gap + barL + 6)} y1="0" x2={-(gap + barL + 11)} y2="0" />
            <line x1={gap + barL + 6} y1="0" x2={gap + barL + 11} y2="0" />
          </g>
          {hud.hitMarker > 0 && (
            <g
              stroke={hud.hitMarkerHead ? "#ff4d4d" : "#ffffff"}
              strokeWidth="2.6"
              strokeLinecap="round"
              opacity={Math.min(1, hud.hitMarker * 7)}
            >
              <line x1="-6" y1="-6" x2="-12" y2="-12" />
              <line x1="6" y1="-6" x2="12" y2="-12" />
              <line x1="-6" y1="6" x2="-12" y2="12" />
              <line x1="6" y1="6" x2="12" y2="12" />
            </g>
          )}
        </svg>
      )}

      {/* floating damage numbers */}
      {floats.map((f) => (
        <div
          key={f.id}
          className="dmg-float mono absolute text-[15px] font-bold"
          style={{ left: `calc(50% + ${f.x}px)`, top: "calc(50% - 46px)" }}
        >
          <span className={f.headshot ? "text-red-400" : "text-amber-200"}>{f.amount}</span>
          {f.headshot && <span className="ml-1 text-[10px] text-red-300">HEADSHOT</span>}
          {f.killed && <span className="ml-1 text-[10px] text-white/80">KILL</span>}
        </div>
      ))}

      {/* incoming damage direction arrows */}
      {arrows.map((a) => (
        <div key={a.id} className="absolute left-1/2 top-1/2 h-0 w-0" style={{ transform: `rotate(${a.angle}rad)` }}>
          <div
            className="absolute bg-red-500/80"
            style={{
              width: 0,
              height: 0,
              borderLeft: "7px solid transparent",
              borderRight: "7px solid transparent",
              borderBottom: "11px solid rgba(255,60,60,0.85)",
              left: -7,
              top: -140,
            }}
          />
        </div>
      ))}

      {/* ---------------- scope ---------------- */}
      {hud.scoped && (
        <div className="absolute inset-0">
          <div
            className="absolute inset-0"
            style={{
              background:
                "radial-gradient(circle at 50% 50%, rgba(0,0,0,0) 24vh, rgba(0,0,0,0.98) 24.4vh)",
            }}
          />
          <div className="absolute left-1/2 top-1/2 h-0 w-0">
            <div className="absolute bg-black/90" style={{ width: 2, height: "200vh", left: -1, top: "-100vh" }} />
            <div className="absolute bg-black/90" style={{ width: "200vw", height: 2, left: "-100vw", top: -1 }} />
            <div className="absolute rounded-full border border-black/80" style={{ width: 6, height: 6, left: -3, top: -3 }} />
          </div>
        </div>
      )}

      {/* ---------------- top: score / timer ---------------- */}
      <div className="absolute left-1/2 top-3 -translate-x-1/2">
        <div className="cs-panel mono flex items-stretch overflow-hidden rounded-md">
          <div className="flex w-[86px] flex-col items-center justify-center bg-sky-600/25 px-3 py-1">
            <span className="text-[18px] font-bold text-sky-300">{hud.scoreCT}</span>
            <span className="text-[10px] tracking-widest text-sky-200/70">CT {hud.ctAlive}</span>
          </div>
          <div className="flex w-[92px] flex-col items-center justify-center px-3 py-1">
            <span className={`text-[22px] font-bold leading-none hud-text ${timeColor}`}>
              {minutes}:{seconds.toString().padStart(2, "0")}
            </span>
            <span className="text-[10px] tracking-widest text-white/50">RAUND {hud.roundNumber}</span>
          </div>
          <div className="flex w-[86px] flex-col items-center justify-center bg-amber-600/25 px-3 py-1">
            <span className="text-[18px] font-bold text-amber-300">{hud.scoreT}</span>
            <span className="text-[10px] tracking-widest text-amber-200/70">T {hud.tAlive}</span>
          </div>
        </div>
        {hud.frozen && (
          <div className="mono mt-1 text-center text-[11px] tracking-widest text-sky-300/90">
            {L("hud.freeze")}
          </div>
        )}
        {!hud.frozen && !hud.intermission && hud.roundTime < 10.5 && (
          <div className="low-hp mono mx-auto mt-1 w-fit rounded bg-red-700/90 px-3 py-[3px] text-center text-[12px] font-bold tracking-widest text-white">
            {L("hud.exploding", { n: Math.ceil(hud.roundTime) })}
          </div>
        )}
      </div>

      {/* ---------------- top-left: radar + economy ---------------- */}
      <div className="absolute left-3 top-3">
        <div className="cs-panel rounded-md p-1.5">
          <Radar rects={rects} hud={hud} playerX={hud.playerX} playerZ={hud.playerZ} yaw={hud.playerYaw} />
        </div>
        <div className="mono mt-1 flex items-center gap-2 rounded bg-black/45 px-2 py-1 text-[13px]">
          <span className="text-amber-300">$_</span>
          <span className={`font-bold ${hud.money >= 2000 ? "text-emerald-300" : "text-amber-200"}`}>${hud.money}</span>
          <span className="text-white/40">|</span>
          <span className="text-white/70">
            K {hud.kills} / Ö {hud.deaths}
          </span>
        </div>
        <div className="mono mt-1 flex items-center gap-2 rounded bg-black/45 px-2 py-1 text-[11px]">
          <span
            className={`rounded px-1.5 font-black ${
              hud.playerTeam === "ct" ? "bg-sky-500/80 text-black" : "bg-amber-500/80 text-black"
            }`}
          >
            {hud.playerTeam === "ct" ? "CT" : "T"}
          </span>
          <span className="tracking-wide text-white/70">{hud.mapName.toUpperCase()}</span>
        </div>
      </div>

      {/* ---------------- top-right: killfeed ---------------- */}
      <div className="absolute right-3 top-3 flex w-[300px] flex-col items-end gap-1">
        {killfeed
          .slice()
          .reverse()
          .map((k) => (
            <KillRow key={k.id} k={k} />
          ))}
      </div>

      {/* ---------------- bottom-left: health / armor ---------------- */}
      <div className="absolute bottom-4 left-4">
        <div className="mono flex items-end gap-4">
          <div className="flex items-center gap-2">
            <span className="text-[22px] leading-none text-red-400">✚</span>
            <div>
              <div className={`text-[26px] font-bold leading-none hud-text ${lowHp ? "text-red-400" : "text-white"}`}>
                {hud.hp}
              </div>
              <div className="text-[10px] tracking-widest text-white/45">{L("hud.health")}</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[22px] leading-none text-sky-400">🛡</span>
            <div>
              <div className="text-[26px] font-bold leading-none text-white hud-text">
                {hud.helmet ? hud.armor : hud.armor}
              </div>
              <div className="text-[10px] tracking-widest text-white/45">
                {L("hud.armor")}{hud.armor > 0 && hud.helmet ? L("hud.helmet") : ""}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ---------------- bottom-right: ammo ---------------- */}
      <div className="absolute bottom-4 right-4 text-right">
        <div className="mono text-[10px] tracking-widest text-amber-300/80">{hud.weaponName}</div>
        <div className="mono flex items-end justify-end gap-2 leading-none">
          <span className={`text-[34px] font-bold hud-text ${hud.ammoMag === 0 ? "text-red-400" : "text-white"}`}>
            {hud.ammoMag < 0 ? "∞" : hud.ammoMag}
          </span>
          <span className="text-[18px] text-white/45">/ {hud.ammoReserve < 0 ? "∞" : hud.ammoReserve}</span>
        </div>
        {hud.reloading && <div className="mono text-[12px] font-bold text-amber-300">{L("hud.reloading")}</div>}
        {!hud.alive && <div className="mono text-[12px] font-bold text-red-400">{L("hud.spectator")}</div>}
      </div>

      {/* ---------------- bottom-center: weapon slots + controls ---------------- */}
      <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 flex-col items-center gap-1">
        <div className="mono flex gap-1">
          {weapons.map((w) => (
            <div
              key={w.id}
              className={`rounded px-2 py-1 text-[11px] ${
                w.active ? "bg-amber-500/80 text-black" : "bg-black/50 text-white/65"
              }`}
            >
              <span className="mr-1 opacity-70">[{w.slot}]</span>
              {w.name}
            </div>
          ))}
        </div>
        <div className="mono rounded bg-black/40 px-2 py-[3px] text-[10px] tracking-wide text-white/45">
          {L("hud.controls")}
        </div>
      </div>

      {/* ---------------- flashbang blind ---------------- */}
      {hud.flashBlind > 0.01 && (
        <div className="absolute inset-0 bg-white" style={{ opacity: Math.min(0.97, hud.flashBlind) }} />
      )}

      {/* ---------------- TAB scoreboard ---------------- */}
      {hud.showScores && (
        <div className="absolute left-1/2 top-[16%] w-[560px] -translate-x-1/2">
          <div className="cs-panel mono rounded-md p-3">
            <div className="mb-2 flex items-center justify-between text-[11px] tracking-widest text-white/60">
              <span>{L("hud.scoreboard", { map: hud.mapName.toUpperCase() })}</span>
              <span className="text-amber-300">
                CT {hud.scoreCT} : {hud.scoreT} T
              </span>
            </div>
            {(["ct", "t"] as const).map((team) => {
              const rows = scores
                .filter((s) => s.team === team)
                .sort((a, b) => b.kills - a.kills);
              return (
                <div key={team} className="mb-2">
                  <div
                    className={`mb-1 flex justify-between rounded px-2 py-1 text-[11px] font-bold tracking-widest ${
                      team === "ct" ? "bg-sky-600/30 text-sky-200" : "bg-amber-600/30 text-amber-200"
                    }`}
                  >
                    <span>{team === "ct" ? L("hud.ctTeam") : L("hud.tTeam")}</span>
                    <span className="flex gap-4">
                      <span className="w-8 text-right">{L("hud.k")}</span>
                      <span className="w-8 text-right">{L("hud.d")}</span>
                      <span className="w-12 text-right">{L("hud.kd")}</span>
                    </span>
                  </div>
                  {rows.length === 0 && (
                    <div className="px-2 py-1 text-[11px] text-white/35">{L("hud.noPlayers")}</div>
                  )}
                  {rows.map((s) => (
                    <div
                      key={s.name + s.team}
                      className={`flex items-center justify-between px-2 py-[3px] text-[12px] ${
                        s.isPlayer ? "rounded bg-amber-500/20 font-bold text-amber-200" : "text-white/75"
                      }`}
                    >
                      <span className="truncate">
                        {s.isPlayer && <span className="mr-1 text-[10px] text-amber-400">{L("hud.you")}</span>}
                        {s.name}
                      </span>
                      <span className="flex gap-4">
                        <span className="w-8 text-right">{s.kills}</span>
                        <span className="w-8 text-right">{s.deaths}</span>
                        <span className="w-12 text-right">
                          {(s.kills / Math.max(1, s.deaths)).toFixed(2)}
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              );
            })}
            <div className="text-[10px] tracking-wide text-white/35">
              {L("hud.holdTab", { n: hud.roundNumber })}
            </div>
          </div>
        </div>
      )}

      {/* ---------------- chat ---------------- */}
      <ChatPanel
        lang={lang}
        open={chatOpen}
        messages={chatMessages}
        scope={chatScope}
        onScope={onChatScope}
        onSend={onChatSend}
        onClose={onChatClose}
      />

      {/* ---------------- fullscreen (itch.io friendly) ---------------- */}
      <button
        onClick={() => {
          const el = document.documentElement as HTMLElement & { requestFullscreen?: () => Promise<void> };
          if (document.fullscreenElement) void document.exitFullscreen?.();
          else void el.requestFullscreen?.().catch(() => {});
        }}
        title={L("hud.fullscreen")}
        className="pointer-events-auto absolute bottom-1 right-2 rounded bg-black/45 px-2 py-1 text-[13px] text-white/70 transition hover:bg-black/70 hover:text-white"
      >
        ⛶
      </button>

      {/* ---------------- multiplayer badge ---------------- */}
      {hud.netRole !== "off" && (
        <div className="absolute left-1/2 top-10 -translate-x-1/2">
          <div className="cs-panel mono flex items-center gap-2 rounded px-3 py-1 text-[11px] tracking-widest">
            <span className={`rounded px-1.5 font-black ${hud.netRole === "host" ? "bg-amber-500 text-black" : "bg-sky-500 text-black"}`}>
              {hud.netRole === "host" ? "HOST" : "CLIENT"}
            </span>
            <span className="text-white/70">{hud.netPlayers} PLAYER(S)</span>
          </div>
        </div>
      )}

      {/* ---------------- free-look fallback badge ---------------- */}
      {hud.freeLook && (
        <div className="absolute bottom-[104px] left-1/2 z-30 -translate-x-1/2">
          <div className="cs-panel mono rounded px-3 py-1.5 text-center text-[11px] tracking-wide text-amber-200">
            {L("hud.freeLook")}
          </div>
        </div>
      )}

      {/* ---------------- build watermark ---------------- */}
      <div className="mono absolute bottom-1 left-1/2 -translate-x-1/2 text-[9px] tracking-[0.28em] text-white/25">
        {GAME_NAME.toUpperCase()} v{VERSION} {BUILD_STAGE}
      </div>

      {/* ---------------- banner ---------------- */}
      {hud.banner && (
        <div className="banner-in absolute left-1/2 top-[26%] -translate-x-1/2 text-center">
          <div className="mono text-[30px] font-black tracking-wider text-white hud-text">{hud.banner}</div>
          <div className="mono mt-1 text-[13px] tracking-widest text-amber-200/90">{hud.bannerSub}</div>
        </div>
      )}

      {/* ---------------- buy menu ---------------- */}
      {hud.frozen && (
        <div className="pointer-events-auto absolute bottom-[104px] left-1/2 w-[620px] max-w-[94vw] -translate-x-1/2">
          <div className="cs-panel rounded-md p-3">
            <div className="mono mb-2 flex items-center justify-between text-[11px] tracking-widest text-white/60">
              <span>{L("hud.buyTitle")}</span>
              <span className="flex items-center gap-2">
                <span className="text-amber-300">${hud.money}</span>
                <button
                  onClick={onLock}
                  className="rounded bg-amber-500 px-2 py-[2px] font-bold text-black hover:bg-amber-400"
                >
                  {L("hud.lockBtn")}
                </button>
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5" onClick={(e) => e.stopPropagation()}>
              {BUY_IDS.map((id, i) => {
                const row = {
                  id,
                  label:
                    id === "armor"
                      ? L("gear.armor")
                      : id === "armorhelmet"
                        ? L("gear.armorHelmet")
                        : id === "ammo"
                          ? L("gear.ammo")
                          : lang === "en"
                            ? (WEAPONS[id].nameEn ?? WEAPONS[id].name)
                            : WEAPONS[id].name,
                };
                const priceNum = parseInt((WEAPON_PRICES[row.id] ?? "$0").replace("$", ""), 10);
                const owned = ownedIds.includes(row.id);
                const affordable = !owned && hud.money >= priceNum;
                const key = BUY_KEYS[i];
                return (
                  <button
                    key={row.id}
                    onClick={() => (owned ? undefined : onBuy(row.id))}
                    disabled={owned}
                    className={`mono flex items-center justify-between rounded border px-2 py-1 text-left text-[12px] transition ${
                      owned
                        ? "cursor-default border-emerald-500/30 bg-emerald-500/10 text-emerald-200/70"
                        : affordable
                          ? "cursor-pointer border-white/15 bg-white/5 text-white/85 hover:border-amber-400/60 hover:bg-amber-500/15"
                          : "cursor-default border-white/5 bg-black/30 text-white/30"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className={`rounded px-1.5 text-[11px] font-bold ${
                          owned ? "bg-emerald-500/70 text-black" : affordable ? "bg-amber-500/80 text-black" : "bg-white/10 text-white/40"
                        }`}
                      >
                        {owned ? "✓" : key}
                      </span>
                      {row.label}
                    </span>
                    <span className={owned ? "text-emerald-300/80" : affordable ? "text-amber-300" : "text-white/30"}>
                      {owned ? L("hud.owned") : WEAPON_PRICES[row.id]}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="mono mt-2 text-[10px] text-white/40">
              {L("hud.timeLeft", { n: Math.ceil(hud.roundTime) })}
            </div>
          </div>
        </div>
      )}

      {/* ---------------- toasts ---------------- */}
      <div className="absolute bottom-[70px] left-1/2 flex -translate-x-1/2 flex-col items-center gap-1">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`toast-in mono rounded px-2.5 py-1 text-[12px] ${
              t.ok ? "bg-emerald-600/85 text-black" : "bg-red-700/85 text-white"
            }`}
          >
            {t.text}
          </div>
        ))}
      </div>

      {/* ---------------- dead overlay ---------------- */}
      {!hud.alive && !hud.matchOver && (
        <div className="absolute left-1/2 top-[40%] -translate-x-1/2 text-center">
          <div className="mono text-[38px] font-black tracking-widest text-red-500 hud-text">{L("hud.dead")}</div>
          <div className="mono text-[13px] tracking-wide text-white/70">
            {L("hud.deadSub", { n: accuracy })}
          </div>
          <div className="mono mt-2 rounded bg-black/55 px-3 py-1.5 text-[11px] tracking-wide text-amber-200/90">
            {L("hud.freeCam")}
          </div>
        </div>
      )}
    </div>
  );
}
