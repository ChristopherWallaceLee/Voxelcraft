# Voxelcraft Multiplayer on Render — the school-link setup

End goal: **one link** you open in any browser (school PC, friend's phone,
anything — nothing to install) and you're in the same multiplayer voxel
world with chat + redstone.

The link looks like this (yours will have your real service names):

```
https://voxelcraft-mp.onrender.com/?mp=wss://voxelcraft-mp-relay.onrender.com/ws
```

That link is two free Render services:
1. **Static site** (`voxelcraft-mp`) — serves the game files. Never sleeps.
2. **Relay** (`voxelcraft-mp-relay`) — tiny Node WebSocket server holding the
   world seed, player positions, block edits, and chat. Sleeps when empty
   (see "First player of the day" below).

Everything below is a one-time ~15 minute setup. At school you only ever
open the finished link.

---

## Part 1 — Push this repo to GitHub (5 min)

This folder is already a git repo with everything committed.

1. Go to **github.com** → **+** → **New repository**.
2. Name it `voxelcraft-mp`. Visibility: **Public or Private — both work**
   (this code is entirely ours; no borrowed game files).
   Don't add an extra README (uploading this folder). Create.
3. Open a **new PowerShell** window and run:
   ```powershell
   cd "C:\Users\chris\OneDrive\Documents\Default Project\minecraft-mp"
   git remote add origin https://github.com/YOURNAME/voxelcraft-mp.git
   git push -u origin main
   ```
   (Git is installed on this PC now. If GitHub asks to sign in in the
   browser, do that — it's you logging into your own account.)
4. ✅ **Checkpoint:** refresh the repo page — you can see `index.html`,
   `server/server.js`, and `render.yaml`.

## Part 2 — Create the relay (the multiplayer brain)

1. Go to **dashboard.render.com** → sign up / sign in (easiest: "Continue
   with GitHub").
2. Click **New +** → **Web Service**.
3. Connect the `voxelcraft-mp` repo (grant access if asked).
4. Fill the form exactly like this:
   - **Name:** `voxelcraft-mp-relay`
   - **Region:** closest to you
   - **Branch:** `main`
   - **Runtime:** `Node`
   - **Root Directory:** `server`
   - **Build Command:** `npm install`
   - **Start Command:** `node server.js`
   - **Instance Type / Plan:** **Free**
5. Optional but recommended: under **Advanced → Environment Variables**, add
   `SEED` = `777`. This pins the same terrain after every restart (block
   edits still reset when the relay restarts — see below).
6. Click **Create Web Service**. Wait 2–3 minutes until it says **Live**
   (first deploy also takes a bit while npm installs the one dependency).
7. Copy the service URL from the top of the page. It looks like:
   `https://voxelcraft-mp-relay-xxxx.onrender.com`
   (Render may add random letters if the name was taken — use *your* exact one.)

✅ **Checkpoint:** opening that relay URL in a browser shows the text
"Voxelcraft multiplayer relay. Connect via WebSocket at /ws".

## Part 3 — Create the game site

1. Render dashboard → **New +** → **Static Site**.
2. Same repo `voxelcraft-mp`.
3. **Name:** `voxelcraft-mp`
4. **Build Command:** `echo ok`
5. **Publish Directory:** `.`
6. Create. Copy its URL, e.g. `https://voxelcraft-mp-xxxx.onrender.com`.

(Shortcut for Parts 2+3 together: Render → **New + → Blueprint**, paste your
repo URL — the included `render.yaml` creates both services identically.)

✅ **Checkpoint:** opening the static URL shows the game menu (VOXELCRAFT
title over a voxel landscape). In single-player it already works here —
multiplayer connects in the next step.

## Part 4 — Build your shareable link and test it

Paste together:

```
https://<YOUR-STATIC-URL>/?mp=wss://<YOUR-RELAY-URL>/ws
```

Example with made-up suffixes:
`https://voxelcraft-mp-ab12.onrender.com/?mp=wss://voxelcraft-mp-relay-ab12.onrender.com/ws`

1. Open that exact link. Type a **Name**, click **Play**.
2. The button changes to "Connecting… (a sleeping server takes ~1 min to
   wake)". **This is normal the first time after the relay has been idle**
   — free services sleep after 15 quiet minutes and take ~1 minute to wake.
   Just wait; it retries by itself.
3. You should spawn into the world. Open the same link in a **second
   browser window** (or send it to a friend): second player appears as a
   blocky avatar with a name tag. Press **T** to chat. Break a block and
   watch it break in the other window.

✅ **Checkpoint:** two windows see each other, chat works, edits sync.

## Part 5 — First player of the day (read this once)

- The relay sleeps when nobody's connected for 15 minutes. The first person
  to click Play each day waits ~1 minute extra. Everyone after that is instant.
- If you want it to *never* sleep: make a free account at **uptimerobot.com**,
  add an HTTP monitor on your **relay URL** (`https://<relay>.onrender.com/`)
  every 5 minutes. Cost: ~720 of your 750 free instance-hours/month, so this
  must be your only always-on free web service. Optional.
- Relay restarts (sleep is fine, but a redeploy/restart) reset block edits;
  with `SEED=777` the terrain itself comes back identical.

## Part 6 — At school

1. Open the Part 4 link in the school browser. Nothing to install.
2. Type your name → Play → wait through the one wake-up if needed.
3. Share the same link with friends; everyone picks a name and joins the
   same world. Press **T** to chat.

If the page loads but Play hangs on "Connecting…" for over 2 minutes at
school, the school network may be blocking WebSocket connections — try a
phone hotspot once to confirm it's the network, not the game.

## Troubleshooting

- **Relay URL shows the "Voxelcraft multiplayer relay" text** = relay is
  alive. If instead it shows a Render loading/error page, wait 1 minute
  (it's waking) or check the relay's Logs for `listening`.
- **Different worlds in two windows** = someone used the bare static URL
  without `?mp=…`. Always use the full Part 4 link.
- **Connect failed immediately** = the `?mp=` value is wrong: must start
  `wss://` (not `https://`) and end with `/ws`.
- **Static site 404s** = publish directory must be `.` (repo root), because
  `index.html` lives there.
