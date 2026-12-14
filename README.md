# Voxelcraft — Browser Minecraft

A tiny Minecraft clone running entirely in the browser using Three.js.

## Features

- **Full world generation** – 160 × 64 × 160 voxel world (fBm value-noise heights) with random or seeded generation: lakes with sand beaches, snow-capped peaks, gravel pockets, oak-like trees, and seeded structures (houses, a tower, a pyramid, ruins)
- **Procedural textures** – all block textures drawn in code as 16×16 pixel art on a canvas atlas (no image assets)
- **Breaking animations** – hold LMB to break: crack stages grow on the block, it shakes, then it bursts into particles; hardness varies by block (obsidian is slow, dirt is fast)
- **Game modes** – pick on the menu (or `?mode=bedwars` / `?mode=bridge`): **Normal** creative world; **BedWars** – 4 team islands, protect your bed, collect iron/gold from generators (diamonds at mid), buy blocks/upgrades in the shop (**B**), bridge to enemy islands, break their beds, last team with a bed wins (void = death, 5s respawn while your bed lives); **The Bridge** (Hypixel-style) – two islands and a narrow bridge, score by reaching the opponent's portal, first to 5 wins. Tick **Bots** on the menu for practice opponents when playing solo (real players on the same server use team slots automatically)
- **Real physics** – AABB voxel collision, gravity, jumping, sprinting, and a fly mode
- **Persistence** – Edits saved to `localStorage 'voxelcraft-save-v1'` keyed by seed; reload on matching seed
- **Day/night cycle** – 5‑minute sky gradient, orbiting sun, fading hemi/dir lights
- **20 drifting clouds** – wrap horizontally around the world
- **Hotbar** – 10 slots (1–9 / mouse wheel), selectable block flashes label
- **Player controller** – walk/fly (F), jump (Space), sprint (Shift)
- **Block interaction** – LMB break, RMB place, MMB pick‑block
- **Pointer‑lock** – click "Play" to enter; pause on exit
- **Pause menu** – Resume, Respawn, New World
- **Splash text** – random welcome sentence on title screen

## Controls

| Action | Key / Mouse |
|---|---|
| Move forward | W |
| Move backward | S |
| Move left | A |
| Move right | D |
| Jump | Space |
| Sprint | Shift (hold) |
| Fly toggle | F |
| Break block | Hold Left Mouse Button (LMB) |
| Attack player/bot | Left Mouse Button (aim at them, in BedWars/Bridge modes) |
| Shop (BedWars) | B |
| Place block | Right Mouse Button (RMB) |
| Pick block | Middle Mouse Button (MMB) |
| Select hotbar slot | 1–9 keys or scroll wheel |
| Open pause menu | Pointer lock exit (auto) |
| Resume game | Paused → Pointer lock |
| Respawn | Paused → Player spawn + Pointer lock |
| New World | Clears save, random seed, reloads page query |

## Run

The project uses ES modules via Three.js CDN, so `file://` URLs will **not** work due to CORS/module restrictions.

1. Start a local web server from the `minecraft` directory:

   ```bash
   cd minecraft
   python -m http.server 8000
   ```

2. Open http://localhost:8000 in a browser.

   Alternatively use `npx serve` or any static‑server package.

## Project Structure

```
minecraft/
├─ index.html      – HTML structure, importmap, UI skeletons
├─ css/
│  └─ style.css    – Full‑screen gradients, MENU styling, hotbar/slot look,
                    – crosshair, pause panel, pixel‑rendering rules
├─ js/
│  ├─ main.js      – Entry point (~350 lines): renderer, scene, lighting,
│  │                – day/night, clouds, world gen, persistence,
│  │                – hotbar, player, interaction, UI loop
│  ├─ blocks.js    – BLOCK, BLOCK_DEFS, HOTBAR_BLOCKS, getBlockDef
│  ├─ textures.js  – getTileDataURL(name, size)
│  ├─ world.js     – VoxelWorld, generate, setBlock, buildMesh, dirty, spawn
│  ├─ player.js    – Player class, update, pos, fly, intersectsBlock
│  └─ interaction.js – Interaction class, update, onEdit, onPick, getSelectedBlock
└─ README.md       – This file
```

## Limitations

- **No external assets** – all geometry, textures, and terrain are generated procedurally; menu dirt background is CSS gradients
- **Fixed-size world** – one 96 × 48 × 96 island; no infinite terrain, chunks, or multiplayer
- **No saving beyond localStorage** – edits are lost if you clear site storage; no server sync
- **Simplified physics** – axis-separated AABB collision (no swimming — you sink in water and jump out; no fall damage, mobs, or block tools)
- **Mobile not supported** – pointer‑lock and keyboard controls are desktop‑oriented
- **Three.js 0.160.0** – CDN version; may need update for newer features
- **FPS varies** – depends on device; no performance throttling beyond delta clamp

## Design Notes

- The `main.js` contract imports from sibling modules (`blocks.js`, `textures.js`, `world.js`, `player.js`, `interaction.js`) – keep those in sync with the import paths used here.
- Hotbar slot class `"slot"` and selected class `"selected"` must remain exactly as named – `main.js` queries them by class.
- The importmap in `index.html` maps `three` and `three/addons/` to the CDN; do not change these URLs.