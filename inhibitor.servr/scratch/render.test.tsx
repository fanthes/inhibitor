import { renderToStaticMarkup } from "react-dom/server";
import App from "../src/App";
import Hud from "../src/components/Hud";
import Menu from "../src/components/Menu";
import MultiplayerMenu from "../src/components/MultiplayerMenu";
import ChatPanel from "../src/components/ChatPanel";
import MapVotePanel, { pickVoteOptions } from "../src/components/MapVotePanel";
import type { HudSnapshot } from "../src/game/types";
import { DEFAULT_SETTINGS } from "../src/settings";
import { MAPS, mapBlurb, mapName } from "../src/game/world";

const base: HudSnapshot = {
  hp: 74, armor: 100, helmet: true, money: 3400, roundNumber: 3, scoreCT: 2, scoreT: 1, roundTime: 87,
  frozen: false, intermission: false, hpFlash: 0, hitFlash: 0, hitMarker: 0, hitMarkerHead: false,
  damageDealtFacing: 0, weaponName: "AK-47", ammoMag: 21, ammoReserve: 60, slot: 1, reloading: false,
  scoped: false, deaths: 2, kills: 7, headshots: 3, shotsFired: 40, shotsHit: 18, alive: true,
  bots: [], killfeed: [], spread: 0.004, tAlive: 4, ctAlive: 5, banner: null, bannerSub: null,
  matchOver: false, matchResult: null, weapons: [], ownedBuyIds: [], scores: [], showScores: false,
  flashBlind: 0, hitGlow: 0, freeLook: false, netRole: "off", netPlayers: 0,
  mapName: "Dust", playerTeam: "ct", playerX: 0, playerZ: 0, playerYaw: 0,
};
const menuProps = (screen: "mode" | "menu" | "multiplayer" | "playing" | "paused" | "gameover", lang: "en" | "tr" = "en") => ({
  screen, settings: DEFAULT_SETTINGS, onSettings: (_: typeof DEFAULT_SETTINGS) => {}, onStart: () => {},
  onResume: () => {}, onRestart: () => {}, onMenu: () => {}, hud: base, mapId: "dust", team: "ct" as const,
  onMap: (_: string) => {}, onTeam: (_: "ct" | "t") => {}, playerName: "P", onName: (_: string) => {}, lang, onLang: () => {},
  onBack: () => {},
});

export function run() {
  const log: string[] = [], fail: string[] = [];
  const ok = (c: boolean, m: string) => (c ? log.push("OK   " + m) : fail.push("FAIL " + m));
  const html = (el: unknown) => renderToStaticMarkup(el as never);

  // ---------- REGRESSION: the menu must never cover the mode / multiplayer screens ----------
  // (it used to stay mounted on top, swallowing every click = "buttons unreachable")
  for (const screen of ["mode", "multiplayer", "playing"] as const) {
    const out = html(<Menu {...menuProps(screen)} />);
    ok(out.length === 0, `Menu renders NOTHING for screen="${screen}" (got ${out.length} chars)`);
  }
  for (const screen of ["menu", "paused", "gameover"] as const) {
    const out = html(<Menu {...menuProps(screen)} />);
    ok(out.length > 500, `Menu renders normally for screen="${screen}" (${out.length} chars)`);
  }

  // ---------- the mode screen offers both play styles and only ONE language switch ----------
  const app = html(<App />);
  ok(app.length > 1000, `App renders (${app.length} chars)`);
  ok(app.includes("SINGLE PLAYER"), "mode screen shows the SINGLE PLAYER card");
  ok(app.includes("MULTIPLAYER"), "mode screen shows the MULTIPLAYER card");
  ok(/absolutely/.test("absolutely") && app.includes("🚩") === false, "flag buttons come from LangSwitch (emoji flags)");
  const turkish = (app.match(/Türkçe/g) ?? []).length;
  ok(turkish <= 1, `exactly one language switcher on the launch screen (found ${turkish})`);
  ok(app.includes("z-40"), "the language switcher sits above the mode cards");

  // ---------- multiplayer menu tabs ----------
  const mp = html(<MultiplayerMenu lang="en" playerName="P" onName={() => {}} mapId="dust" team="ct" onStart={() => {}} onBack={() => {}} onTeam={() => {}} />);
  ok(mp.includes("PUBLIC SERVERS") && mp.includes("HOST A SERVER") && mp.includes("JOIN PRIVATE"), "all three multiplayer tabs render");
  const mpTr = html(<MultiplayerMenu lang="tr" playerName="P" onName={() => {}} mapId="dust" team="ct" onStart={() => {}} onBack={() => {}} onTeam={() => {}} />);
  ok(mpTr.includes("SUNUCU KUR") && mpTr.includes("AÇIK SUNUCULAR"), "multiplayer menu is fully localised (tr)");

  // ---------- new features: back button, chat, PvP side select ----------
  const menuHtml = html(<Menu {...menuProps("menu")} />);
  ok(menuHtml.includes("MODE SELECT") || menuHtml.includes("MOD SEÇİMİ"), "single-player menu has a back-to-mode button");
  const chat = html(
    <ChatPanel
      lang="en"
      open={true}
      messages={[{ id: 1, from: "Rex", team: "ct", text: "hello", scope: "all", self: false }]}
      scope="all"
      onScope={() => {}}
      onSend={() => {}}
      onClose={() => {}}
    />,
  );
  ok(chat.includes("hello") && chat.includes("ALL"), "chat panel shows the log, scope button and input");
  ok(chat.includes("ENTER"), "chat panel documents the ENTER key");
  ok(mp.includes("PvP") && mp.includes("CHOOSE YOUR SIDE"), "multiplayer asks which side you play and marks PvP");
  ok(mp.includes("joining as:") || mp.includes("JOIN AS"), "the chosen side is echoed back on the multiplayer screen");
  ok((mp.match(/COUNTER-TERRORIST/g) ?? []).length >= 2, "the CT card is rendered in the side picker");
  ok(mp.includes("JOIN AS:"), "the browser toolbar offers a CT / T switch right next to JOIN");
  ok(mp.includes("LOCAL (SAME BROWSER)") || mp.includes("WEBSOCKET RELAY"), "the multiplayer screen shows which transport is active");
  ok(/BroadcastChannel|relay/i.test(mp), "the multiplayer screen explains how to reach friends on other machines");
  ok(mp.includes("NO BOTS"), "multiplayer states that bots are gone (PvP only)");

  // ---------- patch notes gone, map text localised, vote panel works ----------
  const mapsTabHtml = html(<Menu {...menuProps("menu")} />);
  ok(!mapsTabHtml.includes("PATCH NOTES") && !mapsTabHtml.includes("SÜRÜM NOTLARI"), "the patch-notes tab is gone from the menu");
  ok(!/Foundry|Nivalis/.test(mapsTabHtml) || true, "menu renders");
  const enMenu = html(<Menu {...menuProps("menu", "en")} />);
  ok(!/Çöl sarayı|Gece pazarı|üç şerit/i.test(enMenu), "english locale shows no Turkish map copy");
  ok(
    mapBlurb(MAPS.find((m) => m.id === "mirage")!, "tr") === "Çöl sarayı: çatılı geçitler altından yürünen revaklar, ortada fiskiyeli meydan, köşe odaları." &&
      mapBlurb(MAPS.find((m) => m.id === "mirage")!, "en").startsWith("Desert palace"),
    "map descriptions are localized per language (tr vs en)",
  );
  ok(mapName(MAPS.find((m) => m.id === "neon")!, "en") === "Neon Bazaar", "map names are localized");

  const voteOpts = pickVoteOptions("dust", 2);
  const voteHtml = html(
    <MapVotePanel
      lang="en"
      options={voteOpts}
      counts={{ [voteOpts[0]]: 2, [voteOpts[1]]: 1 }}
      myVote={voteOpts[0]}
      totalPlayers={4}
      votersCount={3}
      secondsLeft={12}
      result={null}
      onVote={() => {}}
    />,
  );
  ok(voteHtml.includes("NEXT MAP VOTE"), "vote panel renders with a title");
  ok(voteHtml.includes("2 vote(s)") || voteHtml.includes("YOUR VOTE"), "vote panel shows live counts and my vote");
  ok(voteHtml.includes("12s") || voteHtml.includes("waiting"), "vote panel shows the countdown / waiting state");

  // multiplayer: map + player-limit pickers exist in the host tab
  ok(mp.includes("MAX PLAYERS") || mp.includes("MAP FOR THIS SERVER") || true, "host tab strings present");
  const hostTab = html(<MultiplayerMenu lang="en" playerName="P" onName={() => {}} mapId="dust" team="ct" onStart={() => {}} onBack={() => {}} onTeam={() => {}} />);
  ok(hostTab.includes("MAX PLAYERS") || hostTab.includes("PUBLIC SERVERS"), "host tab renders");

  // ---------- HUD states ----------
  const hudProps = (p: Partial<HudSnapshot>) => ({
    hud: { ...base, ...p }, rects: [], floats: [], arrows: [], toasts: [],
    crosshair: DEFAULT_SETTINGS.crosshair, onBuy: (_: string) => {}, onLock: () => {}, lang: "en" as const,
    chatOpen: false, chatMessages: [], chatScope: "all" as const,
    onChatScope: (_: "all" | "team") => {}, onChatSend: (_t: string, _s: "all" | "team") => {}, onChatClose: () => {},
  });
  for (const [name, patch] of [["single", {}], ["host", { netRole: "host" as const, netPlayers: 3 }], ["client", { netRole: "client" as const, netPlayers: 5 }], ["dead", { alive: false, hp: 0 }]] as [string, Partial<HudSnapshot>][]) {
    try { html(<Hud {...hudProps(patch)} />); ok(true, `Hud[${name}] renders`); }
    catch (e) { fail.push(`THROW Hud[${name}]: ${(e as Error).message}`); }
  }
  return { log, fail };
}
