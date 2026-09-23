/** Cloud relay resolution: query param > injected global > build constant. */
import { DEFAULT_RELAY_URL, isCloudRelayConfigured, resolveRelayUrl } from "../src/net/config";

export function run() {
  const log: string[] = [], fail: string[] = [];
  const ok = (c: boolean, m: string) => (c ? log.push("OK   " + m) : fail.push("FAIL " + m));
  const g = globalThis as unknown as { window?: unknown; INHIBITOR_RELAY?: string };

  // 1 ── with nothing configured the game stays in local (same-browser) mode
  g.window = { location: { search: "" } };
  delete g.INHIBITOR_RELAY;
  ok(resolveRelayUrl() === DEFAULT_RELAY_URL, `1. no configuration → falls back to the build constant (${DEFAULT_RELAY_URL || "empty"})`);
  ok(typeof isCloudRelayConfigured() === "boolean", "2. cloud-mode flag is queryable by the UI");

  // 3 ── a hosting page can inject the relay without rebuilding
  g.INHIBITOR_RELAY = "wss://relay.example.com";
  ok(resolveRelayUrl() === "wss://relay.example.com", "3. window.INHIBITOR_RELAY is honoured (deploy without rebuilding)");

  // 4 ── a query param wins over the injected value (handy for testing)
  g.window = { location: { search: "?relay=wss://staging.example.com" } };
  ok(resolveRelayUrl() === "wss://staging.example.com", "4. ?relay=… overrides everything (testing)");

  // 5 ── garbage is ignored so a typo cannot break multiplayer silently
  g.INHIBITOR_RELAY = "http://not-a-websocket";
  g.window = { location: { search: "?relay=ftp://nope" } };
  ok(resolveRelayUrl() === DEFAULT_RELAY_URL, "5. invalid URLs are rejected (http://, ftp://) and we fall back safely");

  // 6 ── the query parser must not throw without a location object
  g.window = {};
  g.INHIBITOR_RELAY = "wss://ok.example.com";
  ok(resolveRelayUrl() === "wss://ok.example.com", "6. missing window.location cannot crash the menu");

  return { log, fail };
}
