export type Team = "ct" | "t";

export interface KillFeedItem {
  id: number;
  killer: string;
  killerTeam: Team;
  victim: string;
  victimTeam: Team;
  weapon: string;
  headshot: boolean;
  killByPlayer: boolean;
  victimIsPlayer: boolean;
  time: number;
}

export interface BotSnapshot {
  id: number;
  name: string;
  team: Team;
  alive: boolean;
  hp: number;
  x: number;
  z: number;
  yaw: number;
  spotted: boolean;
  lastKnownX: number;
  lastKnownZ: number;
}

export interface HudSnapshot {
  hp: number;
  armor: number;
  helmet: boolean;
  money: number;
  roundNumber: number;
  scoreCT: number;
  scoreT: number;
  roundTime: number;
  frozen: boolean;
  intermission: boolean;
  hpFlash: number;
  hitFlash: number;
  hitMarker: number;
  hitMarkerHead: boolean;
  damageDealtFacing: number;
  weaponName: string;
  ammoMag: number;
  ammoReserve: number;
  slot: number;
  reloading: boolean;
  scoped: boolean;
  deaths: number;
  kills: number;
  headshots: number;
  shotsFired: number;
  shotsHit: number;
  alive: boolean;
  bots: BotSnapshot[];
  killfeed: KillFeedItem[];
  spread: number;
  tAlive: number;
  ctAlive: number;
  banner: string | null;
  matchOver: boolean;
  matchResult: "win" | "lose" | null;
  weapons: { id: string; name: string; slot: number; mag: number; reserve: number; active: boolean }[];
  bannerSub: string | null;
  playerX: number;
  playerZ: number;
  playerYaw: number;
  mapName: string;
  playerTeam: Team;
  ownedBuyIds: string[];
  scores: { name: string; team: Team; kills: number; deaths: number; isPlayer: boolean }[];
  showScores: boolean;
  flashBlind: number;
  hitGlow: number;
  /** true when pointer lock is unavailable and free-look is active */
  freeLook: boolean;
  /** "off" | "host" | "client" — shown as a badge in multiplayer */
  netRole: "off" | "host" | "client";
  netPlayers: number;
}

export interface Rect {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}
