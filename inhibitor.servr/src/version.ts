/**
 * Sürüm bilgisi. Her güncellemede VERSION ve CHANGELOG güncellenir.
 */
export const GAME_NAME = "Inhibitor";
export const VERSION = "1.5.1";
export const BUILD_STAGE = "FULL";
export const BUILD_DATE = "";

export interface ChangeEntry {
  version: string;
  stage: string;
  notes: string[];
}

export const CHANGELOG: ChangeEntry[] = [
  {
    version: "1.5.1",
    stage: "FULL",
    notes: [
      "CLOUD / CS-STYLE PUBLIC LOBBIES: the relay URL can now be baked into the build (src/net/config.ts → DEFAULT_RELAY_URL). Deploy server/relay.mjs once, paste the wss:// address, rebuild — then players open MULTIPLAYER and the public lobby list is already populated, with no typing at all",
      "Runtime override without rebuilding: ?relay=wss://… query parameter or window.INHIBITOR_RELAY injected by the hosting page (both validated, invalid URLs ignored safely)",
      "Multiplayer screen shows CLOUD RELAY · CONNECTED plus a banner explaining that lobbies come from the whole world; the manual URL field is tucked behind an ADVANCED toggle",
      "Relay is deployment-ready: HTTP health endpoint /health (required by Fly/Render/Railway), /stats with live rooms and player counts, a landing page showing the wss:// address to paste, plus Dockerfile, fly.toml, render.yaml, railway.json and server/package.json",
      "Tests: relay-live now also verifies the HTTP surface with a real server (14 checks) and config.test.ts verifies address resolution and rejection of malformed URLs (6 checks)",
    ],
  },
  {
    version: "1.5.0",
    stage: "FULL",
    notes: [
      "SUNUCUSUZ MULTIPLAYER: new DIRECT LINK tab in the multiplayer menu. WebRTC data channels connect the two machines directly — no relay, no server you have to run. The host copies an invite code to a friend, the friend returns a reply code, and gameplay data then flows straight between them",
      "The invite/reply codes are gzip+base64 compressed SDP blobs (~200-1200 characters) with a header carrying roomId, host name and the chosen map; whitespace and line breaks in a pasted code are tolerated and a broken code reports a clear error",
      "Only public STUN servers are used, and only to discover each machine's address — no game data passes through them. On the same LAN the connection is immediate",
      "A test drives the whole signalling state machine (offer → answer → connected → messages → teardown) with a fake RTCPeerConnection, plus codec round-trip and malformed-code handling: 15 checks",
      "Honest limit: automatic server browsing across the internet still needs something always-on to introduce peers (server/relay.mjs). Direct link covers the serverless case; the relay tab stays for 3+ players and strict/symmetric NAT networks",
    ],
  },
  {
    version: "1.4.1",
    stage: "FULL",
    notes: [
      "WHY FRIENDS COULD NOT SEE EACH OTHER'S SERVERS: the default transport (BroadcastChannel) only reaches tabs of the SAME browser, so sharing the html file was never going to connect two machines. A real relay server is now included: server/relay.mjs (only dependency: ws)",
      "The relay routes by roomId: messages without a roomId are broadcast (that is the public server list), messages with a roomId only reach that room — two rooms on one relay can never see each other's snapshots, chat or inputs (tested with two rooms and three peers)",
      "Protocol hardening: join requests, inputs, snapshots and events now carry the room id, so a shared relay stays clean",
      "Multiplayer screen shows the transport state (LOCAL vs WEBSOCKET RELAY) with a live CONNECTED / CONNECTING / NOT CONNECTED badge, plus in-game instructions for the relay command and the wss requirement",
      "New live test starts the real relay and drives two websocket clients through discovery, join, movement, snapshots, chat, third-room isolation and disconnect",
      "MULTIPLAYER.md written: LAN, same-browser, tunnel and TLS/VPS setups, plus why the html file alone cannot work",
    ],
  },
  {
    version: "1.4.0",
    stage: "FULL",
    notes: [
      "MULTIPLAYER FULLY VERIFIED: a 25-step end-to-end suite now drives a host and two clients through the whole loop — discovery, join handshake, 20 Hz movement uplink, player-vs-player hit reports, snapshots with zero bots, chat (all/team), grenade hand-off, the next-map vote and the private-room code",
      "FIX: network event handlers were stacked on every map restart (the React effect re-ran after each vote), so chat and vote messages could arrive twice. Events now go through an explicit listener list with unsubscribe, and a test proves a second listener receives exactly one copy",
      "itch.io readiness: fullscreen button (⛶, bottom-right), ResizeObserver so the canvas follows iframe size changes, and a static audit that proves the build is a single offline file with no external requests",
      "Static bug audit added (scratch/audit.cjs): timers paired with cleanups, listener add/remove symmetry, bounded effect pools, no stray console logging, bot policy enforced in 5 engine sites — currently 14 checks clean, 0 findings",
      "Publishing notes written to ITCH_IO_NOTES.md for the store page",
    ],
  },
  {
    version: "1.3.2",
    stage: "FULL",
    notes: [
      "KNIFE — ROOT CAUSE FOUND AND FIXED (this is the bug that survived since 0.4.0): the blade tip was created with ConeGeometry(1, tipLen, 4), i.e. a cone with a ONE METRE radius. Scaling the mesh by (halfWidth, halfHeight, 1) left that metre-long radius pointing along the model's Z axis, and the -90° rotation turned it into a 2 METRE TALL, 9 MILLIMETRE THIN SPIKE crossing the whole view — exactly the \"huge thin bars running up and down\" that were reported. The rotation is now baked into the geometry and the mesh is scaled in world axes, so the tip is a proper flattened needle point",
      "Verified by a new silhouette audit that rasterises the real model into an ASCII side view and flags any part taller than the blade region: 0 bar candidates, the knife is 11 cm tall, 87 cm long and stays within ±9 cm of its axis",
      "Permanent safety net: every viewmodel is measured once at startup and anything larger than 1.3 m in any axis is reported in the console — a mis-scaled part can never hide for several releases again",
      "The blade itself was also re-checked: 6 contiguous segments with a monotonic taper down to a tip that is 6% of the base height, razor edge and brushed spine inset inside the silhouette",
    ],
  },
  {
    version: "1.3.1",
    stage: "FULL",
    notes: [
      "FIX: multiplayer spawned bots again — the PvP guard inside setupBots() had been overwritten by a later edit. Bot policy now lives in ONE testable helper (botsAllowedIn) and is enforced in six places (spawn, AI loop, round purge, HUD list, target list, attach); a test scans the source so it can never silently regress",
      "CT / T selection is now impossible to miss in multiplayer: a highlighted side picker on every tab plus a CT | T switch right next to JOIN in the server browser, with the chosen side echoed back (\"joining as: …\")",
      "KNIFE: removed the tall thin bars — the over-sized cross guard, the extra guard shelf and the protruding spine/edge strips are gone. Highlights are now inset into the blade silhouette, so the knife reads as one solid blade with a bright edge",
      "Knife profile: bolster is now 5.5 cm (was 12.5 cm) and only slightly taller than the blade, the grip is hand-sized (8 × 4 cm) and the grip ribs are subtle instead of tall rings",
    ],
  },
  {
    version: "1.3.0",
    stage: "FULL",
    notes: [
      "English map names and descriptions (the map screen no longer leaks Turkish copy)",
      "The patch-notes tab was removed from the menu",
      "KNIFE: rebuilt from a pure, unit-tested profile — six stacked segments give a visibly continuous taper down to a needle tip (6% of the base height), with a guard, ribbed grip, brass rivets, lanyard ring and a gloved hand. 17 geometry checks guard the coordinates",
      "HOST A SERVER: pick the map for the server and set the player limit between 2 and 10 (default 6)",
      "MULTIPLAYER MAP VOTE: when a match ends, two random maps are offered and everyone votes — the most voted map is played next and the match restarts there automatically (ties are broken randomly, nobody can stall the vote)",
      "FIX: bots are removed the instant a multiplayer session is attached (they used to survive from the single-player round that built the world before the session was attached)",
      "FIX: chat no longer pauses the match — ENTER suspends gameplay input and frees the mouse without opening the pause menu, and the round keeps running underneath",
      "The match is frozen while the vote screen is up so no accidental shots are fired",
    ],
  },
  {
    version: "1.2.0",
    stage: "FULL",
    notes: [
      "Single player menu now has a \"← MODE SELECT\" button so you can jump back to the launch screen and switch to multiplayer at any time",
      "Multiplayer asks which side you play (CT or T) before a match — the choice is applied to both hosting and joining",
      "MULTIPLAYER IS NOW PURE PVP: every bot is removed from online matches. Humans fill the lobby, elimination rounds are decided by counting living players, and while the server is still empty the round is decided by the clock instead of ending instantly",
      "People-versus-people damage is host-authoritative: hit reports travel to the host, which applies armour reduction and reports the damage (and the kill) to the victim",
      "Grenades in multiplayer are owned by the host: clients hand their throws over and the host streams live grenade positions back to everyone, so the clouds, bangs and explosions are shared",
      "CHAT: press ENTER to open it (the mouse is released and every gameplay input is suspended while typing), ENTER sends, ESC or leaving the match closes it — the panel has an ALL / TEAM toggle so you can talk to everyone or only your own side",
      "Chat works in single player too (a local log) and carries sender names, team colours and scope in every direction",
    ],
  },
  {
    version: "1.1.1",
    stage: "FULL",
    notes: [
      "FIX: on launch only the title and the language switcher were visible and the SINGLE / MULTIPLAYER cards could not be clicked — the main-menu overlay stayed mounted on top of the new mode-select screen, swallowing every click (and painting a second language switcher)",
      "The menu now returns early for the \"mode\" and \"multiplayer\" screens, and the launch screen got an explicit stacking order (z-30 cards, z-40 title bar) plus a regression test that fails if the overlay ever covers it again",
    ],
  },
  {
    version: "1.1.0",
    stage: "FULL",
    notes: [
      "MULTIPLAYER: the game now asks SINGLE PLAYER or MULTIPLAYER on launch",
      "Server browser with PUBLIC servers (discovered live) and PRIVATE rooms (hidden unless you know the room code)",
      "Host a server with a custom name, optional password and up to 10 players; bots fill every free slot automatically",
      "HOST-AUTHORITATIVE netcode: the server owns bots, rounds, economy and grenade detonations, then streams 20 Hz snapshots, so every client plays the same match",
      "Client-side smoothing: remote players are interpolated, shots and hits are reported instantly for responsive feedback",
      "Remote humans are rendered with the same humanoid models plus floating name tags, and they appear on the radar and the TAB scoreboard",
      "Cross-machine play supported through an optional WebSocket relay URL; inside one browser the sessions find each other instantly (open a second tab to try it)",
      "HUD shows a HOST / CLIENT badge with the current player count",
    ],
  },

  {
    version: "1.0.0",
    stage: "FULL",
    notes: [
      "INHIBITOR 1.0 — first full release: 6 maps, 16 weapons, 3 grenade types, persistent settings and profile, English + Turkish",
      "ULTRA GRAPHICS PRESET: quick Low / Medium / High / Ultra buttons drive shadow resolution (1024 / 2048 / 4096), anisotropic filtering, particle density, drifting dust motes and cinematic bloom (UnrealBloom)",
      "Visual polish pass: ACES filmic tonemapping with tuned exposure, per-map volumetric haze, enhanced muzzle flash lighting, ejected brass casings, richer impact debris and softened shadow bias",
      "ALL AUDIO REBUILT: procedural convolution reverb, master compressor, layered gunshot synthesis (transient + body + tail), distance attenuation with air absorption, per-shot pitch variation, surface-aware footsteps and cleaner UI bleeps",
      "HIT FEEDBACK: hitting an enemy lights up the screen edges in warm gold, kills flare brighter with a snap of the hitmarker",
      "SHOTGUNS: much harder hitting up close (Nova 34 dmg x 10 pellets, XM1014 28 x 9) and far less lethal at range (drop-off now starts at 4 m)",
      "Three full bug-fix passes on top of every previous fix (see the older notes below)",
      "HOTFIX 1 (same build): launch could end on a black screen — the post-processing pass is now created lazily and falls back to direct rendering",
      "HOTFIX 5 (same build) — the actual blocker: the audio engine wrote its master bus through a getter-only property, so booting the audio threw \"Cannot set property bus of #<AudioEngine> which has only a getter\" inside requestLock(). The pointer-lock request never ran, which is why the mouse refused to lock and an error appeared. The bus is now a real field, audio booting is wrapped so it can never break the input path again, and a regression test reproduces the original crash",
      "HOTFIX 4 (same build): the real pointer-lock blocker is fixed — browsers refuse a relock for ~1 s after any exit, and the old code fired its only retries straight into that window, so after an ESC or a finished match the mouse could never lock. Lock requests are now cooldown-aware (they wait the window out), the stale delayed exitPointerLock() that released a freshly grabbed lock was removed, any press/click while playing grabs the mouse inside the real user gesture, and if a sandboxed browser still refuses the lock the game switches to FREE-LOOK (mouse-delta aim + arrow keys) instead of failing",
      "HOTFIX 3 (same build): pointer lock no longer leaks an unhandled promise rejection (that rejection was surfacing as a red error banner while the mouse stayed free). Lock requests are now caught, retried automatically, reported as a soft hint, and the game always offers a clickable \"lock mouse\" button plus the V key",
      "HOTFIX 2 (same build): bloom was replaced entirely by a material-based glow (no EffectComposer at all), persisted settings are validated/clamped on load, init() is exception-proof with an on-screen error banner, and the HUD tolerates partial snapshots — the launch path can no longer fail silently",
    ],
  },
  {
    version: "0.9.0",
    stage: "BETA",
    notes: [
      "Full English localisation with an in-menu language switcher (Turkish is one click away)",
      "English bot roster and English weapon names when playing in English",
    ],
  },

  {
    version: "0.9.0",
    stage: "BETA",
    notes: [
      "FULL ENGLISH LOCALISATION: every HUD element, menu, banner, toast and killfeed label is now English by default",
      "LANGUAGE SWITCHER in the top-right corner of the main menu (🇹🇷 Turkish / 🇬🇧 English) — the choice is remembered",
      "English bot roster: terrorists and CT teammates get English callsigns when playing in English",
      "English weapon names (Pump Shotgun, Auto Shotgun, LMG, Assault Rifle, Semi-Auto sniper, HE Grenade, Flashbang, Smoke Grenade)",
      "KNIFE: appearance re-modelled (checkered rubber grip, brass pommel screw, short rectangular guard with lanyard hole, ricasso, two-tone blade with polished bevel, satin flat, dark fuller, jimping and a razor edge strip) — mechanics untouched",
    ],
  },
  {
    version: "0.8.1",
    stage: "BETA",
    notes: [
      "Smoke grenade fixed at last: particles no longer fall (gravity is now opt-in) and the cloud holds full density for 20-26 s",
      "Flashbang: no on-screen warning text, your own flash blinds you too, never shorter than 4 s",
      "Knife mechanics settled: LMB = screen-wide horizontal lunge that rolls 90° and glides back · RMB = straight thrust with a smooth return",
    ],
  },
  {
    version: "0.8.0",
    stage: "BETA",
    notes: [
      "Grenade revamp: 4 s flash whiteout with a dynamic fade, 22 s wide smoke wall, HE explosion animation (fireball, shockwave ring, embers, dust, dynamic light)",
      "Weapon visual pass: richer material palette (steel, gunmetal, FDE, olive drab, rubber, brass) plus per-weapon accents",
      "Large bug-fix sweep: no shooting while dead, HP and money can never go negative, effect cleanup each round (no leaks), bots no longer fire during freezetime",
    ],
  },
  {
    version: "0.7.3",
    stage: "BETA",
    notes: [
      "Dust Outpost spawn fix: spawn points are now scaled with the map (terrorists no longer spawn behind the wall) plus a safety nudger for every map",
      "Clickable buy menu; the mouse is no longer captured automatically during freezetime",
      "Master volume actually works (value is applied when the audio engine boots)",
      "Dying wipes your loadout (money stays); bot damage, accuracy and reaction time scale with the difficulty setting",
    ],
  },
  {
    version: "0.7.1",
    stage: "BETA",
    notes: [
      "Buy keys fixed (1 was buying the wrong weapon) from a single shared key table",
      "V toggles the mouse lock without opening the pause menu",
      "Terrorists start with the Glock-18; bot economy and grenade throwing added",
      "Verdant Temple centre is a real enterable monastery",
    ],
  },
  {
    version: "0.5.0",
    stage: "BETA",
    notes: [
      "Five new maps (Nivalis, Foundry, Verdant Temple, Neon Bazaar, Mirage) with distinct layouts and palettes",
      "Team select (CT / T) and a map selection screen",
    ],
  },
  {
    version: "0.4.0",
    stage: "BETA",
    notes: ["Map tripled in size, 5v5 matches, bot senses and skill overhaul, F inspect animation, version system"],
  },
  {
    version: "0.1.0",
    stage: "ALPHA",
    notes: ["First playable core: FPS controls, hitscan weapons, bot AI, round system and radar"],
  },
];
