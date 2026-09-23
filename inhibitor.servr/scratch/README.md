# Inhibitor — headless test suites & audit

Everything runs without a browser (DOM + WebAudio are stubbed).

```bash
# build a suite
npx esbuild scratch/<name>.test.ts  --bundle --format=cjs --outfile=scratch/<name>.bundle.cjs --platform=node --external:three
npx esbuild scratch/render.test.tsx --bundle --format=cjs --outfile=scratch/render.bundle.cjs --platform=node --jsx=automatic
# run it through the shared runner
node scratch/run.cjs "$PWD/scratch/<name>.bundle.cjs"
```

| Suite | Checks | What it guards |
| --- | --- | --- |
| `world.test.ts` | 13 | 6 maps build, no spawn inside geometry, shop/weapon tables |
| `audio.test.ts` | 3 | the getter-assignment crash, every sound call, engine restarts |
| `lock.test.ts` | 4 | pointer-lock cooldown maths |
| `net.test.ts` | 19 | protocol: discovery, join, input, snapshots, private codes |
| `mp-e2e.test.ts` | 25 | **full multiplayer lifecycle** with a host + two clients |
| `knife.test.ts` | 24 | knife profile + the real model (sizes, taper, tip) |
| `knife-silhouette.test.ts` | 5 | rasterises the knife into ASCII and flags "bars" |
| `vote.test.ts` | 29 | next-map vote options, tallying, tie-breaks |
| `bots.test.ts` | 11 | multiplayer is PvP (policy + source wiring scan) |
| `render.test.tsx` | 36 | HUD / menus / App in every state and language |
| `config.test.ts` | 6 | cloud relay address resolution (query param, injected global, build constant, invalid URLs) |
| `webrtc.test.ts` | 15 | direct P2P: invite/reply codec + signalling state machine (no relay) |
| `relay-live.test.cjs` | 10 | **starts the real relay server** and drives two ws clients: discovery, join, movement, snapshots, chat, third-room isolation, disconnect (run directly: `node scratch/relay-live.test.cjs`) |
| `audit.cjs` | 14 | static bug audit (timers, listeners, pools, itch readiness) |
