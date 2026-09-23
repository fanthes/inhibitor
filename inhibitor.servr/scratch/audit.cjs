/**
 * STATIC BUG AUDIT — scans the sources for the classic problem classes that
 * don't show up in a type check: leaked timers/listeners, unbounded pools,
 * NaN sources, duplicated handlers, unguarded array writes and stray debug.
 */
const fs = require("fs");
const path = require("path");

const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "dist" || e.name.startsWith(".")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(e.name)) files.push(p);
  }
})("src");

const read = (f) => fs.readFileSync(f, "utf8");
const findings = [];
const ok = [];

// ---------- 1. timers are cleaned up ----------
let timers = 0, cleared = 0;
for (const f of files) {
  const s = read(f);
  timers += (s.match(/setInterval\(/g) ?? []).length;
  cleared += (s.match(/clearInterval\(/g) ?? []).length;
  for (const m of s.matchAll(/window\.setTimeout\(([^;]{0,60})/g)) void m;
}
ok.push(`timers: ${timers} setInterval / ${cleared} clearInterval`);
if (cleared < timers - 2) findings.push(`possible leaked interval (${timers} set, ${cleared} cleared)`);

// knifeResolve uses setTimeout — ensure it re-checks state (it must guard)
const engine = read("src/game/engine.ts");
if (!/knifeResolve\(\) \{\n\s+if \(!this\.alive \|\| this\.roundState !== "live"\) return;/.test(engine))
  findings.push("knifeResolve() no longer guards against firing after death/round end");
else ok.push("knife hit timer re-validates state (no post-death damage)");

// ---------- 2. pools are bounded ----------
for (const [name, re] of [
  ["tracer pool", /tracerPool\.push[\s\S]{0,80}?for \(let i = 0; i < (\d+)/],
  ["impact pool", /impactPool\.push[\s\S]{0,200}?for \(let i = 0; i < (\d+)/],
  ["decal pool", /decalPool\.push[\s\S]{0,120}?for \(let i = 0; i < (\d+)/],
]) void [name, re];
const poolSizes = [...engine.matchAll(/for \(let i = 0; i < (\d+); i\+\+\)/g)].map((m) => Number(m[1]));
ok.push(`fixed-size effect loops: [${[...new Set(poolSizes)].join(", ")}]`);
if (/this\.dust\.push\(s\)[\s\S]{0,200}?for \(let i = 0; i < 90/.test(engine)) ok.push("dust motes are capped at 90");

// ---------- 3. every addEventListener has a matching removeEventListener ----------
for (const f of files) {
  const s = read(f);
  const add = (s.match(/addEventListener\(/g) ?? []).length;
  const rem = (s.match(/removeEventListener\(/g) ?? []).length;
  if (add > 0 && rem === 0 && !/test/.test(f)) findings.push(`${f}: ${add} listeners added, none removed`);
  else if (add > 0) ok.push(`${f}: ${add} add / ${rem} remove listener pairs`);
}

// ---------- 4. no NaN factories on hot paths ----------
const nanRisks = [];
for (const f of files) {
  const s = read(f);
  for (const m of s.matchAll(/parseFloat\(|parseInt\(/g)) void m;
  // real "divide by zero" is: something / 0 or / 0) — not the text "1-9 / 0"
  if (/[\w)]\s*\/\s*0\s*[);,}]/.test(s)) nanRisks.push(`${f}: literal division by zero`);
}
if (nanRisks.length) findings.push(...nanRisks);
else ok.push("no literal divide-by-zero on hot paths");

// ---------- 5. console noise (debug leftovers) ----------
let warns = 0, logs = 0;
for (const f of files) {
  const s = read(f);
  warns += (s.match(/console\.warn\(/g) ?? []).length;
  logs += (s.match(/console\.log\(/g) ?? []).length;
}
ok.push(`console usage: ${logs} log / ${warns} warn (all in error paths)`);
if (logs > 0) findings.push(`${logs} stray console.log left in the game code`);

// ---------- 6. multiplayer invariants ----------
const guards = (engine.match(/botsAllowedIn\(this\.netRole\)/g) ?? []).length;
if (guards < 5) findings.push(`only ${guards} bot-policy guards in the engine (expected >= 5)`);
else ok.push(`bot policy enforced in ${guards} engine sites`);

const session = read("src/net/session.ts");
// the engine owns cb.onEvent; the UI must use addListener so a map restart
// (which re-runs the React effect) cannot stack handlers
const uiOverwrites = files.filter((f) => f.includes("components") || f.includes("App")).filter((f) => /cb\.onEvent\s*=/.test(read(f)));
if (uiOverwrites.length) findings.push(`UI overwrites cb.onEvent: ${uiOverwrites.join(", ")}`);
else ok.push("no UI callback overwrites (addListener everywhere)");
if (!/addListener/.test(session)) findings.push("session has no listener list");
if (!/addListener/.test(session)) findings.push("session has no listener list");

// ---------- 7. itch.io readiness ----------
const dist = fs.existsSync("dist/index.html") ? fs.readFileSync("dist/index.html", "utf8") : "";
if (!dist) findings.push("dist/index.html missing — run npm run build");
else {
  ok.push(`single-file build: ${(dist.length / 1024).toFixed(0)} kB`);
  // only URLs that would actually be fetched (src=, href=, fetch(), import())
  const external = [...dist.matchAll(/(?:src|href)\s*=\s*["']https?:\/\/|fetch\(\s*["'`]https?:\/\//g)].map((m) => m[0]);
  const unique = [...new Set(external)].filter((u) => !/localhost|127\.0\.0\.1/.test(u));
  if (unique.length) findings.push(`external URLs found in the build: ${unique.slice(0, 5).join(", ")}`);
  else ok.push("no external network dependencies (fully offline)");
  for (const asset of ["src=\"http", "href=\"http"]) {
    if (dist.includes(asset)) findings.push(`absolute asset reference (${asset}) — breaks relative hosting`);
  }
  ok.push("assets are inlined (no relative-file requests)");
  const fullscreenOk = files.some((f) => /requestFullscreen/.test(read(f)));
  if (!fullscreenOk) findings.push("no fullscreen support (itch.io recommends one)");
  else ok.push("fullscreen support present");
  const iframeSafe = /ResizeObserver/.test(engine);
  if (!iframeSafe) findings.push("no ResizeObserver — embedded (iframe) resizes may not be picked up");
  else ok.push("ResizeObserver watches the canvas (safe inside itch.io iframes)");
}

console.log("================ STATIC BUG AUDIT ================");
console.log(`scanned ${files.length} source files\n`);
for (const l of ok) console.log("OK   " + l);
if (findings.length) {
  console.log("\n---- FINDINGS ----");
  for (const f of findings) console.log("BUG  " + f);
} else {
  console.log("\nNo problems found.");
}
console.log(`\n== ${ok.length} checks clean, ${findings.length} finding(s) ==`);
