import { useCallback, useEffect, useRef, useState } from "react";
import type { Team } from "../game/types";
import { NetSession, shortId, type ServerInfo, type Snapshot } from "../net/session";
import { isCloudRelayConfigured, resolveRelayUrl } from "../net/config";
import { MAPS, mapName } from "../game/world";
import { t, type Lang } from "../i18n";
import Toggle from "./Toggle";

interface Props {
  lang: Lang;
  playerName: string;
  onName: (n: string) => void;
  mapId: string;
  team: Team;
  /** called once a session is ready (hosted or joined) */
  onStart: (net: NetSession) => void;
  onBack: () => void;
  /** keep the app-level team in sync when the player picks a side */
  onTeam: (t: Team) => void;
}

type Tab = "browse" | "host" | "direct" | "private";

export default function MultiplayerMenu({ lang, playerName, onName, mapId, team, onStart, onBack, onTeam }: Props) {
  const [side, setSide] = useState<Team>(team);
  const pickSide = (t: Team) => {
    setSide(t);
    onTeam(t);
    beginBrowserRef.current?.("", useRelay && relayUrl ? relayUrl : "");
  };
  const L = (k: string, v?: Record<string, string | number>) => t(lang, k, v);
  const [tab, setTab] = useState<Tab>("browse");
  const [servers, setServers] = useState<ServerInfo[]>([]);
  const [status, setStatus] = useState<string>(L("mp.searching"));
  const [roomName, setRoomName] = useState<string>(`${playerName}'s server`);
  const [pass, setPass] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  // a relay compiled into the build turns the menu into CS-style cloud mode:
  // connected on open, lobby list filled by real players, nothing to type
  const [relayUrl, setRelayUrl] = useState(() => resolveRelayUrl());
  const [cloudMode] = useState(() => isCloudRelayConfigured());
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [joinCode, setJoinCode] = useState("");
  const [useRelay, setUseRelay] = useState(() => isCloudRelayConfigured());
  const [hostMap, setHostMap] = useState<string>(mapId);
  const [maxPlayers, setMaxPlayers] = useState<number>(6);
  const [relayState, setRelayState] = useState<"off" | "connecting" | "open" | "closed">("off");
  const [relayInfo, setRelayInfo] = useState<string>("");
  // ---- direct P2P (no relay): invite / reply codes ----
  const [invite, setInvite] = useState("");
  const [replyIn, setReplyIn] = useState("");
  const [replyOut, setReplyOut] = useState("");
  const [peerStage, setPeerStage] = useState<"idle" | "creating" | "invite-ready" | "connecting" | "connected" | "closed">("idle");
  const [peerMsg, setPeerMsg] = useState("");
  const [role, setRole] = useState<"host" | "client" | null>(null);
  const direct = useRef<NetSession | null>(null);
  const browser = useRef<NetSession | null>(null);
  const beginBrowserRef = useRef<((code: string, relay: string) => void) | null>(null);
  const active = useRef<NetSession | null>(null);

  // ---- public browser: discover rooms that are announcing themselves ----
  const beginBrowser = useCallback(
    (code: string, relay: string) => {
      browser.current?.close();
      const net = new NetSession("client", {
        name: playerName,
        mapId,
        team: side,
        roomName: "",
        isPrivate: !!code,
        code: code || undefined,
        relayUrl: relay || undefined,
        maxPlayers: 10,
      });
      net.cb.onServerList = (list) => {
        setServers(list);
        setStatus(list.length ? L("mp.found", { n: list.length }) : L("mp.searching"));
      };
      net.cb.onJoinAccepted = (snap: Snapshot | null) => {
        void snap;
        active.current = net;
        onStart(net);
      };
      net.cb.onJoinDenied = (reason) => setStatus(L("mp.denied", { reason }));
      net.cb.onLog = (line) => setStatus(line);
      net.cb.onRelay = (open, url) => {
        setRelayState(open ? "open" : "closed");
        setRelayInfo(url);
      };
      if (relay) setRelayState("connecting");
      browser.current = net;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [playerName, mapId, side, lang],
  );
  beginBrowserRef.current = beginBrowser;

  useEffect(() => {
    // cloud mode: talk to the configured relay immediately so the lobby browser
    // is populated with real servers the moment the screen opens
    beginBrowser("", resolveRelayUrl());
    return () => {
      browser.current?.close("browser closed");
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstRefresh()]);

  const join = (roomId: string, code = "") => {
    setStatus(L("mp.joining"));
    browser.current?.joinRoom(roomId, code);
  };

  const quickPlay = () => {
    setStatus(L("mp.joining"));
    if (!browser.current?.joinPublic()) setStatus(L("mp.noServers"));
  };

  const host = () => {
    browser.current?.close();
    const net = new NetSession("host", {
      name: playerName,
      mapId: hostMap, // the host picks the map for the server
      team: side,
      roomName: isPrivate ? `${roomName} 🔒` : roomName || `${playerName}'s server`,
      isPrivate,
      code: isPrivate ? pass || shortId() : undefined,
      relayUrl: useRelay && relayUrl ? relayUrl : undefined,
      maxPlayers,
    });
    net.cb.onLog = (line) => setStatus(line);
    net.cb.onRelay = (open, url) => {
      setRelayState(open ? "open" : "closed");
      setRelayInfo(url);
    };
    if (useRelay && relayUrl) setRelayState("connecting");
    net.announce();
    active.current = net;
    onStart(net);
  };

  // changing the relay URL re-creates the browser session with it
  useEffect(() => {
    if (!useRelay || !relayUrl) return;
    const id = window.setTimeout(() => beginBrowserRef.current?.("", relayUrl), 400);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [relayUrl, useRelay]);

  const joinByCode = () => {
    setStatus(L("mp.searchingPrivate"));
    beginBrowser(joinCode.trim(), useRelay ? relayUrl : "");
    window.setTimeout(() => {
      const found = [...(browser.current?.servers.values() ?? [])][0];
      if (found) browser.current?.joinRoom(found.info.roomId, joinCode.trim());
      else setStatus(L("mp.privateNotFound"));
    }, 1200);
  };

  return (
    <div className="mx-auto w-full max-w-[860px]">
      <div className="cs-panel rounded-md p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="mono text-[26px] font-black tracking-widest text-white">{L("mp.title")}</h2>
            <div className="mono text-[11px] tracking-widest text-white/45">{L("mp.subtitle")}</div>
          </div>
          <button
            onClick={onBack}
            className="mono rounded bg-white/10 px-3 py-1.5 text-[11px] font-bold tracking-widest text-white/70 hover:bg-white/20"
          >
            ← {L("mp.back")}
          </button>
        </div>

        {/* ---- transport status: makes "why can't we see each other?" obvious ---- */}
        <div className="mono mb-3 flex flex-wrap items-center gap-2 rounded border border-white/10 bg-black/30 px-3 py-2 text-[10px] tracking-wide">
          <span className="rounded bg-white/10 px-1.5 py-[1px] font-black text-white/70">
            {useRelay && relayUrl ? (cloudMode ? "CLOUD RELAY" : "WEBSOCKET RELAY") : "LOCAL (SAME BROWSER)"}
          </span>
          {useRelay && relayUrl ? (
            <>
              <span
                className={`rounded px-1.5 py-[1px] font-black ${
                  relayState === "open"
                    ? "bg-emerald-500 text-black"
                    : relayState === "connecting"
                      ? "bg-amber-500 text-black"
                      : "bg-rose-500 text-black"
                }`}
              >
                {relayState === "open" ? "CONNECTED" : relayState === "connecting" ? "CONNECTING…" : "NOT CONNECTED"}
              </span>
              <span className="truncate text-white/50">{relayInfo || relayUrl}</span>
            </>
          ) : (
            <span className="text-white/45">{L("mp.localNote")}</span>
          )}
          <button
            onClick={() => setShowAdvanced((v) => !v)}
            className="ml-auto rounded bg-white/10 px-2 py-[1px] tracking-widest text-white/50 hover:bg-white/20"
          >
            {showAdvanced ? L("mp.hideAdvanced") : L("mp.advanced")}
          </button>
        </div>

        {showAdvanced && (
          <div className="mono mb-3 flex flex-wrap items-center gap-2 rounded border border-white/10 bg-black/25 px-3 py-2 text-[10px]">
            <span className="text-white/50">{L("mp.relayUrl")}</span>
            <input
              value={relayUrl}
              onChange={(e) => setRelayUrl(e.target.value)}
              placeholder="wss://your-relay.example.com"
              className="min-w-[240px] flex-1 rounded border border-white/15 bg-black/40 px-2 py-1 text-[10px] text-white outline-none focus:border-amber-400/70"
            />
            <Toggle
              label={L("mp.useRelay")}
              on={useRelay}
              onChange={(v: boolean) => {
                setUseRelay(v);
                window.setTimeout(() => beginBrowserRef.current?.("", v ? relayUrl : ""), 30);
              }}
            />
          </div>
        )}

        {/* ---- side selection: asked before the match starts ---- */}
        <div className="mb-3 rounded border border-amber-400/30 bg-amber-500/[0.07] p-3">
          <div className="mono mb-2 flex items-center justify-between text-[11px] tracking-widest text-white/60">
            <span>{L("mp.teamTitle")}</span>
            <span className="rounded bg-rose-500/80 px-1.5 py-[1px] font-black text-black">{L("mp.pvpBadge")}</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                ["ct", L("menu.ct"), "sky"],
                ["t", L("menu.t"), "amber"],
              ] as const
            ).map(([id, label, tint]) => (
              <button
                key={id}
                onClick={() => pickSide(id as Team)}
                className={`mono rounded border px-3 py-2 text-left transition ${
                  side === id
                    ? tint === "sky"
                      ? "border-sky-400/70 bg-sky-500/20 text-sky-100"
                      : "border-amber-400/70 bg-amber-500/20 text-amber-100"
                    : "border-white/10 bg-white/[0.03] text-white/60 hover:bg-white/[0.08]"
                }`}
              >
                <div className="text-[13px] font-black tracking-wide">{label}</div>
                <div className="text-[10px] text-white/45">
                  {id === "ct" ? L("menu.ctDesc") : L("menu.tDesc")}
                </div>
              </button>
            ))}
          </div>
          <div className="mono mt-2 flex items-center justify-between text-[10px] leading-relaxed">
            <span className="text-white/40">{L("mp.teamNote")}</span>
            <span className="font-bold tracking-widest text-amber-200">
              {L("mp.joiningAs", { side: side === "ct" ? L("menu.ct") : L("menu.t") })}
            </span>
          </div>
        </div>

        <div className="mono mb-3 flex gap-1 text-[11px] tracking-widest">
          {(
            [
              ["browse", L("mp.tabBrowse")],
              ["host", L("mp.tabHost")],
              ["direct", L("mp.tabDirect")],
              ["private", L("mp.tabPrivate")],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id as Tab)}
              className={`flex-1 rounded px-2 py-1.5 font-bold transition ${
                tab === id ? "bg-amber-500 text-black" : "bg-white/8 text-white/60 hover:bg-white/15"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* ---------------- public browser ---------------- */}
        {tab === "browse" && (
          <div>
            {cloudMode && useRelay && (
              <div className="mono mb-2 rounded border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-[10px] leading-relaxed text-sky-100/85">
                {L("mp.cloudBanner")}
              </div>
            )}
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="mono text-[11px] tracking-widest text-white/55">{status}</span>
              {/* side switch right where you press JOIN */}
              <span className="mono flex items-center gap-1 text-[10px] tracking-widest text-white/45">
                {L("mp.joinAs")}
                {(["ct", "t"] as const).map((id) => (
                  <button
                    key={id}
                    onClick={() => pickSide(id)}
                    className={`rounded px-2 py-1 text-[11px] font-black tracking-widest transition ${
                      side === id
                        ? id === "ct"
                          ? "bg-sky-500 text-black"
                          : "bg-amber-500 text-black"
                        : "bg-white/10 text-white/60 hover:bg-white/20"
                    }`}
                  >
                    {id.toUpperCase()}
                  </button>
                ))}
              </span>
              <span className="flex gap-2">
                <button
                  onClick={() => beginBrowser("", "")}
                  className="mono rounded bg-white/10 px-2.5 py-1 text-[11px] tracking-widest text-white/70 hover:bg-white/20"
                >
                  ⟳ {L("mp.refresh")}
                </button>
                <button
                  onClick={quickPlay}
                  className="mono rounded bg-amber-500 px-3 py-1 text-[11px] font-bold tracking-widest text-black hover:bg-amber-400"
                >
                  ⚡ {L("mp.quickPlay")}
                </button>
              </span>
            </div>
            <div className="max-h-[300px] overflow-y-auto rounded border border-white/10 bg-black/30">
              {servers.length === 0 && (
                <div className="mono px-3 py-6 text-center text-[12px] text-white/40">
                  {L("mp.emptyList")}
                  <div className="mt-1 text-[11px] text-white/30">{L("mp.emptyHint")}</div>
                </div>
              )}
              {servers.map((s) => (
                <div
                  key={s.roomId}
                  className="mono flex items-center justify-between gap-3 border-b border-white/5 px-3 py-2 text-[12px] last:border-0 hover:bg-white/5"
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="flex items-center gap-2">
                      <span className={`rounded px-1.5 text-[10px] font-black ${s.isPrivate ? "bg-rose-500/80 text-black" : "bg-emerald-500/80 text-black"}`}>
                        {s.isPrivate ? "🔒 PRIVATE" : "🌍 PUBLIC"}
                      </span>
                      <span className="truncate font-bold text-white/90">{s.name}</span>
                    </span>
                    <span className="truncate text-[11px] text-white/45">
                      {(() => {
                        const def = MAPS.find((m) => m.id === s.mapId);
                        return def ? mapName(def, lang) : s.mapId;
                      })()} · {s.team === "ct" ? "CT" : "T"} · {s.players}/{s.maxPlayers} · {s.ping} ms
                    </span>
                  </span>
                  <button
                    onClick={() => join(s.roomId)}
                    disabled={s.isPrivate}
                    title={s.isPrivate ? L("mp.needCode") : L("mp.join")}
                    className={`mono rounded px-3 py-1 text-[11px] font-bold tracking-widest ${
                      s.isPrivate
                        ? "cursor-not-allowed bg-white/5 text-white/25"
                        : "bg-sky-500 text-black hover:bg-sky-400"
                    }`}
                  >
                    {L("mp.join")}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ---------------- host a server ---------------- */}
        {tab === "host" && (
          <div className="space-y-3">
            <label className="block">
              <span className="mono text-[11px] tracking-widest text-white/55">{L("mp.serverName")}</span>
              <input
                value={roomName}
                onChange={(e) => setRoomName(e.target.value.slice(0, 28))}
                className="mono mt-1 w-full rounded border border-white/15 bg-black/40 px-3 py-2 text-[13px] text-white outline-none focus:border-amber-400/70"
              />
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="mono text-[11px] tracking-widest text-white/55">{L("mp.yourName")}</span>
                <input
                  value={playerName}
                  onChange={(e) => onName(e.target.value.slice(0, 16))}
                  className="mono mt-1 w-full rounded border border-white/15 bg-black/40 px-3 py-2 text-[13px] text-white outline-none focus:border-amber-400/70"
                />
              </label>
              <label className="block">
                <span className="mono text-[11px] tracking-widest text-white/55">{L("mp.roomPassword")}</span>
                <input
                  value={pass}
                  onChange={(e) => setPass(e.target.value.slice(0, 18))}
                  placeholder={L("mp.optional")}
                  className="mono mt-1 w-full rounded border border-white/15 bg-black/40 px-3 py-2 text-[13px] text-white outline-none focus:border-amber-400/70"
                />
              </label>
            </div>
            <Toggle
              label={L("mp.privateToggle")}
              on={isPrivate}
              onChange={(v) => setIsPrivate(v)}
            />
            {/* ---- map choice for the server ---- */}
            <div>
              <div className="mono mb-1 text-[11px] tracking-widest text-white/55">{L("mp.hostMap")}</div>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {MAPS.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => setHostMap(m.id)}
                    className={`mono flex items-center gap-1.5 rounded border px-2 py-1.5 text-left text-[11px] transition ${
                      hostMap === m.id
                        ? "border-amber-400/70 bg-amber-500/15 text-amber-100"
                        : "border-white/10 bg-white/[0.03] text-white/60 hover:bg-white/[0.08]"
                    }`}
                  >
                    <span className="flex gap-[2px]">
                      {m.swatch.map((c) => (
                        <span key={c} className="h-2.5 w-2.5 rounded-sm ring-1 ring-black/40" style={{ background: c }} />
                      ))}
                    </span>
                    {mapName(m, lang)}
                  </button>
                ))}
              </div>
            </div>

            {/* ---- player limit ---- */}
            <div>
              <div className="mono mb-1 flex items-center justify-between text-[11px] tracking-widest text-white/55">
                <span>{L("mp.maxPlayers")}</span>
                <span className="text-amber-300">{maxPlayers} / 10</span>
              </div>
              <div className="flex gap-1">
                {Array.from({ length: 9 }, (_, i) => i + 2).map((n) => (
                  <button
                    key={n}
                    onClick={() => setMaxPlayers(n)}
                    className={`mono flex-1 rounded py-1.5 text-[11px] font-bold transition ${
                      maxPlayers === n ? "bg-amber-500 text-black" : "bg-white/8 text-white/60 hover:bg-white/15"
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            <Toggle
              label={cloudMode ? L("mp.cloudRelayOn") : L("mp.useRelay")}
              on={useRelay}
              onChange={(v: boolean) => {
                setUseRelay(v);
                if (v && !relayUrl) setRelayUrl("ws://localhost:8787");
                // re-create the browser session so the relay is actually used
                window.setTimeout(() => beginBrowserRef.current?.("", v ? relayUrl || "ws://localhost:8787" : ""), 30);
              }}
            />
            <div className="mono rounded border border-white/10 bg-black/30 px-3 py-2 text-[10px] leading-relaxed text-white/50">
              {L("mp.relayHelp")}
            </div>
            {useRelay && (
              <label className="block">
                <span className="mono text-[11px] tracking-widest text-white/55">{L("mp.relayUrl")}</span>
                <input
                  value={relayUrl}
                  onChange={(e) => setRelayUrl(e.target.value)}
                  placeholder="wss://…"
                  className="mono mt-1 w-full rounded border border-white/15 bg-black/40 px-3 py-2 text-[13px] text-white outline-none focus:border-amber-400/70"
                />
              </label>
            )}
            <div className="mono rounded border border-white/10 bg-black/30 px-3 py-2 text-[10px] leading-relaxed text-white/45">
              {L("mp.hostNote")}
            </div>
            <button
              onClick={host}
              className="mono w-full rounded bg-amber-500 py-3 text-[15px] font-black tracking-widest text-black hover:bg-amber-400"
            >
              ▶ {L("mp.host")}
            </button>
          </div>
        )}

        {/* ---------------- direct P2P (no server at all) ---------------- */}
        {tab === "direct" && (
          <div className="space-y-3">
            <div className="mono rounded border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[11px] leading-relaxed text-emerald-100/90">
              {L("mp.directNote")}
            </div>

            <div className="mono flex items-center gap-2 text-[11px] tracking-widest">
              <span className="text-white/50">{L("mp.directStatus")}</span>
              <span
                className={`rounded px-1.5 py-[1px] font-black ${
                  peerStage === "connected"
                    ? "bg-emerald-500 text-black"
                    : peerStage === "closed"
                      ? "bg-rose-500 text-black"
                      : "bg-amber-500 text-black"
                }`}
              >
                {L(`mp.stage_${peerStage}`)}
              </span>
              {peerMsg && <span className="truncate text-white/45">{peerMsg}</span>}
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {/* ---- host column ---- */}
              <div className="rounded border border-white/12 bg-black/25 p-3">
                <div className="mono mb-2 text-[12px] font-bold tracking-widest text-amber-300">
                  1 · {L("mp.directHost")}
                </div>
                <button
                  onClick={async () => {
                    setRole("host");
                    setPeerStage("creating");
                    setPeerMsg(L("mp.creatingInvite"));
                    const net = new NetSession("host", {
                      name: playerName,
                      mapId: hostMap,
                      team: side,
                      roomName: `${playerName}'s direct match`,
                      isPrivate: false,
                      maxPlayers,
                    });
                    net.onP2P = (stage, detail) => {
                      setPeerStage(stage === "invite-ready" ? "invite-ready" : stage);
                      if (detail) setPeerMsg(detail);
                    };
                    net.cb.onLog = (l) => setPeerMsg(l);
                    direct.current = net;
                    try {
                      const code = await net.createInvite();
                      setInvite(code);
                      setPeerMsg(L("mp.shareInvite"));
                    } catch (e) {
                      setPeerStage("closed");
                      setPeerMsg((e as Error).message);
                    }
                  }}
                  className="mono w-full rounded bg-amber-500 py-2 text-[12px] font-black tracking-widest text-black hover:bg-amber-400"
                >
                  {L("mp.createInvite")}
                </button>

                <label className="mono mt-2 block text-[10px] tracking-widest text-white/50">
                  {L("mp.inviteCode")}
                </label>
                <textarea
                  value={invite}
                  readOnly
                  rows={3}
                  placeholder={L("mp.invitePlaceholder")}
                  className="mono mt-1 w-full resize-none rounded border border-white/15 bg-black/50 px-2 py-1.5 text-[10px] leading-snug text-white/85"
                />
                <button
                  onClick={() => navigator.clipboard?.writeText(invite)}
                  disabled={!invite}
                  className="mono mt-1 w-full rounded bg-white/10 py-1.5 text-[11px] tracking-widest text-white/70 hover:bg-white/20 disabled:opacity-40"
                >
                  ⧉ {L("mp.copy")}
                </button>

                <label className="mono mt-3 block text-[10px] tracking-widest text-white/50">
                  {L("mp.pasteReply")}
                </label>
                <textarea
                  value={replyIn}
                  onChange={(e) => setReplyIn(e.target.value)}
                  rows={3}
                  placeholder={L("mp.replyPlaceholder")}
                  className="mono mt-1 w-full resize-none rounded border border-white/15 bg-black/40 px-2 py-1.5 text-[10px] leading-snug text-white outline-none focus:border-amber-400/70"
                />
                <button
                  onClick={async () => {
                    try {
                      await direct.current?.acceptReply(replyIn);
                      direct.current?.sendJoinRequest("");
                      setPeerMsg(L("mp.finishing"));
                    } catch (e) {
                      setPeerMsg((e as Error).message);
                    }
                  }}
                  disabled={!replyIn.trim()}
                  className="mono mt-1 w-full rounded bg-sky-500 py-2 text-[12px] font-black tracking-widest text-black hover:bg-sky-400 disabled:opacity-40"
                >
                  {L("mp.acceptReply")}
                </button>
                {peerStage === "connected" && role === "host" && (
                  <button
                    onClick={() => direct.current && onStart(direct.current)}
                    className="mono mt-2 w-full rounded bg-emerald-500 py-2 text-[13px] font-black tracking-widest text-black hover:bg-emerald-400"
                  >
                    ▶ {L("mp.startDirect")}
                  </button>
                )}
              </div>

              {/* ---- friend column ---- */}
              <div className="rounded border border-white/12 bg-black/25 p-3">
                <div className="mono mb-2 text-[12px] font-bold tracking-widest text-sky-300">
                  2 · {L("mp.directFriend")}
                </div>
                <label className="mono block text-[10px] tracking-widest text-white/50">{L("mp.pasteInvite")}</label>
                <textarea
                  value={replyIn}
                  onChange={(e) => setReplyIn(e.target.value)}
                  rows={4}
                  placeholder={L("mp.invitePlaceholder")}
                  className="mono mt-1 w-full resize-none rounded border border-white/15 bg-black/40 px-2 py-1.5 text-[10px] leading-snug text-white outline-none focus:border-sky-400/70"
                />
                <button
                  onClick={async () => {
                    if (!replyIn.trim()) return;
                    setRole("client");
                    setPeerStage("connecting");
                    setPeerMsg(L("mp.connecting"));
                    const net = new NetSession("client", {
                      name: playerName,
                      mapId,
                      team: side,
                      roomName: "",
                      isPrivate: false,
                      maxPlayers,
                    });
                    net.onP2P = (stage, detail) => {
                      setPeerStage(stage);
                      if (detail) setPeerMsg(detail);
                    };
                    net.cb.onLog = (l) => setPeerMsg(l);
                    net.cb.onJoinAccepted = () => {
                      setPeerStage("connected");
                      setPeerMsg(L("mp.directReady"));
                    };
                    net.cb.onJoinDenied = (r) => {
                      setPeerStage("closed");
                      setPeerMsg(r);
                    };
                    net.cb.onClosed = (r) => setPeerStage(r ? "closed" : "idle");
                    direct.current = net;
                    try {
                      const out = await net.acceptInvite(replyIn);
                      setReplyOut(out);
                      setPeerMsg(L("mp.sendReplyBack"));
                    } catch (e) {
                      setPeerStage("closed");
                      setPeerMsg((e as Error).message);
                    }
                  }}
                  className="mono mt-1 w-full rounded bg-sky-500 py-2 text-[12px] font-black tracking-widest text-black hover:bg-sky-400"
                >
                  {L("mp.createReply")}
                </button>

                <label className="mono mt-3 block text-[10px] tracking-widest text-white/50">
                  {L("mp.replyCode")}
                </label>
                <textarea
                  value={replyOut}
                  readOnly
                  rows={4}
                  placeholder={L("mp.replyPlaceholder")}
                  className="mono mt-1 w-full resize-none rounded border border-white/15 bg-black/50 px-2 py-1.5 text-[10px] leading-snug text-white/85"
                />
                <button
                  onClick={() => navigator.clipboard?.writeText(replyOut)}
                  disabled={!replyOut}
                  className="mono mt-1 w-full rounded bg-white/10 py-1.5 text-[11px] tracking-widest text-white/70 hover:bg-white/20 disabled:opacity-40"
                >
                  ⧉ {L("mp.copy")}
                </button>

                {peerStage === "connected" && role === "client" && (
                  <button
                    onClick={() => direct.current && onStart(direct.current)}
                    className="mono mt-3 w-full rounded bg-emerald-500 py-2 text-[13px] font-black tracking-widest text-black hover:bg-emerald-400"
                  >
                    ▶ {L("mp.startDirect")}
                  </button>
                )}
              </div>
            </div>

            <div className="mono rounded border border-white/10 bg-black/30 px-3 py-2 text-[10px] leading-relaxed text-white/45">
              {L("mp.directHint")}
            </div>
          </div>
        )}

        {/* ---------------- private join by code ---------------- */}
        {tab === "private" && (
          <div className="space-y-3">
            <div className="mono rounded border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-[11px] leading-relaxed text-rose-100/85">
              {L("mp.privateNote")}
            </div>
            <label className="block">
              <span className="mono text-[11px] tracking-widest text-white/55">{L("mp.roomCode")}</span>
              <input
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.slice(0, 18))}
                placeholder={L("mp.codePlaceholder")}
                className="mono mt-1 w-full rounded border border-white/15 bg-black/40 px-3 py-2 text-[13px] text-white outline-none focus:border-amber-400/70"
              />
            </label>
            <label className="block">
              <span className="mono text-[11px] tracking-widest text-white/55">{L("mp.yourName")}</span>
              <input
                value={playerName}
                onChange={(e) => onName(e.target.value.slice(0, 16))}
                className="mono mt-1 w-full rounded border border-white/15 bg-black/40 px-3 py-2 text-[13px] text-white outline-none focus:border-amber-400/70"
              />
            </label>
            <button
              onClick={joinByCode}
              className="mono w-full rounded bg-rose-500 py-3 text-[15px] font-black tracking-widest text-black hover:bg-rose-400"
            >
              🔒 {L("mp.joinPrivate")}
            </button>
            {status && <div className="mono text-center text-[11px] tracking-widest text-amber-200/80">{status}</div>}
          </div>
        )}
      </div>
    </div>
  );
}

/** re-arms the discovery effect when the user changes something meaningful */
function firstRefresh() {
  const store = (globalThis as unknown as { __mpRefresh?: object });
  store.__mpRefresh = {};
  return store.__mpRefresh;
}
