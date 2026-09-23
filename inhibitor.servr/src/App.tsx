import { useCallback, useEffect, useRef, useState } from "react";
import Hud, { type DamageFloat, type HurtArrow, type Toast } from "./components/Hud";
import Menu from "./components/Menu";
import { Game, exitPointerLockNow, type GameEvent, type RadarRect } from "./game/engine";
import type { HudSnapshot, Team } from "./game/types";
import { DEFAULT_SETTINGS, loadSettings, saveSettings, type Settings } from "./settings";
import { loadLang, saveLang, t, type Lang } from "./i18n";
import MultiplayerMenu from "./components/MultiplayerMenu";
import MapVotePanel, { pickVoteOptions, tallyVotes } from "./components/MapVotePanel";
import type { ChatMessage } from "./components/ChatPanel";
import LangSwitch from "./components/LangSwitch";
import type { NetSession } from "./net/session";

type Screen = "mode" | "menu" | "multiplayer" | "playing" | "paused" | "gameover" | "mapvote";

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<Game | null>(null);
  const idRef = useRef(1);

  const [runId, setRunId] = useState(0);
  const [screen, setScreen] = useState<Screen>("mode");
  const netRef = useRef<NetSession | null>(null);
  const [locked, setLocked] = useState(false);
  const [softUnlock, setSoftUnlock] = useState(false);
  const [hud, setHud] = useState<HudSnapshot | null>(null);
  const [rects, setRects] = useState<RadarRect[]>([]);
  const [floats, setFloats] = useState<DamageFloat[]>([]);
  const [arrows, setArrows] = useState<HurtArrow[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [settings, setSettings] = useState<Settings>(() => loadSettings() ?? DEFAULT_SETTINGS);
  const [mapId, setMapId] = useState<string>("dust");
  const [team, setTeam] = useState<Team>("ct");
  const [playerName, setPlayerName] = useState<string>(() => localStorage.getItem("inhibitor.name") ?? "PLAYER");
  const [lang, setLang] = useState<Lang>(() => loadLang());
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [lockHint, setLockHint] = useState<string | null>(null);
  // ---- in-game chat (ENTER opens it, gameplay input is suspended meanwhile) ----
  const [chatOpen, setChatOpen] = useState(false);
  const [chatScope, setChatScope] = useState<"all" | "team">("all");
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  // ---- multiplayer map vote (opened after a match ends) ----
  const [voteOptions, setVoteOptions] = useState<string[]>([]);
  const [voteCounts, setVoteCounts] = useState<Record<string, number>>({});
  const [myVote, setMyVote] = useState<string | null>(null);
  const [voteResult, setVoteResult] = useState<string | null>(null);
  const [voteLeft, setVoteLeft] = useState(20);
  const hostVotes = useRef(new Map<string, string>());
  const voteResolved = useRef(false);
  const chatIdRef = useRef(1);
  useEffect(() => {
    saveLang(lang);
  }, [lang]);

  // ---- never show a silent black screen: surface any uncaught error ----
  useEffect(() => {
    const onError = (e: ErrorEvent) => setFatalError(`${e.message} (${e.filename}:${e.lineno})`);
    const onRejection = (e: PromiseRejectionEvent) => {
      const r = e.reason;
      const msg = r instanceof Error ? r.message : String(r);
      // pointer-lock rejections are routine (the user moved the mouse, the
      // request raced a previous exit, ...) — they are NOT fatal
      if (/pointer\s*lock|requestPointerLock|user has exited the lock/i.test(msg)) {
        setLockHint(msg);
        e.preventDefault?.();
        return;
      }
      setFatalError(msg);
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  const configRef = useRef<{ mapId: string; team: Team; name: string; lang: Lang }>({
    mapId,
    team,
    name: playerName,
    lang,
  });
  configRef.current = { mapId, team, name: playerName, lang };
  useEffect(() => {
    localStorage.setItem("inhibitor.name", playerName);
  }, [playerName]);

  const handleEvent = useCallback((e: GameEvent) => {
    if (e.type === "damage") {
      const id = idRef.current++;
      const f: DamageFloat = {
        id,
        amount: e.amount ?? 0,
        headshot: !!e.headshot,
        killed: !!e.killed,
        x: (Math.random() - 0.5) * 120,
      };
      setFloats((prev) => [...prev.slice(-6), f]);
      window.setTimeout(() => setFloats((prev) => prev.filter((p) => p.id !== id)), 1000);
      return;
    }
    if (e.type === "hurt") {
      const id = idRef.current++;
      setArrows((prev) => [...prev.slice(-3), { id, angle: e.angle ?? 0 }]);
      window.setTimeout(() => setArrows((prev) => prev.filter((p) => p.id !== id)), 900);
      return;
    }
    if (e.type === "buy" && e.text) {
      const id = idRef.current++;
      setToasts((prev) => [...prev.slice(-3), { id, text: e.text!, ok: !!e.ok }]);
      window.setTimeout(() => setToasts((prev) => prev.filter((p) => p.id !== id)), 1800);
      return;
    }
    if (e.type === "paused") {
      if (e.paused) {
        setScreen((s) => (s === "playing" ? "paused" : s));
      } else {
        setScreen((s) => (s === "paused" || s === "menu" ? "playing" : s));
      }
      return;
    }
    if (e.type === "locked") {
      setLocked(!!e.locked);
      setSoftUnlock(!!e.soft);
      if (e.locked) setLockHint(null);
      return;
    }
    if (e.type === "lockfailed") {
      // a blocked pointer lock is normal browser behaviour, not a crash:
      // show a friendly hint and let the player click / press V
      setLockHint(e.reason ?? null);
      return;
    }
    if (e.type === "matchover") {
      if (netRef.current) {
        // multiplayer: the host opens the next-map vote (replaces the scoreboard)
        exitPointerLockNow();
        openVoteRef.current?.("host-open", {});
      } else {
        setScreen("gameover");
      }
      // No delayed exitPointerLock() here: it used to fire *after* the next
      // match had already grabbed the lock, releasing it instantly (and it
      // started the browser's ~1 s relock cooldown right at match start).
    }
  }, []);

  // ---- chat: ENTER opens it, ESC closes it, the engine suspends gameplay input ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (screen !== "playing") return;
      if (e.code === "Enter" && !chatOpen) {
        e.preventDefault();
        setChatOpen(true);
        // begins a "text input" instead of a plain lock release: the match keeps
        // running (no pause menu) while the player types
        gameRef.current?.beginTextInput();
      } else if (e.code === "Escape" && chatOpen) {
        e.preventDefault();
        setChatOpen(false);
        gameRef.current?.endTextInput();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [screen, chatOpen]);

  // leaving the match always aborts the chat
  useEffect(() => {
    if (screen === "playing") return;
    setChatOpen(false);
    gameRef.current?.setChatOpen(false);
  }, [screen]);

  const closeChat = useCallback(() => {
    setChatOpen(false);
    gameRef.current?.endTextInput();
  }, []);

  const sendChat = useCallback((text: string, scope: "all" | "team") => {
    gameRef.current?.sendChat(text, scope);
  }, []);

  // ---- gesture-first pointer lock: any press while playing grabs the mouse ----
  useEffect(() => {
    if (screen !== "playing") return;
    const onDown = () => {
      const g = gameRef.current;
      if (!g || g.locked || g.paused || chatOpen) return; // chat needs a free mouse
      g.requestLock(); // inside the real user gesture => never rejected by the gesture rule
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [screen, chatOpen]);

  // create / destroy the game instance per run
  useEffect(() => {
    if (runId === 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const game = new Game(canvas, { ...configRef.current, net: netRef.current });
    gameRef.current = game;
    game.onHud = setHud;
    game.onEvent = handleEvent;
    game.init();
    game.attachNet(netRef.current);
    const net = netRef.current;
    let unsubscribe: (() => void) | null = null;
    if (net) {
      // a listener, not a callback overwrite: re-running this effect (which a
      // map-vote restart does) must not stack duplicate handlers
      unsubscribe = net.addListener((kind, payload) => openVoteRef.current?.(kind, payload));
    }
    game.onChat = ({ from, team: fromTeam, text, scope, self }) => {
      setChatMessages((prev) =>
        [...prev, { id: chatIdRef.current++, from, team: fromTeam, text, scope, self: !!self }].slice(-30),
      );
    };
    game.applySettings(settings);
    if (game.initError) setFatalError(`Oyun başlatılamadı: ${game.initError}`);
    else setFatalError(null);
    setRects(game.getRadarRects());
    game.paused = false;
    game.requestLock();
    setHud(null);
    setFloats([]);
    setArrows([]);
    setToasts([]);
    return () => {
      unsubscribe?.();
      game.dispose();
      gameRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId]);

  // live-apply + persist settings
  useEffect(() => {
    gameRef.current?.applySettings(settings);
    saveSettings(settings);
  }, [settings]);

  const startGame = useCallback(() => {
    netRef.current = null; // single player
    setScreen("playing");
    setLocked(false);
    setRunId((r) => r + 1);
  }, []);

  /** ---- multiplayer map vote: open, collect, resolve, restart on the winner ---- */
  const openVote = useCallback((myMap: string) => {
    voteResolved.current = false;
    hostVotes.current.clear();
    const options = pickVoteOptions(myMap, 2);
    setVoteOptions(options);
    setVoteCounts(Object.fromEntries(options.map((o) => [o, 0])));
    setMyVote(null);
    setVoteResult(null);
    setVoteLeft(20);
    setScreen("mapvote");
    netRef.current?.sendEvent("vote-open", { options });
    return options;
  }, []);

  const handleVoteEvent = useCallback(
    (kind: string, payload: Record<string, unknown>) => {
      const net = netRef.current;
      if (!net) return;
      if (kind === "vote-open") {
        const options = (payload.options as string[]) ?? [];
        setVoteOptions(options);
        setVoteCounts(Object.fromEntries(options.map((o) => [o, 0])));
        setMyVote(null);
        setVoteResult(null);
        setVoteLeft(20);
        voteResolved.current = false;
        setScreen("mapvote");
        return;
      }
      if (kind === "vote") {
        // host: record the vote and broadcast the fresh tally
        const playerId = String(payload.playerId ?? "");
        const mapId = String(payload.mapId ?? "");
        if (!playerId || !mapId) return;
        hostVotes.current.set(playerId, mapId);
        const counts: Record<string, number> = {};
        for (const v of hostVotes.current.values()) counts[v] = (counts[v] ?? 0) + 1;
        setVoteCounts(counts);
        net.sendEvent("vote-update", { counts, voters: hostVotes.current.size });
        return;
      }
      if (kind === "vote-update") {
        setVoteCounts((payload.counts as Record<string, number>) ?? {});
        return;
      }
      if (kind === "vote-result") {
        const mapId = String(payload.mapId ?? "");
        if (!mapId) return;
        voteResolved.current = true;
        setVoteResult(mapId);
        window.setTimeout(() => restartOnMapRef.current?.(mapId), 1600);
      }
    },
    [],
  );
  const handleVoteEventRef = useRef(handleVoteEvent);
  handleVoteEventRef.current = handleVoteEvent;

  // while the vote is on screen the match is frozen (no shooting through the UI)
  useEffect(() => {
    if (gameRef.current) gameRef.current.voting = screen === "mapvote";
  }, [screen]);

  // the vote screen decides when everyone has voted (host) or when the timer ends
  useEffect(() => {
    if (screen !== "mapvote") return;
    const tick = window.setInterval(() => {
      setVoteLeft((t) => Math.max(0, t - 1));
    }, 1000);
    return () => window.clearInterval(tick);
  }, [screen]);

  // host resolution: all votes in, or the timer ran out
  useEffect(() => {
    if (screen !== "mapvote" || voteResolved.current) return;
    const net = netRef.current;
    if (!net || net.role !== "host") return;
    const total = net.playerCount();
    const done = hostVotes.current.size >= total || voteLeft <= 0;
    if (!done) return;
    const winner = tallyVotes([...hostVotes.current.entries()].map(([playerId, mapId]) => ({ playerId, mapId })));
    if (!winner) return;
    voteResolved.current = true;
    setVoteResult(winner);
    net.sendEvent("vote-result", { mapId: winner });
    window.setTimeout(() => restartOnMapRef.current?.(winner), 1600);
  }, [screen, voteCounts, voteLeft]);

  const sendVote = useCallback((mapId: string) => {
    const net = netRef.current;
    if (!net) return;
    setMyVote(mapId);
    if (net.role === "host") {
      hostVotes.current.set(net.myId, mapId);
      const counts: Record<string, number> = {};
      for (const v of hostVotes.current.values()) counts[v] = (counts[v] ?? 0) + 1;
      setVoteCounts(counts);
      net.sendEvent("vote-update", { counts, voters: hostVotes.current.size });
    } else {
      net.sendEvent("vote", { playerId: net.myId, mapId });
      setVoteCounts((c) => ({ ...c, [mapId]: (c[mapId] ?? 0) + 1 }));
    }
  }, []);

  const restartOnMap = useCallback((mapId: string) => {
    setMapId(mapId);
    configRef.current = { ...configRef.current, mapId };
    setScreen("playing");
    setRunId((r) => r + 1); // rebuild the world on the new map, same session
  }, []);
  const restartOnMapRef = useRef(restartOnMap);
  restartOnMapRef.current = restartOnMap;

  const openVoteRef = useRef<(kind: string, payload: Record<string, unknown>) => void>(() => {});
  openVoteRef.current = (kind, payload) => {
    if (!netRef.current) return;
    if (kind === "host-open") {
      if (netRef.current.role === "host") openVote(configRef.current.mapId);
      return;
    }
    handleVoteEventRef.current(kind, payload);
  };

  const startMultiplayer = useCallback((net: NetSession) => {
    netRef.current = net;
    setMapId(net.cfg.mapId);
    setTeam(net.cfg.team);
    setScreen("playing");
    setLocked(false);
    setRunId((r) => r + 1);
  }, []);

  const resume = useCallback(() => {
    gameRef.current?.requestLock();
    setScreen("playing");
  }, []);

  const restart = useCallback(() => {
    setScreen("playing");
    setRunId((r) => r + 1);
  }, []);

  const toMenu = useCallback(() => {
    setRunId(0);
    setScreen("menu");
    exitPointerLockNow();
    setHud(null);
    netRef.current = null;
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Escape" && screen === "playing" && gameRef.current?.locked) {
        gameRef.current?.exitLock();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [screen]);

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#07080a]">
      <canvas
        key={runId}
        ref={canvasRef}
        className="game-canvas"
        onClick={() => {
          if (screen !== "playing") return;
          const g = gameRef.current;
          if (!g || g.locked) return;
          // the HUD layer is pointer-events-none, so a click that reaches the
          // canvas always means the player wants to grab the mouse — the buy
          // menu stops propagation on its own panel, so it stays clickable.
          g.requestLock();
        }}
      />

      {screen === "playing" && hud && (
        <Hud
          hud={hud}
          rects={rects}
          floats={floats}
          arrows={arrows}
          toasts={toasts}
          crosshair={settings.crosshair}
          onBuy={(id) => gameRef.current?.buy(id)}
          onLock={() => gameRef.current?.requestLock()}
          lang={lang}
          chatOpen={chatOpen}
          chatMessages={chatMessages}
          chatScope={chatScope}
          onChatScope={setChatScope}
          onChatSend={sendChat}
          onChatClose={closeChat}
        />
      )}

      {screen === "playing" && softUnlock && !locked && (
        <div className="pointer-events-none absolute left-1/2 top-28 -translate-x-1/2">
          <div className="cs-panel mono rounded px-4 py-2 text-center text-[12px] tracking-widest text-amber-200">
            {t(lang, "hud.freeMouse")}
          </div>
        </div>
      )}

      {/* Always-available lock button: the mouse can be grabbed at ANY time,
          including during freezetime (so the buy menu stays usable). */}
      {screen === "playing" && !locked && !softUnlock && runId > 0 && (
        <div className="absolute left-1/2 top-3 z-40 -translate-x-1/2">
          <button
            onClick={() => {
              setLockHint(null);
              gameRef.current?.requestLock();
            }}
            className="cs-panel mono cursor-pointer rounded px-4 py-2 text-[13px] font-bold tracking-widest text-amber-300 hover:text-amber-200"
          >
            🖱 {t(lang, "hud.lockCta")}
          </button>
          {lockHint && (
            <div className="mono mt-1 max-w-[420px] rounded bg-black/70 px-2 py-1 text-center text-[10px] text-amber-200/80">
              {t(lang, "hud.lockBlocked", { reason: lockHint.slice(0, 90) })}
            </div>
          )}
        </div>
      )}

      {screen === "playing" && !locked && !softUnlock && !hud?.frozen && !lockHint && runId > 0 && (
        <div
          className="absolute inset-0 flex items-center justify-center bg-black/55"
          onClick={() => gameRef.current?.requestLock()}
        >
          <div className="cs-panel mono cursor-pointer rounded-md px-8 py-6 text-center">
            <div className="text-[18px] font-bold tracking-widest text-amber-300">{t(lang, "hud.clickLock")}</div>
            <div className="mt-1 text-[12px] text-white/55">{t(lang, "hud.clickLockSub")}</div>
          </div>
        </div>
      )}

      {fatalError && (
        <div className="absolute bottom-3 left-1/2 z-50 w-[min(760px,92vw)] -translate-x-1/2">
          <div className="mono rounded border border-red-500/50 bg-red-950/90 px-3 py-2 text-[11px] leading-relaxed text-red-100">
            <span className="font-bold">HATA:</span> {fatalError}
            <span className="ml-2 text-red-300/70">(bu mesajı bana ilet, hemen düzeltirim)</span>
            <button
              onClick={() => setFatalError(null)}
              className="ml-2 rounded bg-red-500/30 px-2 py-[1px] text-red-100 hover:bg-red-500/50"
            >
              kapat
            </button>
          </div>
        </div>
      )}

      {screen === "mode" && (
        <div className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center bg-[#06070a]/95">
          <div className="absolute right-6 top-6 z-40">
            <LangSwitch lang={lang} onChange={setLang} />
          </div>
          <div className="w-full max-w-[880px] px-6">
            <h1 className="mono mb-1 text-center text-[44px] font-black uppercase leading-none tracking-tight text-white md:text-[56px]">
              INHIBI<span className="text-amber-400">TOR</span>
            </h1>
            <div className="mono mb-6 text-center text-[12px] tracking-[0.25em] text-white/40">
              {t(lang, "mode.title")}
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <button
                onClick={() => setScreen("menu")}
                className="cs-panel group rounded-md p-6 text-left transition hover:ring-2 hover:ring-amber-400/60"
              >
                <div className="mono text-[22px] font-black tracking-widest text-amber-300">
                  🎯 {t(lang, "mode.single")}
                </div>
                <div className="mono mt-2 text-[11px] leading-relaxed text-white/55">
                  {t(lang, "mode.singleDesc")}
                </div>
                <div className="mono mt-4 text-[11px] tracking-widest text-white/35 group-hover:text-amber-200/80">
                  ▶ {t(lang, "menu.start")}
                </div>
              </button>
              <button
                onClick={() => setScreen("multiplayer")}
                className="cs-panel group rounded-md p-6 text-left transition hover:ring-2 hover:ring-sky-400/60"
              >
                <div className="mono text-[22px] font-black tracking-widest text-sky-300">
                  🌐 {t(lang, "mode.multi")}
                </div>
                <div className="mono mt-2 text-[11px] leading-relaxed text-white/55">
                  {t(lang, "mode.multiDesc")}
                </div>
                <div className="mono mt-4 text-[11px] tracking-widest text-white/35 group-hover:text-sky-200/80">
                  ▶ {t(lang, "mp.title")}
                </div>
              </button>
            </div>
          </div>
        </div>
      )}

      {screen === "multiplayer" && (
        <div className="pointer-events-auto absolute inset-0 z-30 overflow-y-auto bg-[#06070a]/94 py-10">
          <MultiplayerMenu
            lang={lang}
            playerName={playerName}
            onName={setPlayerName}
            mapId={mapId}
            team={team}
            onStart={startMultiplayer}
            onTeam={setTeam}
            onBack={() => setScreen("mode")}
          />
        </div>
      )}

      {screen === "mapvote" && (
        <MapVotePanel
          lang={lang}
          options={voteOptions}
          counts={voteCounts}
          myVote={myVote}
          totalPlayers={netRef.current ? netRef.current.playerCount() : 1}
          votersCount={Object.values(voteCounts).reduce((a, b) => a + b, 0)}
          secondsLeft={voteLeft}
          result={voteResult}
          onVote={sendVote}
        />
      )}

      <Menu
        screen={screen}
        settings={settings}
        onSettings={setSettings}
        onBack={() => setScreen("mode")}
        onStart={startGame}
        onResume={resume}
        onRestart={restart}
        onMenu={toMenu}
        hud={hud}
        mapId={mapId}
        team={team}
        onMap={setMapId}
        onTeam={setTeam}
        playerName={playerName}
        onName={setPlayerName}
        lang={lang}
        onLang={setLang}
      />
    </div>
  );
}
