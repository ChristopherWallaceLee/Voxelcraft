# Voxelcraft Multiplayer on Render (free)

Browser-playable multiplayer: friends open a link, type a name, click Play —
everyone lands in the same voxel world, sees each other's blocky avatars, and
block breaks/places sync in real time. No Minecraft purchase needed.

## How it works (30 seconds)

```
Browser (static site, Render free)  <—  https://voxelcraft-mp.onrender.com/?mp=wss://voxelcraft-mp-relay.onrender.com/ws
   |  generates terrain locally from the seed
   v
Relay (Render free web service, Node + ws, ~50 MB RAM)
   holds: seed + player positions + block-edit list; broadcasts both
```

The server never generates terrain — every client builds the same world from
the shared seed, so the free 512 MB instance is plenty. WebSocket traffic
counts as inbound activity, so the relay stays awake **while anyone is
connected**. Empty for 15 minutes → it sleeps; the next player's Play button
waits through the ~1 minute wake-up and retries automatically.

## Try it locally first (already set up)

This folder was tested locally with the relay on port 3100 and the game on
8001. To run it yourself:

```powershell
cd minecraft-mp\server
npm install
$env:PORT=3100; node server.js          # relay

# in another terminal, from the minecraft-mp folder:
python -m http.server 8001               # game files
```

Open **http://localhost:8001/?mp=ws://localhost:3100/ws** in two browser
windows, pick different names, click Play in both — you'll see each other's
avatars and edits sync.

## Deploy to Render (two free services)

### 1) Push this folder to GitHub
`minecraft-mp/` as the repo root of its own repo (no game-copyrighted files in
here — it's our own code, public or private both fine).

### 2) Relay web service
Render dashboard → **New Web Service** → connect the repo:
- Runtime: **Node**
- Root directory: `server`
- Build command: `npm install`
- Start command: `node server.js`
- Plan: **Free**
- (Optional env: `SEED` to pin the world seed across restarts)

Render provides `PORT` automatically; the server listens on it and serves
WebSockets at path `/ws`. Copy its URL, e.g.
`https://voxelcraft-mp-relay.onrender.com` →
WebSocket URL is `wss://voxelcraft-mp-relay.onrender.com/ws`.

### 3) Static site for the game
Render dashboard → **New Static Site** → same repo:
- Build command: `echo ok` (no build step — plain HTML/JS)
- Publish directory: `.` (the repo root)

### 4) Share the link
```
https://voxelcraft-mp.onrender.com/?mp=wss://voxelcraft-mp-relay.onrender.com/ws
```
That `?mp=` parameter is how the game finds the relay. Send this exact link
to friends. (Shortcut alternative: set `DEFAULT_WS_URL` in `js/multiplayer.js`
to the `wss://…/ws` URL and redeploy the static site, then the bare URL works.)

### 5) (Optional) Keep-awake pinger
While players are connected the relay stays up by itself. To also survive
empty periods, point a free UptimeRobot HTTP monitor (every 5 min) at the
relay URL `https://voxelcraft-mp-relay.onrender.com/`. Costs ~720 of your
750 free instance-hours/month — only do this if it's your only free service.

## Limits of this v1

- Relay restart (sleep + redeploy, hours exhausted, etc.) = new seed + fresh
  world; block edits are kept in memory only. Pin `SEED` to at least keep the
  same terrain across restarts.
- Simple box avatars with name tags; no player collision (players can overlap).
- Redstone is a faithful subset, not pixel-perfect Minecraft: wire diagonally
  connects down slopes, repeaters delay 2 ticks and lock by side repeaters,
  comparators compare/subtract (right-click to toggle), pistons push/pull up
  to 12 blocks, observers pulse on changes, torches invert, TNT explodes.
  No rails, hoppers, dispensers, or note blocks yet. Small components
  (wire/torches) are destroyed when a piston pushes through them.
- Same-world terrain is identical for everyone (deterministic generation);
  edits sync live, late joiners catch up from the relay's edit list (last
  5000 edits kept).

## Controls

| Action | Input |
|---|---|
| Chat | **T** or Enter opens chat (Enter sends, Esc cancels) |
| Inventory | **E** toggles (click a palette block, then a hotbar slot to assign it) |
| Use lever / button / comparator | Right-click it |
| Place block (directional blocks face where you look) | Right-click a face |
| Break block | Left-click |
| Pick block | Middle-click |
| Fly toggle | F |
| Hotbar | 1–9 or mouse wheel |

Hotbar redstone kit (slots 11+): wire, lever, stone button, pressure plate,
redstone torch, repeater, comparator, piston, sticky piston, lamp, block of
redstone, observer, daylight sensor, TNT, slime block. Wire carries 0–15
power (decays 1 per block); lamps light when powered; pistons push lines of
blocks when lever-powered from any side, and face up/down too when you aim
up/down while placing. Expect the relay restart to reset
redstone *state* (levels recompute from blocks, which persist as edits).

## Troubleshooting

- **Play button sits on "Connecting…"** → relay asleep (first join after
  15+ min idle): wait ~1 min, it retries automatically for 75 s. Still
  failing? Check the relay service is **Live** and start-command logs show
  `Voxelcraft relay listening`.
- **"Multiplayer connect failed"** → `?mp=` URL wrong (must be `wss://…/ws`
  for the deployed relay, note the `/ws` suffix and `wss://` not `https://`).
- **Different worlds per player** → someone opened the bare static URL
  without `?mp=` (single-player mode with their own seed). Always share the
  full link from step 4.
- **Name already taken / invisible other player** → reload; avatars appear
  on join broadcasts, position updates arrive 10×/second.
