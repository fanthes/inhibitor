/**
 * Cloud relay configuration.
 *
 * HOW THE PUBLIC SERVER LIST WORKS (CS-style)
 * -------------------------------------------
 * A relay that is reachable on the internet acts as the meeting point: every
 * player's browser connects to it, hosts announce their room and everyone sees
 * the PUBLIC LOBBIES list. No typing, no invite codes — exactly like joining a
 * Counter-Strike server.
 *
 * WHAT YOU HAVE TO DO ONCE (5 minutes, see MULTIPLAYER.md):
 *   1. deploy `server/relay.mjs` to any host that gives you a public wss:// URL
 *      (Fly.io / Render / Railway / a VPS behind Caddy / a Cloudflare tunnel),
 *   2. paste that URL into DEFAULT_RELAY_URL below,
 *   3. `npm run build` and upload dist/index.html to itch.io.
 *
 * After that the multiplayer screen opens already connected to your server and
 * the lobby browser is populated by real players from anywhere in the world.
 *
 * Leave it empty while developing: the game then falls back to same-browser
 * (BroadcastChannel) play, which is handy for testing with two tabs.
 */
export const DEFAULT_RELAY_URL = ""; // e.g. "wss://inhibitor-relay.fly.dev"

/** runtime override priority: ?relay=wss://… → window.INHIBITOR_RELAY → DEFAULT_RELAY_URL */
export function resolveRelayUrl(): string {
  const valid = (v: string | null | undefined): v is string => !!v && /^wss?:\/\//i.test(v);
  try {
    const q = new URLSearchParams(window.location.search).get("relay");
    if (valid(q)) return q;
  } catch {
    /* no window/location (tests) */
  }
  const injected = (globalThis as unknown as { INHIBITOR_RELAY?: string }).INHIBITOR_RELAY;
  if (valid(injected)) return injected;
  return DEFAULT_RELAY_URL;
}

/** true when the build ships with a cloud relay → the UI can say "CLOUD MODE" */
export function isCloudRelayConfigured(): boolean {
  return resolveRelayUrl().length > 0;
}
