// main.js – VoxelCraft core entry point
// ------------------------------------------------------------
// Wires together world, player, interaction and UI.
// Follows the contract described in the prompt.
//
// Modules (import paths relative to this file):
//   blocks.js:   BLOCK, BLOCK_DEFS, HOTBAR_BLOCKS, getBlockDef
//   textures.js: getTileDataURL
//   world.js:    VoxelWorld, WORLD_X, WORLD_Y, WORLD_Z, WATER_LEVEL
//   player.js:   Player
//   interaction.js: Interaction

import * as THREE from "three";
import { BLOCK, BLOCK_DEFS, HOTBAR_BLOCKS, getBlockDef, dirFromYaw, dirFromLook } from "./blocks.js";
import { getTileDataURL } from "./textures.js";
import { VoxelWorld, WORLD_X, WORLD_Y, WORLD_Z, WATER_LEVEL } from "./world.js";
import { Player } from "./player.js";
import { Interaction } from "./interaction.js";
import { Multiplayer, DEFAULT_WS_URL } from "./multiplayer.js";
import { RedstoneEngine } from "./redstone.js";
import { InventoryUI } from "./inventory.js";
import { GameModes } from "./modes.js";

// ------------------------------------------------------------
// UI helpers
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

// ------------------------------------------------------------
// Global state
let selectedSlot = 0;           // index in hotbarBlocks (0..8, Minecraft-style 9 slots)
let hotbarBlocks = HOTBAR_BLOCKS.slice(0, 9); // exactly 9 slots, mutable copy
let editsMap = new Map();       // "x,y,z" -> block id
let saveTimeout = null;
let started = false;
let lastInfoUpdate = 0;
let mp = null;
let applyingRemote = false;
let mpPosTimer = 0;
let lastWsUrl = null;
let lastName = null;
let gamemodes = null;
let pendingArenaShift = 0;
let redstone = null;
let daySignal = 0;
let chatting = false;
let inventoryUI = null;
let inventoryOpen = false;
let clock = new THREE.Clock();
let fpsCounter = { frames: 0, time: 0 };

// ------------------------------------------------------------
// 1. Renderer & Scene
const appDiv = $("#app");
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
appDiv.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog("#87ceeb", 20, 200);
scene.background = new THREE.Color("#87ceeb");

// Camera: fov 75, positioned above centre
const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
camera.position.set(WORLD_X / 2, WORLD_Y + 10, WORLD_Z / 2);

// ------------------------------------------------------------
// 2. Lighting + Day‑cycle
const hemiLight = new THREE.HemisphereLight(0xffffff, 0x444444, 0.8);
scene.add(hemiLight);
const dirLight = new THREE.DirectionalLight(0xffffff, 0.6);
scene.add(dirLight);

// Sun mesh – a yellow box orbiting the world centre
const sunGeom = new THREE.BoxGeometry(5, 5, 5);
const sunMat = new THREE.MeshBasicMaterial({ color: 0xffff00 });
const sunMesh = new THREE.Mesh(sunGeom, sunMat);
scene.add(sunMesh);

let dayStart = performance.now();
const DAY_DURATION = 5 * 60 * 1000; // 5 minutes in ms

function updateDayCycle() {
  const elapsed = (performance.now() - dayStart) % DAY_DURATION;
  const t = elapsed / DAY_DURATION; // 0‑1
  // Sky colour: day → sunset → night → sunrise
  const dayColor = new THREE.Color("#87ceeb");
  const sunsetColor = new THREE.Color("#ff9a5c");
  const nightColor = new THREE.Color("#0b1026");
  let sky;
  if (t < 0.35) {
    sky = dayColor.clone().lerp(sunsetColor, t / 0.35);
  } else if (t < 0.65) {
    sky = sunsetColor.clone().lerp(nightColor, (t - 0.35) / 0.30);
  } else {
    sky = nightColor.clone().lerp(dayColor, (t - 0.65) / 0.35);
  }
  scene.background.set(sky);
  scene.fog.color.set(sky);

  // Light intensity never below ~0.3 for night
  const intensity = Math.max(0.3, 0.7 * Math.cos(t * Math.PI * 2));
  hemiLight.intensity = intensity;
  dirLight.intensity = intensity * 0.8;
  daySignal = Math.max(0, Math.min(15, Math.round(((intensity - 0.3) / 0.4) * 15)));

  // Sun orbit: radius slightly larger than world diagonal
  const radius = Math.max(WORLD_X, WORLD_Z) * 0.8;
  const angle = t * Math.PI * 2;
  sunMesh.position.set(
    WORLD_X / 2 + Math.cos(angle) * radius,
    WORLD_Y + 30 + Math.sin(angle) * radius,
    WORLD_Z / 2
  );
}

// ------------------------------------------------------------
// 3. ~20 translucent cloud boxes y=WORLD_Y+10 drifting +x wrap
const cloudGroup = new THREE.Group();
scene.add(cloudGroup);
function createClouds() {
  const cloudGeom = new THREE.BoxGeometry(12, 4, 12);
  const cloudMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5 });
  for (let i = 0; i < 20; i++) {
    const mesh = new THREE.Mesh(cloudGeom, cloudMat);
    mesh.position.set(
      Math.random() * WORLD_X,
      WORLD_Y + 10,
      Math.random() * WORLD_Z
    );
    cloudGroup.add(mesh);
  }
}
createClouds();
function updateClouds(dt) {
  cloudGroup.children.forEach((c) => {
    c.position.x += dt * 0.5; // slow drift toward +x
    c.position.z += dt * 0.3;
    // wrap around world bounds
    if (c.position.x > WORLD_X) c.position.x -= WORLD_X;
    if (c.position.z > WORLD_Z) c.position.z -= WORLD_Z;
  });
}

// ------------------------------------------------------------
// 4. World + persistence
const world = new VoxelWorld();

// Seed resolution: ?seed= wins else #seed-input else random int
function getSeedFromURL() {
  const match = location.search.match(/[?&]seed=([^&]+)/i);
  return match ? decodeURIComponent(match[1]) : null;
}
let seed = getSeedFromURL();

// Mode & bots resolution from URL or UI
function getModeFromURL() {
  const match = location.search.match(/[?&]mode=([^&]+)/i);
  return match ? match[1].toLowerCase() : null;
}
function getBotsFromURL() {
  const match = location.search.match(/[?&]bots=([^&]+)/i);
  return match ? match[1] === '1' : null;
}
function resolveMode() {
  return urlMode || ($('#mode-select')?.value || 'normal').toLowerCase();
}
function resolveBots() {
  if (urlBots !== null) return urlBots;
  const toggle = $('#bots-toggle');
  return toggle ? toggle.checked : false;
}
function resolveTeamSize() {
  const fromUrl = location.search.match(/[?&]teamsize=([^&]+)/i);
  const raw = fromUrl ? fromUrl[1] : ($('#team-size-select')?.value || '1');
  const n = parseInt(raw, 10);
  return Number.isFinite(n) ? Math.max(1, Math.min(3, n)) : 1;
}
const urlMode = getModeFromURL();
const urlBots = getBotsFromURL();

// Global mode state (resolved after menu mounts)
let currentMode = urlMode || 'normal';
let currentBots = urlBots !== null ? urlBots : false;
let currentTeamSize = 1;
if (!seed) {
  const inputVal = $("#seed-input")?.value?.trim();
  seed = inputVal || Math.random().toString(36).substring(2, 10);
}
// World hashes seeds with `>>> 0`, which collapses any string to 0 —
// convert the display seed to a stable 32-bit int before generating.
function seedToInt(s) {
  s = String(s);
  if (/^-?\d+$/.test(s)) return parseInt(s, 10) | 0;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h | 0;
}
world.generate(seedToInt(seed));

// Monkey‑patch setBlock to record edits; debounce 500ms save to localStorage
const originalSetBlock = world.setBlock.bind(world);
world.setBlock = (x, y, z, id) => {
  const key = `${x},${y},${z}`;
  if (id === 0) {
    editsMap.delete(key);
  } else {
    editsMap.set(key, id);
  }
  saveSoon();
  if (!applyingRemote && mp && mp.connected) mp.sendEdit(x, y, z, id);
  const result = originalSetBlock(x, y, z, id);
  if (redstone) redstone.notify(x, y, z);
  return result;
};

function saveSoon() {
  if (saveTimeout) clearTimeout(saveTimeout);
  saveTimeout = setTimeout(() => {
    const data = {
      seed,
      edits: Array.from(editsMap.entries()), // [[key, id], ...]
    };
    localStorage.setItem("voxelcraft-save-v1", JSON.stringify(data));
  }, 500);
}

function loadSavedEdits() {
  const raw = localStorage.getItem("voxelcraft-save-v1");
  if (!raw) return;
  try {
    const { seed: savedSeed, edits } = JSON.parse(raw);
    if (savedSeed !== seed) return;
    edits.forEach(([key, id]) => {
      const [x, y, z] = key.split(",").map(Number);
      originalSetBlock(x, y, z, id);
    });
    // re‑populate editsMap for future saves
    editsMap = new Map(edits);
  } catch (_) {}
}
loadSavedEdits();

// ------------------------------------------------------------
// 5. Hotbar UI
function buildHotbar() {
  const hotbarDiv = $("#hotbar");
  hotbarDiv.innerHTML = "";
  hotbarBlocks.slice(0, 9).forEach((id, idx) => { // Minecraft hotbar: exactly 9 slots
    const slot = document.createElement("div");
    slot.className = "slot" + (idx === selectedSlot ? " selected" : "");
    slot.dataset.idx = idx;
    const def = getBlockDef(id);
    if (def) {
      const tex = getTileDataURL(def.tiles.side || def.tiles.top);
      const img = document.createElement("img");
      img.src = tex;
      slot.appendChild(img);
    }
    const num = document.createElement("span");
    num.textContent = idx + 1;
    slot.appendChild(num);
    hotbarDiv.appendChild(slot);
  });
}
buildHotbar();

function flashSelectedLabel(name) {
  const label = $("#selected-label");
  label.textContent = name;
  label.style.transition = "opacity 0.2s";
  label.style.opacity = "1";
  setTimeout(() => { label.style.opacity = "0"; }, 1200);
}

function selectSlot(idx) {
  // wrap around the 9 hotbar slots (Minecraft-style)
  selectedSlot = ((idx % 9) + 9) % 9;
  buildHotbar();
  inventoryUI?.renderHotbarRow();
  const def = getBlockDef(hotbarBlocks[selectedSlot]);
  flashSelectedLabel(def ? def.name : "Empty");
}

// Click on a hotbar slot
$("#hotbar").addEventListener("click", (e) => {
  const slot = e.target.closest(".slot");
  if (!slot) return;
  const idx = Number(slot.dataset.idx);
  selectSlot(idx);
});

// Keyboard digits 1‑9 (only when not focused on an input)
window.addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT") return;
  if (e.key >= "1" && e.key <= "9") {
    selectSlot(parseInt(e.key) - 1);
  }
});

// Mouse wheel – cycle slots (only when pointer is locked, per spec)
window.addEventListener("wheel", (e) => {
  // The spec says "only when pointerLocked"; we gate on global pointerLockState
  if (!document.pointerLockElement) return;
  if (e.deltaY < 0) selectSlot(selectedSlot - 1);
  else if (e.deltaY > 0) selectSlot(selectedSlot + 1);
});

function onPick(blockId) {
  if (currentMode !== "normal") return; // no block picking in BedWars/Bridge
  // If the picked block is in the hotbar, switch selection to it;
  // otherwise replace the current slot's block & icon.
  if (HOTBAR_BLOCKS.slice(0, 9).includes(blockId)) {
    const newIdx = HOTBAR_BLOCKS.indexOf(blockId);
    selectSlot(newIdx);
  } else {
    hotbarBlocks[selectedSlot] = blockId;
    const def = getBlockDef(blockId);
    if (!def) return;
    const tex = getTileDataURL(def.tiles.side || def.tiles.top);
    const slotEl = $(`#hotbar .slot[data-idx='${selectedSlot}'] img`);
    if (slotEl) slotEl.src = tex;
    flashSelectedLabel(def.name);
  }
}

// ------------------------------------------------------------
// 6. Player + Interaction
// Placement guard: a cell intersecting any OTHER player's hitbox (remote
// players by latest synced position, bots by theirs) can't be built into.
function cellOccupiedByAnyone(x, y, z) {
  const hit = (px, py, pz, h) =>
    x < px + 0.3 && x + 1 > px - 0.3 && y < py + h && y + 1 > py && z < pz + 0.3 && z + 1 > pz - 0.3;
  try {
    if (mp && mp.players && typeof mp.players.forEach === 'function') {
      let found = false;
      mp.players.forEach((e) => {
        if (found || !e || !e.target) return;
        if (hit(e.target.x, e.target.y, e.target.z, e.crouch ? 1.5 : 1.8)) found = true;
      });
      if (found) return true;
    }
    if (gamemodes && gamemodes.bots) {
      for (const b of gamemodes.bots) {
        if (b && b.hp > 0 && !(b.respawn > 0) && b.pos && hit(b.pos.x, b.pos.y, b.pos.z, 1.8)) return true;
      }
    }
  } catch {}
  return false;
}

const player = new Player(camera, world);
const interaction = new Interaction(world, camera, scene, {
  player,
  onEdit: saveSoon,
  onPick,
  onAttack: () => gamemodes?.onAttack() ?? false,
  onBowDown: () => gamemodes?.bowDown() ?? false,
  onBowRelease: (chargeSec) => gamemodes?.bowRelease(chargeSec) ?? false,
  onConsumeItem: (id) => (id === BLOCK.GOLDEN_APPLE ? (gamemodes?.eatStart() ?? false) : false),
  onEatRelease: (chargeSec) => gamemodes?.eatRelease(chargeSec) ?? false,
  canPlaceAt: (x, y, z) => gamemodes?.canPlaceAt(x, y, z) ?? true,
  cellOccupiedByPlayer: (x, y, z) => cellOccupiedByAnyone(x, y, z),
  getBreakSpeed: () => gamemodes?.breakSpeed?.() ?? 1,
  getSelectedBlock: () => hotbarBlocks[selectedSlot],
  getFacingDir: () => dirFromYaw(player.yaw),
  getFacingDir6: () => { const d = player.getDirection(); return dirFromLook(d.x, d.y, d.z); },
  onUseBlock: (x, y, z, id) => useBlock(x, y, z, id),
});

// ------------------------------------------------------------
// 6a. First-person held-item viewmodel (bottom-right of screen):
// sword swing animation on LMB, animated bow pull-back while drawing.
scene.add(camera);
const viewmodel = new THREE.Group();
camera.add(viewmodel);
function _vmTexture(tile) {
  const img = new Image();
  const t = new THREE.Texture(img);
  img.onload = () => { t.needsUpdate = true; };
  img.src = getTileDataURL(tile, 128);
  return t;
}
function _vmPlane(tile, size) {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    new THREE.MeshBasicMaterial({ map: _vmTexture(tile), transparent: true, side: THREE.DoubleSide })
  );
  m.renderOrder = 999;
  return m;
}
const vmSword = _vmPlane('diamond_sword', 0.55);
const vmBow = new THREE.Group();
const vmBowMesh = _vmPlane('bow', 0.62);
vmBow.add(vmBowMesh);
const vmArrow = new THREE.Mesh(
  new THREE.BoxGeometry(0.035, 0.035, 0.55),
  new THREE.MeshBasicMaterial({ color: 0x8a6a3b })
);
vmArrow.position.set(0.22, 0, -0.05); // nocked, pointing forward (-z)
vmBow.add(vmArrow);
const vmApple = _vmPlane('golden_apple', 0.5);
viewmodel.add(vmSword, vmBow, vmApple);
let vmSwingT = 99; // seconds since last sword swing (big = idle)
document.addEventListener('mousedown', (e) => {
  if (e.button !== 0 || !started || document.pointerLockElement == null) return;
  if (hotbarBlocks[selectedSlot] === BLOCK.SWORD) vmSwingT = 0;
});
// Keyboard left click (',') plays the same sword swing animation.
document.addEventListener('keydown', (e) => {
  if (!e || e.code !== 'Comma' || e.repeat || !started || document.pointerLockElement == null) return;
  if (hotbarBlocks[selectedSlot] === BLOCK.SWORD) vmSwingT = 0;
});
function updateViewmodel(dt) {
  const held = hotbarBlocks[selectedSlot];
  const spectating = !!(gamemodes && gamemodes.spectator);
  const showVm = started && !spectating;
  vmSword.visible = showVm && held === BLOCK.SWORD;
  if (vmSword.visible) {
    vmSwingT += dt;
    const p = Math.min(1, vmSwingT / 0.28);
    const swing = p < 1 ? Math.sin(p * Math.PI) : 0;
    const bob = Math.sin(performance.now() * 0.0022) * 0.012;
    vmSword.position.set(0.44 - swing * 0.28, -0.42 + swing * 0.3 + bob, -0.75);
    vmSword.rotation.set(-0.25 - swing * 1.3, 0.2, 0.45 + swing * 0.9);
  }
  const showApple = showVm && held === BLOCK.GOLDEN_APPLE;
  vmApple.visible = showApple;
  if (showApple) {
    const eating = !!(gamemodes && gamemodes._eatCharging);
    if (eating) {
      // Raised toward the mouth and bobbing while eating (1.6s).
      vmApple.position.set(0.08, -0.3 + Math.sin(performance.now() * 0.02) * 0.015, -0.55);
      vmApple.rotation.set(-0.2, 0, Math.sin(performance.now() * 0.015) * 0.2);
    } else {
      vmApple.position.set(0.44, -0.42, -0.75);
      vmApple.rotation.set(-0.2, 0.2, 0.3);
    }
  }
  const showBow = showVm && held === BLOCK.BOW;
  vmBow.visible = showBow;
  if (showBow) {
    const f = gamemodes && typeof gamemodes.bowChargeFraction === 'function' ? gamemodes.bowChargeFraction() : 0;
    // Pull-back: bow draws toward the camera and tilts as charge builds.
    vmBow.position.set(0.42 - f * 0.05, -0.34 + f * 0.06, -0.72 - f * 0.04);
    vmBow.rotation.set(0, 0.1, 0.12 + f * 0.25);
    // Nocked arrow (visible with ammo) pulls back with the string.
    vmArrow.visible = !gamemodes || (gamemodes.arrowCount || 0) > 0 || gamemodes._bowCharging;
    vmArrow.position.z = -0.05 + f * 0.22;
  }
}

// ------------------------------------------------------------
// 6b. Multiplayer (optional): connects only if a relay URL is configured
// (the ?mp=wss://... query param, or DEFAULT_WS_URL in multiplayer.js).
mp = new Multiplayer(scene);
mp.onRemoteEdit = (x, y, z, id) => {
  applyingRemote = true;
  world.setBlock(x, y, z, id); // patched wrapper records it, flag stops re-broadcast
  applyingRemote = false;
};
mp.onDisconnect = () => {
  if (started) document.exitPointerLock(); // lockchange handler shows pause menu
};
mp.onChat = (name, text) => addChatMessage(name, text, false);
function applyRedstate(m) {
  if (!redstone || !m) return;
  if (m.kind === 'compMode') redstone.setComparatorMode(m.x, m.y, m.z, m.mode);
  else if (m.kind === 'repDelay') redstone.setRepeaterDelay(m.x, m.y, m.z, m.mode);
  else if (m.kind === 'dayInv') redstone.setDaylightInverted(m.x, m.y, m.z, !!m.mode);
}
mp.onRedstate = (m) => applyRedstate(m);

inventoryUI = new InventoryUI({
  paletteIds: HOTBAR_BLOCKS,
  getHotbarBlocks: () => hotbarBlocks.slice(0, 9),
  getSelectedSlot: () => selectedSlot,
  onAssign: (slotIdx, blockId) => {
    if (currentMode !== "normal" || slotIdx < 0 || slotIdx > 8) return;
    hotbarBlocks[slotIdx] = blockId;
    buildHotbar();
    inventoryUI.renderHotbarRow();
    flashSelectedLabel(getBlockDef(blockId).name);
  },
  // Rearranging existing hotbar items (pick up / swap / put back). Allowed
  // in every mode — it only moves items already in the slots (the palette
  // itself stays locked outside Normal, see onAssign above).
  onSetSlot: (slotIdx, blockId) => {
    if (slotIdx < 0 || slotIdx > 8) return;
    hotbarBlocks[slotIdx] = blockId;
    buildHotbar();
    inventoryUI?.renderHotbarRow();
  },
  onSelectSlot: (i) => selectSlot(i),
});

function openInventory() {
  if (!started || inventoryOpen || chatting || !inventoryUI) return;
  // Arena modes may open the inventory too, but only to rearrange items
  // already in the hotbar — the block palette stays disabled there.
  inventoryOpen = true;
  player.keys.clear();
  document.exitPointerLock?.(); // lockchange handler skips pause while inventory is open
  inventoryUI.setPaletteEnabled(currentMode === "normal"); // no block menu in BedWars/Bridge
  inventoryUI.open();
}
function closeInventory() {
  if (!inventoryOpen) return;
  inventoryOpen = false;
  inventoryUI?.close();
  relockPointer();
}

// ------------------------------------------------------------
// 6c. Redstone engine + chat UI
redstone = new RedstoneEngine(world, {
  setBlock: (x, y, z, id) => world.setBlock(x, y, z, id),
  getPlayerCells: () => {
    const cells = [{ x: player.pos.x, y: player.pos.y, z: player.pos.z }];
    if (mp) for (const p of mp.players.values()) {
      cells.push({ x: p.group.position.x, y: p.group.position.y, z: p.group.position.z });
    }
    return cells;
  },
  getDaySignal: () => daySignal,
});

function useBlock(x, y, z, id) {
  if (id === BLOCK.LEVER_OFF) world.setBlock(x, y, z, BLOCK.LEVER_ON);
  else if (id === BLOCK.LEVER_ON) world.setBlock(x, y, z, BLOCK.LEVER_OFF);
  else if (id === BLOCK.BUTTON_STONE || id === BLOCK.BUTTON_WOOD ||
           id === BLOCK.BUTTON_STONE_PRESSED || id === BLOCK.BUTTON_WOOD_PRESSED) {
    redstone?.pressButton(x, y, z);
  } else if (id >= BLOCK.COMPARATOR_N && id <= BLOCK.COMPARATOR_W) {
    const mode = redstone?.toggleComparatorMode(x, y, z);
    if (mode != null && mp?.connected) mp.sendRedstate(x, y, z, mode);
  } else if (id >= BLOCK.COMPARATOR_ON_N && id <= BLOCK.COMPARATOR_ON_W) {
    const mode = redstone?.toggleComparatorMode(x, y, z);
    if (mode != null && mp?.connected) mp.sendRedstate(x, y, z, mode);
  } else if (getBlockDef(id)?.name?.startsWith('Redstone Repeater')) {
    const setting = redstone?.cycleRepeaterDelay(x, y, z);
    if (setting != null && mp?.connected) mp.sendRedstateKind('repDelay', x, y, z, setting);
  } else if (id === BLOCK.DAYLIGHT_SENSOR) {
    const inv = redstone?.toggleDaylightInverted(x, y, z);
    if (inv != null && mp?.connected) mp.sendRedstateKind('dayInv', x, y, z, inv);
  }
}

// --- Chat -------------------------------------------------------------------
const chatEl = $("#chat");
const chatInput = $("#chat-input");
function addChatMessage(name, text, self = false) {
  if (!chatEl) return;
  const row = document.createElement("div");
  row.className = "msg";
  const who = document.createElement("span");
  who.textContent = name;
  who.style.color = self ? "#7dd87d" : "#ffd75e";
  const body = document.createElement("span");
  body.textContent = ": " + text;
  row.append(who, body);
  chatEl.appendChild(row);
  while (chatEl.children.length > 12) chatEl.firstChild.remove();
  setTimeout(() => { row.style.opacity = "0.35"; }, 10000);
}
function relockPointer() {
  try {
    const p = renderer.domElement.requestPointerLock();
    if (p && p.catch) p.catch(() => {});
  } catch {}
}
function openChat() {
  if (!started || chatting || !chatInput) return;
  chatting = true;
  player.keys.clear();
  document.exitPointerLock?.(); // pointerlockchange handler skips pause while chatting
  chatInput.classList.remove("hidden");
  chatInput.value = "";
  chatInput.focus();
}
function closeChat(sendMsg) {
  if (!chatting) return;
  const text = chatInput.value.trim();
  chatting = false;
  chatInput.classList.add("hidden");
  chatInput.blur();
  if (sendMsg && text) {
    // Slash commands are never echoed/displayed as chat (the relay handles
    // them privately — replies, when successful, come back as SERVER chat).
    if (!text.startsWith("/")) addChatMessage(mp?.name || lastName || "Player", text, true);
    if (mp?.connected) mp.sendChat(text);
  }
  relockPointer();
}
window.addEventListener("keydown", (e) => {
  if (inventoryOpen) {
    if (e.code === "KeyE" || e.code === "Escape") { e.preventDefault(); closeInventory(); }
    return;
  }
  if (chatting) {
    if (e.code === "Enter" || e.code === "NumpadEnter") { e.preventDefault(); closeChat(true); }
    else if (e.code === "Escape") { e.preventDefault(); closeChat(false); }
    return;
  }
  if (!started || document.activeElement?.tagName === "INPUT") return;
  if (e.code === "KeyE") {
    e.preventDefault();
    openInventory();
    return;
  }
  if (e.code === "KeyT" || e.code === "Enter" || e.code === "NumpadEnter") {
    e.preventDefault();
    openChat();
  }
});
renderer.domElement.addEventListener("click", () => {
  if (started && !chatting && !inventoryOpen && !document.pointerLockElement) relockPointer();
});

// GameModes (BedWars / The Bridge): created lazily, started on Play, and
// restarted after a multiplayer reconnect so the arena rebuilds cleanly.
function ensureGameModes() {
  if (gamemodes) return gamemodes;
  gamemodes = new GameModes({
    world, player, scene, camera, mp,
    rawSetBlock: originalSetBlock,
    sendEvent: (t, d) => mp?.sendEvent?.(t, d),
    onChat: (n, t) => addChatMessage(n, t, false),
    getHotbarBlocks: () => hotbarBlocks,
    setHotbarSlot: (i, id) => { if (i < 0 || i > 8) return; hotbarBlocks[i] = id; buildHotbar(); inventoryUI?.renderHotbarRow(); },
    getSelectedSlot: () => selectedSlot,
    selectSlot: (i) => selectSlot(i),
    exitPointerLock: () => document.exitPointerLock?.(),
    relockPointer: () => relockPointer(),
  });
  mp.onEvent = (t, d) => gamemodes?.onRemoteEvent?.(t, d);
  return gamemodes;
}
function startCurrentMode(opts = {}) {
  const mode = resolveMode();
  currentMode = mode;
  currentBots = resolveBots();
  currentTeamSize = opts.teamSize !== undefined && opts.teamSize !== null ? Math.max(1, Math.min(3, parseInt(opts.teamSize, 10) || 1)) : resolveTeamSize();
  if (mode === "normal") return false;
  ensureGameModes().start(mode, { bots: currentBots, teamSize: currentTeamSize, initialShift: opts.initialShift || 0 });
  return true;
}

// Connect to the relay, adopt its seed + catch-up edits, spawn in. Resolves
// true on success, false when no relay URL is configured (single-player).
async function connectMultiplayer() {
  const mpParam = new URLSearchParams(location.search).get("mp");
  const isLocalHost = location.hostname === "localhost" || location.hostname === "127.0.0.1";
  // On localhost, default to the local relay (node server/server.js on
  // port 3000) so Play connects multiplayer out of the box; if that relay
  // isn't running, fall back to single-player instead of hanging.
  const autoLocal = !mpParam && !DEFAULT_WS_URL && isLocalHost;
  const wsUrl = mpParam || DEFAULT_WS_URL || (isLocalHost ? "ws://localhost:3000/ws" : "");
  if (!wsUrl) return false;
  const savedName = localStorage.getItem("voxelcraft-name") || "";
  const inputName = $("#player-name")?.value?.trim() || "";
  const name = inputName || savedName || lastName || `Player${Math.floor(Math.random() * 900 + 100)}`;
  const pin = $("#pin-input")?.value?.trim() || "";
  localStorage.setItem("voxelcraft-name", name);
  lastWsUrl = wsUrl;
  lastName = name;
  let welcome = null;
  let lastErr = null;
  // Localhost auto-connect: try 3100 FIRST (this project's usual relay,
  // and the port in our ?mp= test links) — running two relays splits
  // players across instances where they can't see each other. Falls back
  // to 3000 (`node server.js` default) if 3100 has no relay.
  const urlsToTry = autoLocal ? [...new Set(["ws://localhost:3100/ws", wsUrl])] : [wsUrl];
  for (const url of urlsToTry) {
    try {
      welcome = await mp.connect(url, name, autoLocal ? 6000 : undefined, pin);
      lastWsUrl = url;
      break;
    } catch (err) {
      if (err && err.denied) throw err; // whitelist/PIN denial: show reason, no fallback
      lastErr = err;
    }
  }
  if (!welcome) {
    if (autoLocal) {
      console.warn("[mp] local relay not running (node server/server.js), continuing single-player:", lastErr);
      return false;
    }
    throw lastErr;
  }
  pendingArenaShift = welcome.arenaShift || 0;
  seed = String(welcome.seed);
  world.generate(seedToInt(seed));
  if (redstone) redstone.rescan();
  editsMap.clear();
  applyingRemote = true;
  for (const e of welcome.edits || []) world.setBlock(e.x, e.y, e.z, e.id);
  applyingRemote = false;
  for (const r of welcome.redstates || []) applyRedstate(r);
  for (const c of welcome.chats || []) addChatMessage(c.name, c.text, false);
  mp.adoptPlayers(welcome.players);
  player.spawn();
  for (const ev of welcome.events || []) gamemodes?.onRemoteEvent?.(ev.type, ev.data);
  if (gamemodes?.isActive()) startCurrentMode({ initialShift: pendingArenaShift }); // rebuild arena cleanly on (re)connect
  return true;
}

// Menu room panel: PIN field + whitelist status from the relay's
// /status.json (booleans/names only — the PIN code is never sent here).
function relayHttpBase() {
  const mpParam = new URLSearchParams(location.search).get("mp");
  const isLocalHost = location.hostname === "localhost" || location.hostname === "127.0.0.1";
  const raw = mpParam || DEFAULT_WS_URL || (isLocalHost ? "ws://localhost:3100/ws" : "");
  if (!raw) return null;
  return raw.replace(/^wss:/, "https:").replace(/^ws:/, "http:").replace(/\/ws\/?$/, "");
}
async function pollRoomStatus() {
  const base = relayHttpBase();
  if (!base) return;
  try {
    const r = await fetch(base + "/status.json", { cache: "no-store" });
    if (!r.ok) return;
    const st = await r.json();
    const pinInput = $("#pin-input");
    if (pinInput) pinInput.style.display = st.pinEnabled ? "block" : "none";
    const statusEl = $("#room-status");
    if (statusEl) {
      const names = (st.players || []).join(", ");
      statusEl.textContent =
        `🎮 ${st.playerCount || 0} online${names ? " — " + names : ""}` +
        (st.whitelistEnabled ? "\n🔒 Whitelist ON — only listed players can join" : "") +
        (st.pinEnabled ? "\n🔒 Room PIN required" : "");
    }
  } catch { /* relay not reachable yet */ }
}
pollRoomStatus();
setInterval(pollRoomStatus, 3000);

// ------------------------------------------------------------
// 7. UI Buttons
$("#play-btn").addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  const oldText = btn.textContent;
  btn.textContent = "Connecting… (waking a sleeping server can take ~1 min — keep waiting)";
  try {
    await connectMultiplayer(); // no-op (false) in single-player mode
  } catch (err) {
    console.warn("[mp] connect failed:", err);
    flashSelectedLabel(err && err.denied ? String(err.message).slice(0, 90) : "Multiplayer connect failed — press Play to retry");
    const statusEl = $("#room-status");
    if (statusEl && err && err.denied) statusEl.textContent = String(err.message);
    btn.disabled = false;
    btn.textContent = oldText;
    return;
  }
  btn.disabled = false;
  btn.textContent = oldText;
  $("#menu").classList.add("hidden");
  $("#hud").classList.remove("hidden");
  started = true;
  startCurrentMode({ initialShift: pendingArenaShift }); // no-op for Normal Minecraft
  renderer.domElement.requestPointerLock();
});

// Resume from pause (reconnects multiplayer first if it dropped)
$("#resume-btn").addEventListener("click", async () => {
  if (lastWsUrl && mp && !mp.connected) {
    try { await connectMultiplayer(); } catch (err) { console.warn("[mp] reconnect failed:", err); }
  }
  $("#pause-menu").classList.add("hidden");
  started = true;
  renderer.domElement.requestPointerLock();
});

// Respawn
$("#respawn-btn").addEventListener("click", () => {
  if (gamemodes?.isActive()) gamemodes.respawnLocal(); else player.spawn();
  $("#pause-menu").classList.add("hidden");
  started = true;
  renderer.domElement.requestPointerLock();
});

// New World – clear storage and reload with random seed
$("#new-world-btn").addEventListener("click", () => {
  localStorage.removeItem("voxelcraft-save-v1");
  const newSeed = Math.random().toString(36).substring(2, 10);
  const m = resolveMode(), b = resolveBots();
  location.href = location.pathname + "?seed=" + newSeed + (m !== "normal" ? "&mode=" + m + (b ? "&bots=1" : "") : "");
});

// Pointer‑lock exit → show pause menu
document.addEventListener("pointerlockchange", () => {
  if (chatting || inventoryOpen) return; // chat/inventory deliberately exit lock — don't show pause
  if (document.pointerLockElement !== renderer.domElement && started) {
    started = false;
    $("#pause-menu").classList.remove("hidden");
  }
});

// ------------------------------------------------------------
// 8. Splash text – random sentence into #splash
const splashTexts = [
  "Explore the endless blocks!",
  "Build, dig, survive.",
  "Craft your own world.",
  "Voxel adventures await.",
  "Press Play to begin!"
];
$("#splash").textContent = splashTexts[Math.floor(Math.random() * splashTexts.length)];

// Prefill the multiplayer name from last session
{
  const saved = localStorage.getItem("voxelcraft-name");
  const input = $("#player-name");
  if (saved && input) input.value = saved;
}

// ------------------------------------------------------------
// 9. Main render loop
let lastAnimateAt = performance.now();
let lastWatchAt = performance.now();
// Background tabs/windows get no requestAnimationFrame, which froze
// Bridge-only timers (waiting-room countdown, point countdowns, respawns)
// for a player testing with two tabs: they never left the queue. When rAF
// stalls >300ms, drive game-mode updates from this interval instead.
setInterval(() => {
  const now = performance.now();
  if (now - lastAnimateAt > 300 && gamemodes?.isActive()) {
    const dtw = Math.min(1, Math.max(0.001, (now - lastWatchAt) / 1000)); // bg timers throttle to ~1s: keep real time
    try { gamemodes.update(dtw); } catch {}
  }
  lastWatchAt = now;
}, 100);
function animate() {
  requestAnimationFrame(animate);
  lastAnimateAt = performance.now();

  const dt = Math.min(clock.getDelta(), 0.1); // clamp delta

  // FPS counter
  fpsCounter.frames++;
  fpsCounter.time += dt;
  if (fpsCounter.time >= 1) {
    const fps = Math.round(fpsCounter.frames / fpsCounter.time);
    fpsCounter.frames = 0;
    fpsCounter.time = 0;
    window.__fps = fps;
  }

  updateDayCycle();
  updateClouds(dt);
  player.update(dt);
  if (gamemodes?.isActive()) gamemodes.update(dt);
  interaction.update(dt);
  if (redstone) redstone.tick(dt);

  if (mp && mp.connected) {
    mp.update(dt);
    mpPosTimer -= dt;
    if (mpPosTimer <= 0) {
      mpPosTimer = 0.033; // ~30 position updates/sec (was 10/sec: stale hitboxes felt delayed)
      mp.sendPos(player.pos, player.yaw, player.pitch, player.fly, player.crouching);
    }
  }

  if (world.dirty) {
    if (!world.mesh) {
      world.mesh = world.buildMesh();
      if (world.mesh) scene.add(world.mesh);
    } else {
      world.rebuildChunkMeshes(); // only changed 16x16 chunks (anti-lag)
    }
    world.dirty = false;
  }

  updateViewmodel(dt);
  renderer.render(scene, camera);

  // periodic HUD info update (every 250 ms)
  const now = performance.now();
  if (now - lastInfoUpdate > 250) {
    const pos = player.pos;
    const mode = player.fly ? "Fly" : "Walk";
    const def = getBlockDef(hotbarBlocks[selectedSlot]);
    const playerCount = mp && mp.connected ? mp.players.size + 1 : 1;
    const info = `FPS: ${window.__fps || ""} | X:${pos.x.toFixed(1)} Y:${pos.y.toFixed(1)} Z:${pos.z.toFixed(1)} | Seed:${seed} | Mode:${mode} | Game:${gamemodes?.isActive() ? resolveMode() : "Normal"} | Block:${def.name} | Players:${playerCount}`;
    $("#info").textContent = info;
    lastInfoUpdate = now;
  }
}
animate();

// ------------------------------------------------------------
// Resize handling
window.addEventListener("resize", () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
});

 // ------------------------------------------------------------
 // End of main.js