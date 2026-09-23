import { useState } from "react";
import type { HudSnapshot, Team } from "../game/types";
import { MAPS, mapBlurb, mapName } from "../game/world";
import { t, type Lang } from "../i18n";
import LangSwitch from "./LangSwitch";
import Toggle from "./Toggle";
import { CROSSHAIR_COLORS, DEFAULT_SETTINGS, GRAPHICS_PRESETS, applyPreset, type GraphicsPreset, type Settings } from "../settings";
import { BUILD_STAGE, VERSION } from "../version";



interface Props {
  screen: "mode" | "menu" | "multiplayer" | "playing" | "paused" | "gameover" | "mapvote";
  settings: Settings;
  onSettings: (s: Settings) => void;
  onStart: () => void;
  onResume: () => void;
  onRestart: () => void;
  onMenu: () => void;
  hud: HudSnapshot | null;
  mapId: string;
  team: Team;
  onMap: (id: string) => void;
  onTeam: (t: Team) => void;
  playerName: string;
  onName: (n: string) => void;
  lang: Lang;
  onLang: (l: Lang) => void;
  onBack: () => void;
}

const DIFFS = [
  { v: 0.62, key: "menu.diffEasy" },
  { v: 0.85, key: "menu.diffMed" },
  { v: 1.0, key: "menu.diffHard" },
  { v: 1.18, key: "menu.diffExpert" },
];

const KEYBINDS: [string, string][] = [
  ["WASD", "key.move"],
  ["Shift", "key.silent"],
  ["Ctrl / C", "key.crouch"],
  ["Space", "key.jump"],
  ["LMB", "key.fire"],
  ["RMB", "key.zoom"],
  ["F", "key.inspect"],
  ["G", "key.nade"],
  ["V", "key.lock"],
  ["Arrows", "hud.lookKeys"],
  ["Tab", "key.score"],
  ["R", "key.reload"],
  ["1 / 2 / 3 / Q", "key.swap"],
  ["1-9 / 0 / F1-F8", "key.buy"],
  ["Esc", "key.pause"],
];

function Slider({
  label,
  value,
  min,
  max,
  step,
  display,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block">
      <div className="mono mb-1 flex items-center justify-between text-[11px] tracking-widest text-white/60">
        <span>{label}</span>
        <span className="text-amber-300">{display}</span>
      </div>
      <input
        type="range"
        className="w-full"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
    </label>
  );
}


function VersionBadge() {
  return (
    <div className="mono flex items-center gap-2 text-[11px] tracking-widest">
      <span className="rounded bg-amber-500 px-2 py-[2px] font-black text-black">{BUILD_STAGE}</span>
      <span className="text-white/60">v{VERSION}</span>
    </div>
  );
}

export default function Menu({
  screen,
  settings,
  onSettings,
  onStart,
  onResume,
  onRestart,
  onMenu,
  hud,
  mapId,
  team,
  onMap,
  onTeam,
  playerName,
  onName,
  lang,
  onLang,
  onBack,
}: Props) {
  const L = (k: string, v?: Record<string, string | number>) => t(lang, k, v);
  const [tab, setTab] = useState<"brief" | "maps">("brief");
  const [tabSettings, setTabSettings] = useState<"game" | "graphics" | "xhair">("game");
  // The main menu must only exist on the screens it owns. Returning early for
  // "mode" / "multiplayer" is essential: this component renders a full-screen
  // overlay, so leaving it mounted on top of the mode-select screen silently
  // swallowed every click and painted a second language switcher.
  if (screen === "playing" || screen === "mode" || screen === "multiplayer" || screen === "mapvote") return null;
  const activeMap = MAPS.find((m) => m.id === mapId) ?? MAPS[0];

  const accuracy = hud && hud.shotsFired > 0 ? Math.round((hud.shotsHit / hud.shotsFired) * 100) : 0;
  const won = (hud?.scoreCT ?? 0) > (hud?.scoreT ?? 0);

  return (
    <div className="absolute inset-0 overflow-y-auto bg-[#06070a]/94">
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(circle at 18% 12%, rgba(240,165,44,0.18), transparent 45%), radial-gradient(circle at 85% 82%, rgba(56,130,220,0.18), transparent 45%)",
        }}
      />
      <div className="relative mx-auto flex min-h-full w-full max-w-[1040px] flex-col justify-center px-6 py-10">
        <div className="absolute right-6 top-6 z-40 flex items-center gap-2">
          {screen === "menu" && (
            <button
              onClick={onBack}
              className="mono rounded bg-white/10 px-3 py-2 text-[11px] font-bold tracking-widest text-white/70 hover:bg-white/20"
            >
              {L("menu.backToMode")}
            </button>
          )}
          <LangSwitch lang={lang} onChange={onLang} />
        </div>
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="mono text-[52px] font-black uppercase leading-none tracking-tight text-white md:text-[68px]">
              INHIBI<span className="text-amber-400">TOR</span>
            </h1>
            <div className="mono mt-1 text-[12px] tracking-[0.18em] text-white/45">{L("menu.subtitle")}</div>
          </div>
          <VersionBadge />
        </div>

        {screen === "menu" && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.15fr_0.85fr]">
            <div className="cs-panel rounded-md p-5">
              <div className="mono mb-3 flex flex-wrap gap-1 text-[11px] tracking-widest">
                {(
                  [
                    ["brief", L("menu.tabBrief")],
                    ["maps", L("menu.tabMaps", { n: MAPS.length })],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    onClick={() => setTab(id)}
                    className={`rounded px-2.5 py-1 font-bold transition ${
                      tab === id ? "bg-amber-500 text-black" : "bg-white/8 text-white/60 hover:bg-white/15"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {tab === "maps" && (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {MAPS.map((m) => {
                    const active = m.id === mapId;
                    return (
                      <button
                        key={m.id}
                        onClick={() => onMap(m.id)}
                        className={`flex flex-col gap-2 rounded border p-3 text-left transition ${
                          active
                            ? "border-amber-400/70 bg-amber-500/12"
                            : "border-white/10 bg-white/[0.03] hover:bg-white/[0.07]"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="mono text-[13px] font-bold tracking-wide text-white">
                            {mapName(m, lang)}
                          </span>
                          <span className="flex gap-1">
                            {m.swatch.map((c) => (
                              <span
                                key={c}
                                className="h-3 w-3 rounded-sm ring-1 ring-black/40"
                                style={{ background: c }}
                              />
                            ))}
                          </span>
                        </div>
                        <span className="text-[11px] leading-relaxed text-white/55">{mapBlurb(m, lang)}</span>
                        <span className="mono text-[10px] tracking-widest text-white/35">
                          {L("menu.mapSize", { n: m.size * 2 })}
                          {active && <span className="ml-2 text-amber-300">{L("menu.selected")}</span>}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {tab === "brief" && (
                <>
                  <p className="mb-3 text-[13px] leading-relaxed text-white/70">{L("menu.brief1")}</p>
                  <div className="mb-3 grid grid-cols-1 gap-1.5 text-[12px] text-white/70 sm:grid-cols-2">
                    {KEYBINDS.map(([k, v]) => (
                      <div key={k} className="flex items-center gap-2">
                        <span className="mono rounded bg-white/10 px-1.5 py-0.5 text-[11px] font-bold text-amber-200">
                          {k}
                        </span>
                        <span className="text-white/60">{L(v)}</span>
                      </div>
                    ))}
                  </div>
                  <p className="mb-3 text-[12px] leading-relaxed text-white/55">{L("menu.brief2")}</p>
                  <div className="mono rounded border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-100/85">
                    {L("menu.botNote")}
                  </div>
                </>
              )}
            </div>

            <div className="cs-panel rounded-md p-5">
              <h2 className="mono mb-2 text-[15px] tracking-widest text-amber-300">{L("menu.playerName")}</h2>
              <input
                value={playerName}
                onChange={(e) => onName(e.target.value.slice(0, 16))}
                placeholder={L("menu.namePlaceholder")}
                className="mono mb-3 w-full rounded border border-white/15 bg-black/40 px-3 py-2 text-[13px] tracking-wide text-white outline-none focus:border-amber-400/70"
              />
              <h2 className="mono mb-2 text-[15px] tracking-widest text-amber-300">{L("menu.teamMap")}</h2>
              <div className="mb-3 grid grid-cols-2 gap-2">
                {(
                  [
                    ["ct", L("menu.ct"), L("menu.ctDesc")],
                    ["t", L("menu.t"), L("menu.tDesc")],
                  ] as const
                ).map(([id, label, desc]) => (
                  <button
                    key={id}
                    onClick={() => onTeam(id as Team)}
                    className={`rounded border px-2 py-2 text-left transition ${
                      team === id
                        ? id === "ct"
                          ? "border-sky-400/70 bg-sky-500/15"
                          : "border-amber-400/70 bg-amber-500/15"
                        : "border-white/10 bg-white/[0.03] hover:bg-white/[0.08]"
                    }`}
                  >
                    <div
                      className={`mono text-[12px] font-black tracking-wide ${
                        team === id ? (id === "ct" ? "text-sky-200" : "text-amber-200") : "text-white/70"
                      }`}
                    >
                      {label}
                    </div>
                    <div className="text-[10px] leading-tight text-white/50">{desc}</div>
                  </button>
                ))}
              </div>
              <div className="mono mb-4 flex items-center gap-2 rounded border border-white/10 bg-black/30 px-3 py-2 text-[11px]">
                <span className="flex gap-1">
                  {activeMap.swatch.map((c) => (
                    <span key={c} className="h-3 w-3 rounded-sm ring-1 ring-black/40" style={{ background: c }} />
                  ))}
                </span>
                <span className="font-bold text-white/85">{activeMap.name}</span>
                <button
                  onClick={() => setTab("maps")}
                  className="ml-auto rounded bg-white/10 px-2 py-[2px] tracking-widest text-white/60 hover:bg-white/20"
                >
                  {L("menu.change")}
                </button>
              </div>

              <div className="mb-2 flex items-center justify-between">
                <h2 className="mono text-[15px] tracking-widest text-amber-300">{L("menu.settings")}</h2>
                <span className="mono text-[10px] tracking-widest text-white/35">{L("menu.autoSaved")}</span>
              </div>
              <div className="mono mb-3 flex gap-1 text-[11px] tracking-widest">
                {(
                  [
                    ["game", L("menu.tabGame")],
                    ["graphics", L("menu.tabGraphics")],
                    ["xhair", L("menu.tabXhair")],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    onClick={() => setTabSettings(id)}
                    className={`flex-1 rounded px-2 py-1 font-bold transition ${
                      tabSettings === id ? "bg-amber-500 text-black" : "bg-white/8 text-white/60 hover:bg-white/15"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {tabSettings === "game" && (
                <div className="mb-4 space-y-4">
                  <Slider
                    label={L("menu.sens")}
                    value={settings.sensitivity}
                    min={0.2}
                    max={3}
                    step={0.05}
                    display={settings.sensitivity.toFixed(2)}
                    onChange={(v) => onSettings({ ...settings, sensitivity: v })}
                  />
                  <Slider
                    label={L("menu.volume")}
                    value={settings.volume}
                    min={0}
                    max={1}
                    step={0.05}
                    display={`${Math.round(settings.volume * 100)}%`}
                    onChange={(v) => onSettings({ ...settings, volume: v })}
                  />
                  <Toggle
                    label={L("menu.invertY")}
                    on={settings.invertY}
                    onChange={(v) => onSettings({ ...settings, invertY: v })}
                  />
                  <div>
                    <div className="mono mb-1 text-[11px] tracking-widest text-white/60">{L("menu.botDiff")}</div>
                    <div className="grid grid-cols-4 gap-1">
                      {DIFFS.map((d) => (
                        <button
                          key={d.key}
                          onClick={() => onSettings({ ...settings, difficulty: d.v })}
                          className={`mono rounded px-2 py-1.5 text-[11px] font-bold transition ${
                            Math.abs(settings.difficulty - d.v) < 0.01
                              ? "bg-amber-500 text-black"
                              : "bg-white/8 text-white/60 hover:bg-white/15"
                          }`}
                        >
                          {L(d.key)}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {tabSettings === "graphics" && (
                <div className="mb-4 space-y-4">
                  <div>
                    <div className="mono mb-1 text-[11px] tracking-widest text-white/60">{L("menu.qual")}</div>
                    <div className="grid grid-cols-4 gap-1">
                      {(["low", "medium", "high", "ultra"] as GraphicsPreset[]).map((q) => (
                        <button
                          key={q}
                          onClick={() => onSettings(applyPreset(settings, q))}
                          className={`mono rounded px-2 py-1.5 text-[11px] font-bold transition ${
                            settings.graphics === q
                              ? q === "ultra"
                                ? "bg-gradient-to-r from-amber-400 to-rose-400 text-black"
                                : "bg-amber-500 text-black"
                              : "bg-white/8 text-white/60 hover:bg-white/15"
                          }`}
                        >
                          {L(GRAPHICS_PRESETS[q].labelKey)}
                        </button>
                      ))}
                    </div>
                  </div>
                  <Toggle
                    label={L("menu.bloom")}
                    on={settings.bloom}
                    onChange={(v) => onSettings({ ...settings, bloom: v })}
                  />
                  <div className="mono rounded border border-white/10 bg-black/30 px-3 py-2 text-[10px] leading-relaxed text-white/45">
                    {L("menu.presetNote")}
                  </div>
                  <Slider
                    label={L("menu.fov")}
                    value={settings.fov}
                    min={70}
                    max={110}
                    step={1}
                    display={`${settings.fov}°`}
                    onChange={(v) => onSettings({ ...settings, fov: v })}
                  />
                  <Slider
                    label={L("menu.brightness")}
                    value={settings.brightness}
                    min={0.7}
                    max={1.8}
                    step={0.05}
                    display={settings.brightness.toFixed(2)}
                    onChange={(v) => onSettings({ ...settings, brightness: v })}
                  />
                  <Slider
                    label={L("menu.renderScale")}
                    value={settings.renderScale}
                    min={0.6}
                    max={1.5}
                    step={0.05}
                    display={`${Math.round(settings.renderScale * 100)}%`}
                    onChange={(v) => onSettings({ ...settings, renderScale: v })}
                  />
                  <Toggle
                    label={L("menu.shadows")}
                    on={settings.shadows}
                    onChange={(v) => onSettings({ ...settings, shadows: v })}
                  />
                  <div>
                    <div className="mono mb-1 text-[11px] tracking-widest text-white/60">{L("menu.shadowQ")}</div>
                    <div className="grid grid-cols-2 gap-1">
                      {(
                        [
                          ["low", L("menu.shadowLow")],
                          ["high", L("menu.shadowHigh")],
                        ] as const
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          onClick={() => onSettings({ ...settings, shadowQuality: id })}
                          className={`mono rounded px-2 py-1.5 text-[11px] font-bold transition ${
                            settings.shadowQuality === id
                              ? "bg-amber-500 text-black"
                              : "bg-white/8 text-white/60 hover:bg-white/15"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="mono rounded border border-white/10 bg-black/30 px-3 py-2 text-[10px] leading-relaxed text-white/45">
                    {L("menu.graphicsNote")}
                  </div>
                </div>
              )}

              {tabSettings === "xhair" && (
                <div className="mb-4 space-y-3">
                  <div className="flex items-center gap-3 rounded border border-white/10 bg-black/40 px-3 py-2">
                    <svg width="64" height="64" viewBox="-32 -32 64 64" className="shrink-0">
                      {settings.crosshair.outline && (
                        <g fill="none" stroke="#000" strokeLinecap="square" opacity="0.8" strokeWidth={settings.crosshair.thickness + 2}>
                          {!settings.crosshair.tStyle && <line x1="0" y1={-settings.crosshair.gap} x2="0" y2={-(settings.crosshair.gap + settings.crosshair.length)} />}
                          <line x1="0" y1={settings.crosshair.gap} x2="0" y2={settings.crosshair.gap + settings.crosshair.length} />
                          <line x1={-settings.crosshair.gap} y1="0" x2={-(settings.crosshair.gap + settings.crosshair.length)} y2="0" />
                          <line x1={settings.crosshair.gap} y1="0" x2={settings.crosshair.gap + settings.crosshair.length} y2="0" />
                        </g>
                      )}
                      <g stroke={settings.crosshair.color} strokeLinecap="square" strokeWidth={settings.crosshair.thickness}>
                        {!settings.crosshair.tStyle && <line x1="0" y1={-settings.crosshair.gap} x2="0" y2={-(settings.crosshair.gap + settings.crosshair.length)} />}
                        <line x1="0" y1={settings.crosshair.gap} x2="0" y2={settings.crosshair.gap + settings.crosshair.length} />
                        <line x1={-settings.crosshair.gap} y1="0" x2={-(settings.crosshair.gap + settings.crosshair.length)} y2="0" />
                        <line x1={settings.crosshair.gap} y1="0" x2={settings.crosshair.gap + settings.crosshair.length} y2="0" />
                      </g>
                      {settings.crosshair.dot && <circle cx="0" cy="0" r={Math.max(1, settings.crosshair.thickness * 0.45)} fill={settings.crosshair.color} />}
                    </svg>
                    <div className="mono text-[10px] leading-relaxed text-white/50">
                      CANLI ÖNİZLEME — 8 ayar: nokta, orta boşluk, kalınlık, uzunluk, renk, dış çizgi, stil ve dinamik
                      sapma.
                    </div>
                  </div>
                  <Toggle
                    label={L("menu.dot")}
                    on={settings.crosshair.dot}
                    onChange={(v) => onSettings({ ...settings, crosshair: { ...settings.crosshair, dot: v } })}
                  />
                  <Slider
                    label={L("menu.gap")}
                    value={settings.crosshair.gap}
                    min={0}
                    max={16}
                    step={1}
                    display={`${settings.crosshair.gap} px`}
                    onChange={(v) => onSettings({ ...settings, crosshair: { ...settings.crosshair, gap: v } })}
                  />
                  <Slider
                    label={L("menu.thick")}
                    value={settings.crosshair.thickness}
                    min={1}
                    max={5}
                    step={0.2}
                    display={settings.crosshair.thickness.toFixed(1)}
                    onChange={(v) => onSettings({ ...settings, crosshair: { ...settings.crosshair, thickness: v } })}
                  />
                  <Slider
                    label={L("menu.len")}
                    value={settings.crosshair.length}
                    min={2}
                    max={18}
                    step={1}
                    display={`${settings.crosshair.length} px`}
                    onChange={(v) => onSettings({ ...settings, crosshair: { ...settings.crosshair, length: v } })}
                  />
                  <div>
                    <div className="mono mb-1 text-[11px] tracking-widest text-white/60">{L("menu.color")}</div>
                    <div className="flex gap-2">
                      {CROSSHAIR_COLORS.map((c) => (
                        <button
                          key={c}
                          onClick={() => onSettings({ ...settings, crosshair: { ...settings.crosshair, color: c } })}
                          className={`h-7 w-7 rounded border-2 transition ${
                            settings.crosshair.color === c ? "border-white" : "border-transparent"
                          }`}
                          style={{ background: c }}
                        />
                      ))}
                    </div>
                  </div>
                  <Toggle
                    label={L("menu.outline")}
                    on={settings.crosshair.outline}
                    onChange={(v) => onSettings({ ...settings, crosshair: { ...settings.crosshair, outline: v } })}
                  />
                  <Toggle
                    label={L("menu.tStyle")}
                    on={settings.crosshair.tStyle}
                    onChange={(v) => onSettings({ ...settings, crosshair: { ...settings.crosshair, tStyle: v } })}
                  />
                  <Toggle
                    label={L("menu.dynamic")}
                    on={settings.crosshair.dynamic}
                    onChange={(v) => onSettings({ ...settings, crosshair: { ...settings.crosshair, dynamic: v } })}
                  />
                  <button
                    onClick={() => onSettings({ ...settings, crosshair: { ...DEFAULT_SETTINGS.crosshair } })}
                    className="mono w-full rounded bg-white/8 py-1.5 text-[11px] tracking-widest text-white/60 hover:bg-white/15"
                  >
                    {L("menu.resetXhair")}
                  </button>
                </div>
              )}
              <button
                onClick={onStart}
                className="mono w-full rounded bg-amber-500 py-3 text-[16px] font-black tracking-widest text-black transition hover:bg-amber-400"
              >
                {L("menu.start")}
              </button>
              <div className="mono mt-2 text-center text-[10px] tracking-wider text-white/35">
                {L("menu.lockNote")}
              </div>
            </div>
          </div>
        )}

        {screen === "paused" && (
          <div className="mx-auto w-full max-w-[540px]">
            <div className="cs-panel rounded-md p-6">
              <div className="mono flex items-center justify-between">
                <h2 className="text-[26px] font-black tracking-widest text-white">{L("paused.title")}</h2>
                <span className="text-[10px] tracking-widest text-white/40">
                  v{VERSION} {BUILD_STAGE}
                </span>
              </div>
              <div className="mono mb-4 text-[12px] tracking-wide text-white/50">
                {L("paused.roundScore", { n: hud?.roundNumber ?? 1, ct: hud?.scoreCT ?? 0, t: hud?.scoreT ?? 0 })}
              </div>
              <div className="mb-5 space-y-4">
                <Slider
                  label={L("menu.sens")}
                  value={settings.sensitivity}
                  min={0.2}
                  max={3}
                  step={0.05}
                  display={settings.sensitivity.toFixed(2)}
                  onChange={(v) => onSettings({ ...settings, sensitivity: v })}
                />
                <Slider
                  label={L("menu.volume")}
                  value={settings.volume}
                  min={0}
                  max={1}
                  step={0.05}
                  display={`${Math.round(settings.volume * 100)}%`}
                  onChange={(v) => onSettings({ ...settings, volume: v })}
                />
                <Slider
                  label={L("menu.fov")}
                  value={settings.fov}
                  min={70}
                  max={110}
                  step={1}
                  display={`${settings.fov}°`}
                  onChange={(v) => onSettings({ ...settings, fov: v })}
                />
                <Slider
                  label={L("menu.brightness")}
                  value={settings.brightness}
                  min={0.7}
                  max={1.8}
                  step={0.05}
                  display={settings.brightness.toFixed(2)}
                  onChange={(v) => onSettings({ ...settings, brightness: v })}
                />
                <Toggle
                  label={L("menu.shadows")}
                  on={settings.shadows}
                  onChange={(v) => onSettings({ ...settings, shadows: v })}
                />
                <div className="mono text-[10px] leading-relaxed text-white/40">{L("paused.note")}</div>
              </div>
              <div className="flex flex-col gap-2">
                <button
                  onClick={onResume}
                  className="mono rounded bg-amber-500 py-2.5 text-[14px] font-black tracking-widest text-black hover:bg-amber-400"
                >
                  {L("paused.resume")}
                </button>
                <button
                  onClick={onRestart}
                  className="mono rounded bg-white/10 py-2.5 text-[13px] font-bold tracking-widest text-white/80 hover:bg-white/20"
                >
                  {L("paused.restart")}
                </button>
                <button
                  onClick={onMenu}
                  className="mono rounded bg-white/5 py-2 text-[12px] tracking-widest text-white/60 hover:bg-white/15"
                >
                  {L("paused.menu")}
                </button>
              </div>
            </div>
          </div>
        )}

        {screen === "gameover" && (
          <div className="mx-auto w-full max-w-[640px]">
            <div className="cs-panel rounded-md p-6 text-center">
              <div className="mono text-[12px] tracking-[0.3em] text-white/50">{L("over.result")}</div>
              <h2
                className={`mono text-[40px] font-black tracking-widest ${
                  won ? "text-emerald-400" : "text-red-500"
                }`}
              >
                {won ? L("over.victory") : L("over.defeat")}
              </h2>
              <div className="mono mb-5 text-[15px] text-white/70">
                CT <span className="font-bold text-sky-300">{hud?.scoreCT ?? 0}</span> — {hud?.scoreT ?? 0}{" "}
                <span className="font-bold text-amber-300">T</span>
              </div>
              <div className="mono mb-6 grid grid-cols-2 gap-2 text-[13px] md:grid-cols-4">
                {[
                  [L("over.kills"), hud?.kills ?? 0],
                  [L("over.deaths"), hud?.deaths ?? 0],
                  [L("over.hs"), hud?.headshots ?? 0],
                  [L("over.acc"), `${accuracy}%`],
                ].map(([label, value]) => (
                  <div key={String(label)} className="rounded border border-white/10 bg-white/5 px-3 py-2">
                    <div className="text-[10px] tracking-widest text-white/45">{label}</div>
                    <div className="text-[20px] font-bold text-white">{value}</div>
                  </div>
                ))}
              </div>
              <div className="flex flex-col gap-2">
                <button
                  onClick={onRestart}
                  className="mono rounded bg-amber-500 py-2.5 text-[14px] font-black tracking-widest text-black hover:bg-amber-400"
                >
                  {L("over.newMatch")}
                </button>
                <button
                  onClick={onMenu}
                  className="mono rounded bg-white/10 py-2.5 text-[12px] tracking-widest text-white/70 hover:bg-white/20"
                >
                  {L("paused.menu")}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
