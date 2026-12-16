// BedWars + The Bridge game modes: arenas, generators, shop, combat, bots, HUD.
import * as THREE from 'three';
import { BLOCK } from './blocks.js';
import { WORLD_X, WORLD_Y, WORLD_Z } from './world.js';

const CX = Math.floor(WORLD_X / 2); // 80
const CZ = Math.floor(WORLD_Z / 2); // 80
const BEDWARS_TEAMS = [
  { name: 'Red', bed: BLOCK.BED_RED, wool: BLOCK.WOOL_RED, ix: 48, iz: 48, color: 0xd63a2f },
  { name: 'Blue', bed: BLOCK.BED_BLUE, wool: BLOCK.WOOL_BLUE, ix: 112, iz: 48, color: 0x2f6fd0 },
  { name: 'Green', bed: BLOCK.BED_GREEN, wool: BLOCK.WOOL_GREEN, ix: 112, iz: 112, color: 0x35a13c },
  { name: 'Yellow', bed: BLOCK.BED_YELLOW, wool: BLOCK.WOOL_YELLOW, ix: 48, iz: 112, color: 0xe8c832 },
];
const BRIDGE_TEAMS = [
  { name: 'Red', wool: BLOCK.WOOL_RED, color: 0xd63a2f },
  { name: 'Blue', wool: BLOCK.WOOL_BLUE, color: 0x2f6fd0 },
];
const PICKUP_COLORS = { iron: 0xd8d8d8, gold: 0xf7d038, diamond: 0x4fe3e0, emerald: 0x2ecc71 };
const GEN_INTERVALS = { iron: 1.0, gold: 2.5, diamond: 4.0, emerald: 5.0 };

export class GameModes {
  constructor(opts = {}) {
    this.world = opts.world || null;
    this.player = opts.player || null;
    this.scene = opts.scene || null;
    this.camera = opts.camera || null;
    this.mp = opts.mp || null;
    this.rawSetBlock = typeof opts.rawSetBlock === 'function' ? opts.rawSetBlock : null;
    this.sendEvent = typeof opts.sendEvent === 'function' ? opts.sendEvent : () => {};
    this.onChat = typeof opts.onChat === 'function' ? opts.onChat : () => {};
    this.getHotbarBlocks = typeof opts.getHotbarBlocks === 'function' ? opts.getHotbarBlocks : null;
    this.setHotbarSlot = typeof opts.setHotbarSlot === 'function' ? opts.setHotbarSlot : () => {};
    this.getSelectedSlot = typeof opts.getSelectedSlot === 'function' ? opts.getSelectedSlot : () => 0;
    this.exitPointerLock = typeof opts.exitPointerLock === 'function' ? opts.exitPointerLock : () => {};
    this.relockPointer = typeof opts.relockPointer === 'function' ? opts.relockPointer : () => {};
    this._selectSlotOpt = typeof opts.selectSlot === 'function' ? opts.selectSlot : null;
    this.eastShift = 0;
    this._shiftTimer = 0;

    this.mode = null;
    this.active = false;
    this.ended = false;
    this.winner = -1;
    this.teamCount = 4;
    this.localTeam = 0;
    this.health = 20;
    this.currency = { iron: 0, gold: 0, diamond: 0, emerald: 0 };
    this.swordLvl = 0;
    this.pickLvl = 0;
    this.attackDamage = 4; // sword damage: 2 hearts (4 HP)
    this._attackCd = 0;
    this._hurtCd = 0;
    this.arrowCount = 1; // start with 1 arrow
    this.absorption = 0; // golden-apple absorb hearts (HP)
    this.appleCount = 8; // starting golden apples
    this._eatCharging = false;
    this._arrowRegen = 0;
    this._bowCharging = false;
    this.arrows = [];
    this.bedsAlive = [true, true, true, true];
    this.scores = { 0: 0, 1: 0 };
    this.respawnTimer = 0;
    this.eliminated = false;
    this.spectator = false;
    this.pickups = [];
    this.bots = [];
    this.generators = [];
    this.shopOpen = false;
    this.goalTimer = 0;
    this._time = 0;
    this._hudTimer = 1;
    this._bedTimer = 0;
    this._statusTimer = 0;
    this._statusText = '';
    this._bannerText = '';
    this._bannerTimer = 0;
    this._botsArg = false;
    this._pickupGeo = null;
    this._pickupMats = null;
    this._keyAttached = false;
    this._onKeyDown = (e) => {
      if (!this.active) return;
      const code = e && e.code ? e.code : '';
      const key = e && e.key ? String(e.key).toLowerCase() : '';
      if (code === 'KeyB' || key === 'b') {
        if (this.mode === 'bedwars') this.toggleShop();
      } else if (code === 'Escape' || key === 'escape') {
        if (this.shopOpen) this.closeShop(true);
      }
    };
  }

  // ---- small helpers -------------------------------------------------------
  _tc() { return this.mode === 'bridge' ? 2 : 4; }
  _teams() { return this.mode === 'bridge' ? BRIDGE_TEAMS : BEDWARS_TEAMS; }
  _teamName(i) { const t = this._teams()[i]; return t ? t.name : `Team ${i}`; }
  _isConnected() { try { return !!(this.mp && this.mp.connected); } catch { return false; } }
  _send(type, data) { try { this.sendEvent(type, data); } catch {} }
  _chat(name, text) { try { this.onChat(name, text); } catch {} }
  _set(x, y, z, id) {
    x = Math.floor(x); y = Math.floor(y); z = Math.floor(z);
    try {
      if (this.rawSetBlock) { this.rawSetBlock(x, y, z, id); return; }
      if (this.world && typeof this.world.setBlock === 'function') this.world.setBlock(x, y, z, id);
      else if (this.world && typeof this.world.set === 'function') this.world.set(x, y, z, id);
    } catch {}
  }
  _clearColumn(x, z, y0 = 43, y1 = 54) { for (let y = y0; y <= y1; y++) this._set(x, y, z, BLOCK.AIR); }
  _addGen(x, y, z, kind) {
    this.generators.push({ x, y, z, kind, timer: 0.3 + this.generators.length * 0.21, pos: new THREE.Vector3(x + 0.5, y + 1.15, z + 0.5) });
  }
  _el(id) { try { return typeof document !== 'undefined' ? document.getElementById(id) : null; } catch { return null; } }
  _showEl(el) { if (!el) return; try { el.classList && el.classList.remove('hidden'); } catch {} try { if (el.style) el.style.display = ''; } catch {} }
  _hideEl(el) { if (!el) return; try { el.classList && el.classList.add('hidden'); } catch {} try { if (el.style) el.style.display = 'none'; } catch {} }
  _setHotbar(i, id) { try { this.setHotbarSlot(i, id); } catch {} }
  _selectedSlot() {
    try { const n = parseInt(this.getSelectedSlot(), 10); return Number.isFinite(n) ? n : 0; } catch { return 0; }
  }
  _playerRawPos() {
    const p = this.player;
    if (!p) return null;
    return p.pos || p.position || null;
  }
  _playerPosVec() {
    const raw = this._playerRawPos();
    if (raw && Number.isFinite(raw.x) && Number.isFinite(raw.y) && Number.isFinite(raw.z)) {
      return new THREE.Vector3(raw.x, raw.y, raw.z);
    }
    const s = this._spawnFor(this.localTeam);
    return s ? s.pos.clone() : new THREE.Vector3(CX + 0.5, 44, CZ + 0.5);
  }
  _zeroVel() {
    const v = this.player && this.player.vel;
    if (!v) return;
    try { if (typeof v.set === 'function') v.set(0, 0, 0); } catch {}
    try { v.x = 0; v.y = 0; v.z = 0; } catch {}
    try { if (typeof this.player.clearKnockback === 'function') this.player.clearKnockback(); } catch {}
    try { this.player._phaseBlock = null; } catch {}
  }
  _teleportPlayer(pos, yaw) {
    const p = this.player;
    if (!p || !pos) return;
    const target = this._playerRawPos() || p.pos || p.position;
    try {
      if (target && typeof target.copy === 'function') target.copy(pos);
      else if (target && typeof target.set === 'function') target.set(pos.x, pos.y, pos.z);
      else if (target) { target.x = pos.x; target.y = pos.y; target.z = pos.z; }
      else if (typeof p.pos === 'undefined') { try { p.pos = pos.clone(); } catch {} }
    } catch {}
    try { p.yaw = yaw; } catch {}
    this._zeroVel();
  }
  _forward() {
    const p = this.player;
    try {
      if (p && typeof p.getDirection === 'function') {
        const v = new THREE.Vector3();
        const r = p.getDirection(v);
        const out = r && typeof r.x === 'number' && typeof r.y === 'number' ? r : v;
        if (out && typeof out.clone === 'function' && out.lengthSq() > 0) return out.clone().normalize();
        if (out && out.lengthSq && out.lengthSq() > 0) return new THREE.Vector3(out.x, out.y, out.z).normalize();
      }
    } catch {}
    try {
      if (this.camera && typeof this.camera.getWorldDirection === 'function') {
        const v = new THREE.Vector3();
        const r = this.camera.getWorldDirection(v);
        const out = r && typeof r.x === 'number' ? r : v;
        if (out && out.lengthSq() > 0) return new THREE.Vector3(out.x, out.y, out.z).normalize();
      }
    } catch {}
    const yaw = p && Number.isFinite(p.yaw) ? p.yaw : 0;
    return new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
  }
  _spawnFor(team) {
    if (this.mode === 'bridge') {
      // Spread teammates (2v2/3v3) along the island edge by player index.
      let slot = 0;
      try {
        const id = parseInt(this.mp && this.mp.id, 10);
        if (Number.isFinite(id)) slot = Math.max(0, Math.min(2, Math.floor((id - 1) / (this.teamCount || 2))));
      } catch {}
      const zo = (slot - 1) * 0.9;
      // Spawn on top of the goal hill (grass cap at y47, feet at y48).
      if (team === 1) return { pos: new THREE.Vector3(128 - (this.eastShift || 0), 48, 80.5 + zo), yaw: Math.PI / 2 };
      return { pos: new THREE.Vector3(32, 48, 80.5 + zo), yaw: -Math.PI / 2 };
    }
    const t = BEDWARS_TEAMS[team] || BEDWARS_TEAMS[0];
    const dx = CX - t.ix, dz = CZ - t.iz;
    return { pos: new THREE.Vector3(t.ix + 0.5, 44, t.iz + 0.5), yaw: Math.atan2(-dx, -dz) };
  }
  // Send everyone to spectating the Bridge game they were in (triggered
  // when more players join than the match capacity, e.g. a third person
  // joining a 1v1). Remote clients apply this via the 'spectate-all' event.
  _forceSpectate() {
    if (this.mode !== 'bridge' || this.spectator) return;
    this.spectator = true;
    this._bridgePhase = 'spectate';
    this._bowCharging = false;
    try {
      if (this.player) { this.player.bowSlow = false; this.player.fly = true; }
    } catch {}
    const pp = this._playerRawPos();
    if (!pp || pp.y < 60) this._teleportPlayer(new THREE.Vector3(80.5, 78, 80.5), 0);
    this._bannerText = 'Spectating — match stopped (too many players)';
    this._bannerTimer = 3;
    this._updateHud(true);
  }
  _waitingRoomFor(team) {
    const r = this._waitingRooms && this._waitingRooms[team];
    if (r) return r;
    const sp = this._spawnFor(team);
    return { pos: new THREE.Vector3(80.5, 73, 80.5), yaw: sp.yaw, minX: 72.5, maxX: 89.5, minZ: 74.5, maxZ: 87.5 };
  }
  _bedPos(team) {
    const t = BEDWARS_TEAMS[team];
    return t ? { x: t.ix - 5, y: 43, z: t.iz - 5 } : null;
  }
  _portalZone(defTeam) {
    if (defTeam === 1) { const s = this.eastShift || 0; return { minX: 131 - s, maxX: 134 - s, minY: 38, maxY: 44, minZ: 79, maxZ: 81, center: new THREE.Vector3(132.5 - s, 42, 80.5) }; }
    return { minX: 26, maxX: 29, minY: 38, maxY: 44, minZ: 79, maxZ: 81, center: new THREE.Vector3(27, 42, 80.5) };
  }
  _botGroundY(x, z) {
    const w = this.world;
    if (!w) return -1;
    try {
      if (typeof w.isSolid === 'function') {
        const top = Number.isFinite(WORLD_Y) ? WORLD_Y - 1 : 63;
        for (let y = Math.min(top, 63); y >= 0; y--) { if (w.isSolid(x, y, z)) return y; }
        return -1;
      }
    } catch {}
    try {
      if (typeof w.heightAt === 'function') {
        const h = w.heightAt(x, z);
        if (typeof h === 'number' && Number.isFinite(h) && h > 0) return h - 1;
      }
    } catch {}
    return -1;
  }

  // ---- arena building --------------------------------------------------------
  // Arena modes are void worlds: wipe the generated terrain, then build
  // only the platforms (with deep tapered foundations underneath).
  _clearWorld() {
    const w = this.world;
    try {
      if (w && w.data && typeof w.data.fill === 'function') { w.data.fill(0); if (typeof w.markAllChunksDirty === 'function') w.markAllChunksDirty(); else w.dirty = true; return; }
    } catch {}
    for (let x = 0; x < WORLD_X; x++) for (let z = 0; z < WORLD_Z; z++)
      for (let y = 0; y < WORLD_Y; y++) this._set(x, y, z, BLOCK.AIR);
  }
  _rectFoundation(x0, x1, z0, z1) {
    for (let d = 1; d <= 7; d++) {
      const y = 41 - d;
      const inset = Math.floor(d / 2);
      for (let x = x0 + inset; x <= x1 - inset; x++)
        for (let z = z0 + inset; z <= z1 - inset; z++)
          this._set(x, y, z, d <= 2 ? BLOCK.DIRT : BLOCK.STONE);
    }
    // No centre pillar into the void — tapered layers only.
  }
  _buildBedWars() {
    this._clearWorld();
    for (const t of BEDWARS_TEAMS) {
      for (let dx = -6; dx <= 6; dx++) for (let dz = -6; dz <= 6; dz++) {
        const x = t.ix + dx, z = t.iz + dz;
        this._set(x, 42, z, BLOCK.GRASS);
        this._set(x, 41, z, BLOCK.DIRT);
        this._clearColumn(x, z, 43, 54);
      }
      this._rectFoundation(t.ix - 6, t.ix + 6, t.iz - 6, t.iz + 6);
      this._set(t.ix - 5, 43, t.iz - 5, t.bed);
      this._set(t.ix, 43, t.iz + 4, BLOCK.GEN_IRON); this._addGen(t.ix, 43, t.iz + 4, 'iron');
      this._set(t.ix + 4, 43, t.iz, BLOCK.SHOP);
    }
    // Middle island.
    for (let dx = -8; dx <= 8; dx++) for (let dz = -8; dz <= 8; dz++) {
      const x = CX + dx, z = CZ + dz;
      this._set(x, 42, z, BLOCK.GRASS);
      this._set(x, 41, z, BLOCK.DIRT);
      this._clearColumn(x, z, 43, 54);
    }
    this._rectFoundation(CX - 8, CX + 8, CZ - 8, CZ + 8);
    this._set(CX - 6, 43, CZ, BLOCK.GEN_DIAMOND); this._addGen(CX - 6, 43, CZ, 'diamond');
    this._set(CX + 6, 43, CZ, BLOCK.GEN_DIAMOND); this._addGen(CX + 6, 43, CZ, 'diamond');
    this._set(CX, 43, CZ - 6, BLOCK.GEN_GOLD); this._addGen(CX, 43, CZ - 6, 'gold');
    this._set(CX, 43, CZ + 6, BLOCK.GEN_GOLD); this._addGen(CX, 43, CZ + 6, 'gold');
    // Straight 1-wide bridges island -> centre (along x and along z).
    for (const t of BEDWARS_TEAMS) {
      let x0, x1;
      if (t.ix < CX) { x0 = t.ix + 7; x1 = CX - 9; } else { x0 = CX + 9; x1 = t.ix - 7; }
      for (let x = x0; x <= x1; x++) { this._set(x, 42, t.iz, BLOCK.COBBLESTONE); this._clearColumn(x, t.iz, 43, 50); }
      let z0, z1;
      if (t.iz < CZ) { z0 = t.iz + 7; z1 = CZ - 9; } else { z0 = CZ + 9; z1 = t.iz - 7; }
      for (let z = z0; z <= z1; z++) { this._set(t.ix, 42, z, BLOCK.COBBLESTONE); this._clearColumn(t.ix, z, 43, 50); }
    }
  }
  _portalFrame(x) {
    // No obsidian frame — the scoring pit itself is the goal.
  }
  // Placement-protected cells (hill doorways): blocks can't be placed here.
  canPlaceAt(x, y, z) {
    return !(this._noPlaceCells && this._noPlaceCells.has(`${x},${y},${z}`));
  }
  _buildBridge() {
    this._noPlaceCells = new Set();
    this._clearWorld();
    const shift = this.eastShift || 0;
    const islands = [[26, 44], [116 - shift, 134 - shift]]; // extended islands, goals farther apart
    for (const [x0, x1] of islands) {
      for (let x = x0; x <= x1; x++) for (let z = 73; z <= 87; z++) {
        this._set(x, 42, z, BLOCK.GRASS);
        this._set(x, 41, z, BLOCK.DIRT);
        this._clearColumn(x, z, 43, 54);
      }
      this._rectFoundation(x0, x1, 73, 87);
    }
    // Scoring pits at the far end of each island (behind the defender's
    // spawn): a hole dug into the island top with portal blocks at its floor.
    // Jump in to score.
    const digPit = (x0) => {
      for (let x = x0; x <= x0 + 2; x++) for (let z = 79; z <= 81; z++) {
        this._set(x, 42, z, BLOCK.AIR);
        this._set(x, 41, z, BLOCK.AIR);
        this._set(x, 40, z, BLOCK.PORTAL);
      }
    };
    digPit(26);
    digPit(132 - shift);
    this._portalFrame(27);
    this._portalFrame(133 - shift);
    // Big hills over both goals, pushed forward toward the bridge: dirt/
    // stone/grass-decorated mounds covering each pit, with TWO doorways in
    // the front wall — one on the left side, one on the right — leading
    // into the chamber over the pit so you can drop in and touch the portal.
    // A cobblestone line sits on the ground 1 block in front of the entrances.
    // Stone ONLY on the hill walls; roof is dirt, cap is grass.
    const buildHill = (hx0, hx1, frontX, backX) => {
      const hz0 = 74, hz1 = 86;
      for (let x = hx0; x <= hx1; x++) for (let z = hz0; z <= hz1; z++) {
        this._set(x, 46, z, BLOCK.DIRT); // roof
        const edge = (x === hx0 || x === hx1 || z === hz0 || z === hz1);
        this._set(x, 43, z, edge ? BLOCK.STONE : BLOCK.AIR);
        this._set(x, 44, z, edge ? BLOCK.STONE : BLOCK.AIR);
        this._set(x, 45, z, edge ? BLOCK.STONE : BLOCK.AIR);
      }
      for (let x = hx0 + 1; x <= hx1 - 1; x++) for (let z = hz0 + 1; z <= hz1 - 1; z++)
        this._set(x, 47, z, BLOCK.GRASS); // grassy hill top
      // Doors: widely spaced openings in the front wall — far left (z75-76)
      // and far right (z84-85), near the hill's front corners. These doorway
      // cells are placement-protected: you can't seal them with blocks.
      for (const dz of [75, 76, 84, 85]) {
        this._set(frontX, 43, dz, BLOCK.AIR);
        this._set(frontX, 44, dz, BLOCK.AIR);
        if (this._noPlaceCells) {
          this._noPlaceCells.add(`${frontX},43,${dz}`);
          this._noPlaceCells.add(`${frontX},44,${dz}`);
        }
      }
      // Back board: plank panel on the inside of the back wall, behind the
      // portal pit, spanning the goal mouth (z78-82, two blocks tall).
      for (let z = 78; z <= 82; z++) {
        this._set(backX, 44, z, BLOCK.PLANKS);
        this._set(backX, 45, z, BLOCK.PLANKS);
      }
      // Cobblestone line on the ground 1 block in front of the entrances,
      // spanning the hill's front width. The line itself is also
      // placement-protected (cells above it) so entrances can't be sealed.
      const lineX = frontX === hx1 ? frontX + 1 : frontX - 1;
      for (let z = hz0; z <= hz1; z++) {
        this._set(lineX, 42, z, BLOCK.COBBLESTONE);
        if (this._noPlaceCells) {
          this._noPlaceCells.add(`${lineX},43,${z}`);
          this._noPlaceCells.add(`${lineX},44,${z}`);
        }
      }
    };
    buildHill(26, 38, 38, 26);                            // west goal hill (front faces bridge, +x)
    buildHill(122 - shift, 134 - shift, 122 - shift, 134 - shift); // east goal hill (front faces bridge, -x)
    // Prebuilt bridge halves on a stone causeway extending 6 blocks below
    // deck level: red half red wool, blue half blue wool. The blue side
    // slides west until the two halves touch (see _shiftEastIsland).
    const segment = (x, woolId) => {
      this._set(x, 42, 80, woolId);
      for (let y = 36; y <= 41; y++) this._set(x, y, 80, BLOCK.STONE);
      this._clearColumn(x, 80, 43, 50);
    };
    for (let x = 44; x <= 59; x++) segment(x, BLOCK.WOOL_RED);
    for (let x = 101 - shift; x <= 116 - shift; x++) segment(x, BLOCK.WOOL_BLUE);
    // One shared see-through glass room for BOTH players, floating 30 blocks
    // above the bridge deck (deck y42, room floor y72) over the bridge
    // centre. Players wait inside together until the opponent joins and the
    // countdown finishes, then teleport down to their spawns. Built AFTER
    // the segment column-clearing so walls/floor stay intact.
    this._waitingRooms = {};
    {
      const rx0 = 72, rx1 = 89, rz0 = 74, rz1 = 87;
      for (let x = rx0; x <= rx1; x++) for (let z = rz0; z <= rz1; z++) {
        this._set(x, 72, z, BLOCK.GLASS); // floor (30 above deck y42)
        this._set(x, 76, z, BLOCK.GLASS); // ceiling
      }
      for (let y = 73; y <= 75; y++) {
        for (let x = rx0; x <= rx1; x++) { this._set(x, y, rz0, BLOCK.GLASS); this._set(x, y, rz1, BLOCK.GLASS); }
        for (let z = rz0; z <= rz1; z++) { this._set(rx0, y, z, BLOCK.GLASS); this._set(rx1, y, z, BLOCK.GLASS); }
      }
      for (let x = rx0 + 1; x < rx1; x++) for (let z = rz0 + 1; z < rz1; z++)
        for (let y = 73; y <= 75; y++) this._set(x, y, z, BLOCK.AIR);
      const bounds = { minX: rx0 + 0.5, maxX: rx1 + 0.5, minZ: rz0 + 0.5, maxZ: rz1 + 0.5 };
      this._waitingRooms[0] = { ...bounds, pos: new THREE.Vector3(76.5, 73, 80.5), yaw: -Math.PI / 2 };
      this._waitingRooms[1] = { ...bounds, pos: new THREE.Vector3(83.5, 73, 80.5), yaw: Math.PI / 2 };
    }
  }

  // ---- lifecycle -------------------------------------------------------------
  isActive() { return !!this.active; }
  breakSpeed() { return this.pickLvl ? 2 : 1; }
  start(mode, opts = {}) {
    const requested = String(mode || 'bedwars').toLowerCase();
    this.mode = requested.includes('bridge') ? 'bridge' : 'bedwars';
    opts = opts || {};
    this._cleanupEntities();
    this._hideEl(this._el('shop'));
    this.shopOpen = false;
    this.teamCount = this._tc();
    this._botsArg = typeof opts.bots !== 'undefined' ? opts.bots : false;
    let lt = 0;
    if (this._isConnected() && this.mp && this.mp.id !== null && typeof this.mp.id !== 'undefined') {
      const id = parseInt(this.mp.id, 10);
      if (Number.isFinite(id)) lt = (((id - 1) % this.teamCount) + this.teamCount) % this.teamCount;
    }
    this.localTeam = lt;
    this.health = 20;
    this.currency = { iron: 0, gold: 0, diamond: 0, emerald: 0 };
    this.swordLvl = 0; this.pickLvl = 0; this.attackDamage = 4;
    this._attackCd = 0; this._hurtCd = 0;
    this.arrowCount = 1; this._arrowRegen = 0; this._bowCharging = false;
    this.absorption = 0; this._eatCharging = false;
    this.appleCount = 8;
    // Bridge team size (1 = 1v1, 2 = 2v2, 3 = 3v3); capacity = 2x this.
    const _ts = parseInt(opts.teamSize, 10);
    this.playersPerTeam = this.mode === 'bridge' ? Math.max(1, Math.min(3, Number.isFinite(_ts) && _ts > 0 ? _ts : 1)) : 1;
    this.bedsAlive = Array.from({ length: this.teamCount }, () => true);
    this.scores = { 0: 0, 1: 0 };
    this.respawnTimer = 0; this.eliminated = false; this.spectator = false;
    // Late joiner (all Bridge slots already taken by connected players):
    // spectate instead of playing.
    if (this.mode === 'bridge' && this._isConnected() && !this._botsArg) {
      let others = 0;
      try { if (this.mp.players && typeof this.mp.players.size === 'number') others = this.mp.players.size; } catch {}
      if (others >= 2 * (this.playersPerTeam || 1)) { this.spectator = true; this.bridgePhaseLate = true; }
    }
    // Bridge halves start already connected (east side pre-shifted into place).
    this.eastShift = this.mode === 'bridge' ? 41 : Math.max(0, Math.min(41, parseInt(opts.initialShift, 10) || 0));
    this._shiftTimer = 0;
    this.bridgeStarted = false;
    this._bridgeCountdown = 0;
    this._bridgePhase = this.mode === 'bridge' ? (this.spectator ? 'spectate' : 'waiting') : 'playing'; // waiting|countdown|playing|spectate
    this._pointCountdown = 0;
    this._waitingRooms = null;
    this.goalTimer = 0; this._time = 0; this._hudTimer = 1; this._bedTimer = 0;
    this._statusTimer = 0; this._statusText = ''; this._bannerText = ''; this._bannerTimer = 0;
    this.winner = -1; this.ended = false;
    this.generators = [];
    this.active = true;
    if (this.mode === 'bridge') this._buildBridge(); else this._buildBedWars();
    if (this.mode === 'bridge' && this.spectator) {
      // Late joiner: free-fly spectate above the glass room / bridge.
      this._teleportPlayer(new THREE.Vector3(80.5, 78, 80.5), 0);
      try { if (this.player) this.player.fly = true; } catch {}
    } else if (this.mode === 'bridge') {
      // Start inside the see-through glass waiting room above the island.
      const room = this._waitingRoomFor(this.localTeam);
      this._teleportPlayer(room.pos, room.yaw);
      try { if (this.player) this.player.fly = false; } catch {}
    } else {
      const spawn = this._spawnFor(this.localTeam);
      this._teleportPlayer(spawn.pos, spawn.yaw);
      try { if (this.player) this.player.fly = false; } catch {}
    }
    // Spawn loadout.
    const woolId = (this._teams()[this.localTeam] || {}).wool || BLOCK.WOOL_RED;
    this._setHotbar(0, BLOCK.SWORD);
    this._setHotbar(1, woolId);
    this.attackDamage = 4; // diamond sword = 2 hearts of damage
    if (this.mode === 'bridge') {
      // The Bridge: sword + team wool + bow, every other slot empty.
      for (let i = 2; i < 9; i++) this._setHotbar(i, null);
      this._setHotbar(2, BLOCK.BOW);
      this._setHotbar(3, BLOCK.GOLDEN_APPLE);
    } else {
      this._setHotbar(2, BLOCK.PLANKS);
      this._setHotbar(3, BLOCK.SANDSTONE);
      this._setHotbar(4, BLOCK.BOW);
      this._setHotbar(5, BLOCK.GOLDEN_APPLE);
      this._buildShop();
    }
    try { this._selectSlotOpt?.(1); } catch {}
    this._createBots(this._botsArg);
    this._attachKeys();
    this._updateHud(true);
    if (this._isConnected() && !opts.silent) {
      // Over-capacity joiner: everyone in the game spectates it (see
      // _forceSpectate). Sent before reset so banners land first.
      if (this.mode === 'bridge' && this.spectator) this._send('spectate-all', { teamSize: this.playersPerTeam });
      this._send('reset', { teamSize: this.playersPerTeam });
    }
    return this.mode;
  }
  stop() {
    this.active = false;
    this._bowCharging = false;
    this._eatCharging = false;
    try { if (this.player) this.player.bowSlow = false; } catch {}
    this._cleanupEntities();
    this._detachKeys();
    this.shopOpen = false;
    this._hideEl(this._el('shop'));
    const hud = this._el('mode-hud'); this._hideEl(hud);
    this._hideEl(this._el('mode-banner'));
  }
  _clearArrows() {
    if (this.arrows) {
      for (const a of this.arrows) { try { if (a.mesh && this.scene) this.scene.remove(a.mesh); } catch {} }
    }
    this.arrows = [];
  }
  _cleanupEntities() {
    this._clearArrows();
    for (const bot of this.bots) { try { if (bot.group && this.scene) this.scene.remove(bot.group); } catch {} }
    for (const p of this.pickups) { try { if (p.mesh && this.scene) this.scene.remove(p.mesh); } catch {} }
    this.bots = [];
    this.pickups = [];
  }
  _attachKeys() {
    try {
      if (!this._keyAttached && typeof document !== 'undefined' && document.addEventListener) {
        document.addEventListener('keydown', this._onKeyDown);
        this._keyAttached = true;
      }
    } catch {}
  }
  _detachKeys() {
    try {
      if (this._keyAttached && typeof document !== 'undefined' && document.removeEventListener) {
        document.removeEventListener('keydown', this._onKeyDown);
      }
    } catch {}
    this._keyAttached = false;
  }

  // ---- shop (BedWars) ---------------------------------------------------------
  _shopItemsFor() {
    const wool = (this._teams()[this.localTeam] || {}).wool;
    return [
      { label: 'Wool x16 — 4 Iron', short: 'Wool', cost: { iron: 4 }, apply: () => this._setHotbar(this._selectedSlot(), wool) },
      { label: 'Planks x16 — 8 Iron', short: 'Planks', cost: { iron: 8 }, apply: () => this._setHotbar(this._selectedSlot(), BLOCK.PLANKS) },
      { label: 'Stone x16 — 12 Iron', short: 'Stone', cost: { iron: 12 }, apply: () => this._setHotbar(this._selectedSlot(), BLOCK.STONE) },
      { label: 'Obsidian x4 — 2 Gold', short: 'Obsidian', cost: { gold: 2 }, apply: () => this._setHotbar(this._selectedSlot(), BLOCK.OBSIDIAN) },
      { label: 'Sword upgrade — 16 Iron', short: 'Sword upgrade', cost: { iron: 16 }, apply: () => { this.swordLvl++; this.attackDamage = 4 + this.swordLvl; } },
      { label: 'Pickaxe — 10 Iron', short: 'Pickaxe', cost: { iron: 10 }, apply: () => { this.pickLvl++; } },
    ];
  }
  _buildShop() {
    const container = this._el('shop-items');
    if (!container) return;
    try { container.innerHTML = ''; } catch {}
    for (const item of this._shopItemsFor()) {
      try {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = item.label;
        const handler = () => this._buy(item);
        if (typeof btn.addEventListener === 'function') btn.addEventListener('click', handler); else btn.onclick = handler;
        container.appendChild(btn);
      } catch {}
    }
  }
  _buy(item) {
    for (const [kind, amt] of Object.entries(item.cost || {})) {
      if ((this.currency[kind] || 0) < amt) {
        this._statusText = `Not enough resources — need ${amt} ${kind}`;
        this._statusTimer = 2.5;
        const st = this._el('mode-status'); if (st) { try { st.textContent = this._statusText; } catch {} }
        this._updateHud(true);
        return false;
      }
    }
    for (const [kind, amt] of Object.entries(item.cost || {})) this.currency[kind] -= amt;
    try { item.apply(); } catch {}
    this._statusText = `Bought ${item.short}`;
    this._statusTimer = 2;
    this._updateHud(true);
    return true;
  }
  openShop() {
    if (!this.active || this.mode !== 'bedwars' || this.ended) return false;
    const container = this._el('shop-items');
    try { if (container && !container.children.length) this._buildShop(); } catch {}
    this.shopOpen = true;
    const panel = this._el('shop');
    if (panel) { this._showEl(panel); try { panel.style.display = 'block'; } catch {} }
    try { this.exitPointerLock(); } catch {}
    try { if (this.player && this.player.keys && typeof this.player.keys.clear === 'function') this.player.keys.clear(); } catch {}
    return true;
  }
  closeShop(relock = true) {
    this.shopOpen = false;
    this._hideEl(this._el('shop'));
    if (relock) { try { this.relockPointer(); } catch {} }
  }
  toggleShop() { return this.shopOpen ? (this.closeShop(true), false) : this.openShop(); }

  // ---- generators / pickups ----------------------------------------------------
  _ensurePickupAssets() {
    if (this._pickupGeo && this._pickupMats) return;
    try {
      this._pickupGeo = new THREE.BoxGeometry(0.35, 0.35, 0.35);
      this._pickupMats = {};
      for (const [kind, color] of Object.entries(PICKUP_COLORS)) this._pickupMats[kind] = new THREE.MeshBasicMaterial({ color });
    } catch { this._pickupGeo = null; this._pickupMats = null; }
  }
  _spawnPickup(gen) {
    this._ensurePickupAssets();
    if (!this._pickupGeo || !this._pickupMats) return;
    try {
      const mesh = new THREE.Mesh(this._pickupGeo, this._pickupMats[gen.kind] || this._pickupMats.iron);
      mesh.position.copy(gen.pos);
      if (this.scene) this.scene.add(mesh);
      this.pickups.push({ mesh, kind: gen.kind, pos: mesh.position, baseY: gen.pos.y, taken: false });
    } catch {}
  }
  _removePickupAt(i) {
    const p = this.pickups[i];
    if (!p) return;
    p.taken = true;
    try { if (p.mesh && this.scene) this.scene.remove(p.mesh); } catch {}
    this.pickups.splice(i, 1);
  }
  _updateGenerators(dt) {
    for (const gen of this.generators) {
      gen.timer -= dt;
      if (gen.timer <= 0) {
        gen.timer = GEN_INTERVALS[gen.kind] || 2;
        if (this.pickups.length < 90) this._spawnPickup(gen);
      }
    }
    const pp = this._playerPosVec();
    const canCollect = !this.eliminated && this.respawnTimer <= 0 && this.health > 0;
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const p = this.pickups[i];
      if (p.mesh) {
        try { p.mesh.rotation.y += dt * 3; p.mesh.position.y = p.baseY + Math.sin(this._time * 3 + i * 1.3) * 0.08; } catch {}
      }
      if (canCollect && p.mesh && p.mesh.position.distanceTo(pp) < 1.8) {
        this.currency[p.kind] = (this.currency[p.kind] || 0) + 1;
        this._removePickupAt(i);
      }
    }
  }

  // ---- bots ---------------------------------------------------------------------
  _botTotal(botsArg, tc) {
    if (botsArg === true) return tc * 2;
    if (typeof botsArg === 'number' && Number.isFinite(botsArg) && botsArg > 0) return Math.floor(botsArg);
    if (botsArg && typeof botsArg === 'object') {
      const n = botsArg.count !== undefined ? botsArg.count : (botsArg.n !== undefined ? botsArg.n : botsArg.total);
      if (typeof n === 'number' && n > 0) return Math.floor(n);
      if (botsArg.enabled) return tc * 2;
    }
    return 0;
  }
  _createBots(botsArg) {
    const tc = this.teamCount;
    const total = this._botTotal(botsArg, tc);
    const perTeam = {};
    for (let i = 0; i < total; i++) {
      const team = i % tc;
      const k = perTeam[team] = (perTeam[team] || 0) + 1;
      const spawn = this._spawnFor(team);
      const pos = spawn.pos.clone();
      pos.x += ((k - 1) % 3 - 1) * 0.8;
      pos.z += (((k - 1) % 2) * 2 - 1) * 0.8;
      const color = (this._teams()[team] || {}).color || 0xcccccc;
      const group = new THREE.Group();
      try {
        const body = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.1, 0.36), new THREE.MeshBasicMaterial({ color }));
        body.position.set(0, 0.95, 0); group.add(body);
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.52, 0.52), new THREE.MeshBasicMaterial({ color: 0xe8c39e }));
        head.position.set(0, 1.78, 0); group.add(head);
        for (const sx of [-0.16, 0.16]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.45, 0.3), new THREE.MeshBasicMaterial({ color: 0x334155 }));
          leg.position.set(sx, 0.22, 0); group.add(leg);
        }
        // Visible hitbox: exactly the 0.6 x 1.8 box used for hit detection.
        const hb = new THREE.LineSegments(
          new THREE.EdgesGeometry(new THREE.BoxGeometry(0.6, 1.8, 0.6)),
          new THREE.LineBasicMaterial({ color: 0xff4444, transparent: true, opacity: 0.75 })
        );
        hb.position.set(0, 0.9, 0);
        group.add(hb);
      } catch {}
      try { group.position.copy(pos); } catch {}
      try { if (this.scene) this.scene.add(group); } catch {}
      this.bots.push({
        group, pos: pos.clone(), vel: new THREE.Vector3(), hp: 20, team,
        respawn: 0, atkCd: 0, wpIndex: 0, spawn: spawn.pos.clone(), yaw: spawn.yaw,
      });
    }
  }
  _nearestEnemyTeamForBedWars(bot) {
    let best = (bot.team + 1) % this.teamCount, bestScore = Infinity;
    const bx = bot.pos.x, bz = bot.pos.z;
    for (let t = 0; t < this.teamCount; t++) {
      if (t === bot.team) continue;
      const def = BEDWARS_TEAMS[t];
      const d = Math.hypot(def.ix - bx, def.iz - bz) + (this.bedsAlive[t] ? 0 : 1000);
      if (d < bestScore) { bestScore = d; best = t; }
    }
    return best;
  }
  _killBot(bot, cause) {
    if (!bot || bot.respawn > 0) return;
    bot.hp = 0;
    bot.respawn = this.mode === 'bridge' ? 3 : 5;
    try { bot.vel.set(0, 0, 0); } catch {}
    try { if (bot.group) bot.group.visible = false; } catch {}
    this._chat('Game', cause ? `Bot eliminated (${cause})` : 'Bot eliminated!');
  }
  _respawnBot(bot) {
    bot.hp = 20; bot.respawn = 0; bot.wpIndex = 0; bot.atkCd = 0;
    try { bot.pos.copy(bot.spawn); bot.vel.set(0, 0, 0); } catch {}
    try { if (bot.group) bot.group.visible = true; } catch {}
  }
  _updateBots(dt) {
    if (!this.bots.length) return;
    const pp = this._playerPosVec();
    for (const bot of this.bots) {
      if (bot.respawn > 0) {
        bot.respawn -= dt;
        if (bot.respawn <= 0) this._respawnBot(bot);
        continue;
      }
      bot.atkCd = Math.max(0, bot.atkCd - dt);
      let target;
      if (this.mode === 'bridge') {
        const portal = this._portalZone(1 - bot.team).center;
        const dPlayer = Math.hypot(pp.x - bot.pos.x, pp.z - bot.pos.z);
        const playerAlive = !this.eliminated && this.respawnTimer <= 0 && this.health > 0;
        target = (playerAlive && dPlayer < 9) ? pp : portal;
      } else {
        const own = BEDWARS_TEAMS[bot.team];
        const enemy = BEDWARS_TEAMS[this._nearestEnemyTeamForBedWars(bot)];
        const wps = [
          new THREE.Vector3(own.ix + 0.5, 43, own.iz + 0.5),
          new THREE.Vector3(CX + 0.5, 43, CZ + 0.5),
          new THREE.Vector3(enemy.ix + 0.5, 43, enemy.iz + 0.5),
        ];
        target = wps[bot.wpIndex % wps.length];
        if (Math.hypot(target.x - bot.pos.x, target.z - bot.pos.z) < 2.2) {
          bot.wpIndex = (bot.wpIndex + 1) % wps.length;
          target = wps[bot.wpIndex];
        }
      }
      const dx = target.x - bot.pos.x, dz = target.z - bot.pos.z;
      const distXZ = Math.hypot(dx, dz);
      const damp = Math.max(0, 1 - 6 * dt);
      bot.vel.x *= damp; bot.vel.z *= damp;
      bot.pos.x += bot.vel.x * dt; bot.pos.z += bot.vel.z * dt;
      if (distXZ > 1.1) {
        bot.pos.x += (dx / distXZ) * 4.2 * dt;
        bot.pos.z += (dz / distXZ) * 4.2 * dt;
        bot.yaw = Math.atan2(dx, dz);
      }
      bot.vel.y -= 36 * dt; // matches player gravity
      bot.pos.y += bot.vel.y * dt;
      const gy = this._botGroundY(Math.floor(bot.pos.x), Math.floor(bot.pos.z));
      if (gy >= 0) {
        const groundY = gy + 1;
        if (bot.pos.y <= groundY && bot.vel.y <= 0) { bot.pos.y = groundY; bot.vel.y = 0; }
      }
      if (bot.pos.y < 30) { this._killBot(bot, 'void'); continue; }
      try {
        if (bot.group) { bot.group.position.copy(bot.pos); bot.group.rotation.y = bot.yaw || 0; }
      } catch {}
      const playerAlive = !this.eliminated && this.respawnTimer <= 0 && this.health > 0;
      if (playerAlive && bot.atkCd <= 0) {
        const d = Math.hypot(pp.x - bot.pos.x, (pp.y + 1) - (bot.pos.y + 1), pp.z - bot.pos.z);
        const dBot = new THREE.Vector3(bot.pos.x, bot.pos.y + 1, bot.pos.z);
        const dPlayer = new THREE.Vector3(pp.x, pp.y + 1, pp.z);
        if (dBot.distanceTo(dPlayer) < 2.6 || d < 2.6) {
          bot.atkCd = 0.5; // same 2 hits/second cap as the player
          this.applyHit(4, bot.pos); // bot sword = 2 hearts
        }
      }
    }
  }

  // ---- combat / death --------------------------------------------------------------
  // Ray vs the character's real hitbox (0.6 wide x 1.8 tall, feet at pos):
  // returns the entry distance along the ray, or null on a miss.
  _rayHitbox(origin, dir, feet, reach = 4, height = 1.8) {
    const min = [feet.x - 0.3, feet.y, feet.z - 0.3];
    const max = [feet.x + 0.3, feet.y + (height || 1.8), feet.z + 0.3];
    const o = [origin.x, origin.y, origin.z];
    const d = [dir.x, dir.y, dir.z];
    let tmin = 0, tmax = reach;
    for (let i = 0; i < 3; i++) {
      if (Math.abs(d[i]) < 1e-8) {
        if (o[i] < min[i] || o[i] > max[i]) return null;
      } else {
        let t1 = (min[i] - o[i]) / d[i];
        let t2 = (max[i] - o[i]) / d[i];
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
        tmin = Math.max(tmin, t1);
        tmax = Math.min(tmax, t2);
        if (tmin > tmax) return null;
      }
    }
    return tmin;
  }
  _consumeSprint() {
    try {
      if (this.player) {
        this.player.sprintOn = false;
        this.player.sprinting = false;
        this.player._sprintConsumedByHit = true; // W re-press re-arms sprint
      }
    } catch {}
  }
  onAttack() {
    if (!this.active || this.ended || this.eliminated || this.spectator || this.respawnTimer > 0 || this.health <= 0) return false;
    if (this.mode === 'bridge' && (!this.bridgeStarted || (this._pointCountdown || 0) > 0)) return false;
    const pp = this._playerPosVec();
    const eye = pp.clone();
    eye.y += (this.player && this.player._eyeH) ? this.player._eyeH : ((this.player && this.player.crouching && !this.player.fly) ? 1.27 : 1.62);
    const fwd = this._forward();
    // Only the sword does good damage: sword = 2 hearts (4 HP, +shop upgrades),
    // anything else held (wool/blocks/hand) = half a heart (1 HP).
    let heldId = null;
    try { heldId = (this.getHotbarBlocks ? this.getHotbarBlocks()[this._selectedSlot()] : null); } catch {}
    const baseDmg = heldId === BLOCK.SWORD ? (this.attackDamage || 4) : 1;
    // Critical hit: attacker is airborne and falling (MC rule) -> x1.5 damage
    // (sword crit = 3 hearts).
    const p = this.player;
    const crit = !!(p && !p.onGround && !p.fly && p.vel && p.vel.y < 0);
    const dmg = crit ? baseDmg * 1.5 : baseDmg;
    // Sprint state from the F-toggle (player.sprinting = actually moving
    // forward while sprint toggled on). Crits don't get the sprint bonus.
    let sprinting = !!(p && p.sprinting && !crit);
    if (!sprinting && p && typeof p.sprinting !== 'boolean' && p.vel && p.onGround) {
      sprinting = Math.hypot(p.vel.x || 0, p.vel.z || 0) > 6.2;
    }
    let best = null, bestDist = Infinity;
    // Reach starts at your POV (eye) and equals 3 + 0.001 * relative
    // velocity (closing speed along the aim ray, blocks/s); the ray must
    // pass through the target's 0.6 x 1.8 hitbox within that distance.
    const av = this.player && this.player.vel;
    const aAlong = av ? (av.x * fwd.x + av.z * fwd.z) : 0;
    const consider = (cand) => {
      const tv = cand.vel;
      const tAlong = tv ? (tv.x * fwd.x + tv.z * fwd.z) : 0;
      const closing = Math.max(-100, Math.min(100, aAlong - tAlong));
      const reach = 3 + 0.001 * closing;
      const t = this._rayHitbox(eye, fwd, cand.pos, reach, cand.height);
      if (t !== null && t < bestDist) { best = cand; bestDist = t; }
    };
    for (const bot of this.bots) {
      if (bot.team === this.localTeam || bot.respawn > 0 || bot.hp <= 0) continue;
      consider({ type: 'bot', bot, pos: bot.pos.clone(), vel: bot.vel ? bot.vel.clone() : null });
    }
    for (const rc of this._remoteCandidates()) consider(rc);
    if (!best) return false;
    // Attack cooldown exactly 0.5s = at most 2 registered hits per second:
    // swings during cooldown are consumed but deal no damage/KB.
    if ((this._attackCd || 0) > 0) return true;
    this._attackCd = 0.5;
    if (best.type === 'bot') {
      const bot = best.bot;
      bot.hp -= dmg;
      try {
        const dx = bot.pos.x - pp.x, dz = bot.pos.z - pp.z;
        const len = Math.hypot(dx, dz) || 1;
        const bp = sprinting ? 16 : 11; // boosted KB: walking ~2.5 blocks back, sprint ~3.7
        bot.vel.x += (dx / len) * bp; bot.vel.z += (dz / len) * bp; // stackable
        bot.vel.y = Math.max(bot.vel.y, sprinting ? 9.0 : 7.5); // ~1.1 / ~0.75 blocks up at g=36
      } catch {}
      if (bot.hp <= 0) this._killBot(bot, 'combat');
      // Sprint bonus is first-hit only: landing a sprint hit consumes sprint
      // (re-press W or F to sprint again for another boosted hit).
      if (sprinting) this._consumeSprint();
      return true;
    }
    this._send('hit', {
      targetId: best.id, dmg, fromTeam: this.localTeam, sprint: sprinting, crit,
      fx: pp.x, fy: pp.y, fz: pp.z,
    });
    // Instant visual feedback on YOUR screen: shove the victim's avatar so
    // the hit reacts immediately instead of after the network round-trip.
    try {
      const e = best.entry;
      if (e && e.group && e.group.position) {
        const dx = best.pos.x - pp.x, dz = best.pos.z - pp.z;
        const len = Math.hypot(dx, dz) || 1;
        const sx = (dx / len) * 0.45, sz = (dz / len) * 0.45;
        e.group.position.x += sx; e.group.position.y += 0.2; e.group.position.z += sz;
        if (e.target) { e.target.x += sx; e.target.y += 0.2; e.target.z += sz; }
      }
    } catch {}
    if (sprinting) this._consumeSprint();
    return true;
  }
  // ---- bow & arrows --------------------------------------------------------------
  // Start with 1 arrow; after a shot the next arrow arrives 5s later.
  // Hold RMB with the bow selected to pull (1.5s full draw): draw time sets
  // arrow speed on a back-loaded curve (8 tap -> 60 full) with weak draws
  // dropping much harder (gravity 14 -> 5), and damage (1 HP = half a heart
  // at a tap, up to 4 HP = 2 hearts at full draw). Release RMB to fire.
  _heldId() {
    try { return this.getHotbarBlocks ? this.getHotbarBlocks()[this._selectedSlot()] : null; } catch { return null; }
  }
  // Eating takes the proper time: hold right-click for 1.6s (you move at
  // crouch speed while eating); releasing early cancels and keeps the apple.
  eatStart() {
    if (!this.active || this.ended || this.eliminated || this.spectator || this.respawnTimer > 0 || this.health <= 0) return false;
    if (this._heldId() !== BLOCK.GOLDEN_APPLE) return false;
    if ((this.appleCount || 0) <= 0) return false;
    if (this.health >= 20 && (this.absorption || 0) >= 4) return false;
    this._eatCharging = true;
    this._eatStartT = performance.now() / 1000;
    try { if (this.player) this.player.bowSlow = true; } catch {}
    return true;
  }
  eatRelease(chargeSec) {
    if (!this._eatCharging) return false;
    this._eatCharging = false;
    try { if (this.player) this.player.bowSlow = false; } catch {}
    if ((Number(chargeSec) || 0) < 1.6) return false; // released too early: cancelled
    return this.eatGoldenApple();
  }
  _ensureAppleSlot() {
    // Both players start with 8 golden apples; refilled on respawn.
    if ((this.appleCount || 0) < 8) this.appleCount = 8;
    const slot = this.mode === 'bridge' ? 3 : 5;
    try {
      const bars = this.getHotbarBlocks ? this.getHotbarBlocks() : [];
      if (!bars[slot]) this._setHotbar(slot, BLOCK.GOLDEN_APPLE);
    } catch {}
  }
  // Finish eating (called by eatRelease after 1.6s): +2 hearts health and
  // Absorption (up to 4 HP of absorb hearts, damaged first). Consumes it.
  eatGoldenApple() {
    if (!this.active || this.ended || this.eliminated || this.spectator || this.respawnTimer > 0 || this.health <= 0) return false;
    if (this._heldId() !== BLOCK.GOLDEN_APPLE) return false;
    if (this.health >= 20 && (this.absorption || 0) >= 4) return false;
    // Unlike a normal golden apple: COMPLETE heal + bonus 2 hearts absorption.
    this.health = 20;
    if ((this.absorption || 0) < 4) this.absorption = 4;
    this.appleCount = Math.max(0, (this.appleCount || 0) - 1);
    if (this.appleCount <= 0) { try { this._setHotbar(this._selectedSlot(), null); } catch {} }
    this._chat('Game', 'You ate a golden apple 🍎 (+2 hearts, absorption)');
    this._updateHud(true);
    return true;
  }
  bowDown() {
    if (!this.active || this.ended || this.eliminated || this.spectator || this.respawnTimer > 0 || this.health <= 0) return false;
    if (this.mode === 'bridge' && (!this.bridgeStarted || (this._pointCountdown || 0) > 0)) return false;
    if (this._heldId() !== BLOCK.BOW) return false;
    if ((this.arrowCount || 0) <= 0) return false;
    this._bowCharging = true;
    this._bowStartT = performance.now() / 1000;
    try { if (this.player) this.player.bowSlow = true; } catch {} // charging = crouch speed
    return true;
  }
  bowChargeFraction() {
    if (!this._bowCharging) return 0;
    return Math.max(0, Math.min(1, (performance.now() / 1000 - (this._bowStartT || 0)) / 1.5));
  }
  bowRelease(chargeSec) {
    if (!this._bowCharging) return false;
    this._bowCharging = false;
    try { if (this.player) this.player.bowSlow = false; } catch {}
    if (!this.active || this.ended || this.eliminated || this.spectator || this.respawnTimer > 0 || this.health <= 0) return false;
    const f = Math.max(0, Math.min(1, (Number(chargeSec) || 0) / 1.5)); // 1.5s full draw
    // Back-loaded power curve: early pull = slow arrow with heavy drop,
    // rising steeply to the same full-draw top speed (60) as before.
    const speed = 8 + (60 - 8) * Math.pow(f, 1.6);
    const grav = 14 + (5 - 14) * f; // tap shots drop hard; full draw = light 5
    const dmg = 1 + (4 - 1) * f; // HP: 1 (half heart) -> 4 (2 hearts)
    const pp = this._playerPosVec();
    const origin = pp.clone();
    origin.y += (this.player && this.player._eyeH) ? this.player._eyeH : ((this.player && this.player.crouching && !this.player.fly) ? 1.27 : 1.62);
    const dir = this._forward();
    origin.addScaledVector(dir, 0.6);
    const vel = dir.clone().multiplyScalar(speed);
    this.arrowCount = 0;
    this._arrowRegen = 0;
    const shooterId = this.mp ? this.mp.id : null;
    this._spawnArrow(origin, vel, dmg, this.localTeam, shooterId, true, grav);
    this._send('arrow', {
      x: origin.x, y: origin.y, z: origin.z,
      vx: vel.x, vy: vel.y, vz: vel.z,
      dmg, grav, team: this.localTeam, shooterId,
    });
    this._updateHud(true);
    return true;
  }
  _spawnArrow(origin, vel, dmg, fromTeam, shooterId, isLocal, grav) {
    let mesh = null;
    try {
      mesh = new THREE.Group();
      const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.55), new THREE.MeshBasicMaterial({ color: 0x8a6a3b }));
      mesh.add(shaft);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.22, 6), new THREE.MeshBasicMaterial({ color: 0xd8d8d8 }));
      tip.rotation.x = Math.PI / 2;
      tip.position.z = 0.37;
      mesh.add(tip);
      mesh.position.copy(origin);
      mesh.lookAt(origin.clone().add(vel));
      if (this.scene) this.scene.add(mesh);
    } catch { mesh = null; }
    if (!this.arrows) this.arrows = [];
    this.arrows.push({
      pos: origin.clone(), vel: vel.clone(), dmg: Number(dmg) || 1,
      fromTeam: parseInt(fromTeam, 10) || 0, shooterId: shooterId ?? null,
      mesh, life: 0, local: !!isLocal,
      grav: Number.isFinite(grav) ? grav : 5,
    });
  }
  _arrowHitsBox(pos, feet) {
    return pos.x > feet.x - 0.38 && pos.x < feet.x + 0.38 &&
      pos.z > feet.z - 0.38 && pos.z < feet.z + 0.38 &&
      pos.y >= feet.y - 0.05 && pos.y <= feet.y + 1.85;
  }
  _damageBot(bot, a) {
    bot.hp -= a.dmg;
    try {
      const len = Math.hypot(a.vel.x, a.vel.z) || 1;
      bot.vel.x += (a.vel.x / len) * 4; bot.vel.z += (a.vel.z / len) * 4; bot.vel.y = Math.max(bot.vel.y, 2.5); // arrows: less KB, stackable
    } catch {}
    if (bot.hp <= 0) this._killBot(bot, 'arrow');
  }
  _updateArrows(dt) {
    if (!this.arrows || !this.arrows.length) return;
    const world = this.world;
    for (let i = this.arrows.length - 1; i >= 0; i--) {
      const a = this.arrows[i];
      a.life += dt;
      let dead = a.life > 8;
      const steps = Math.max(1, Math.ceil((a.vel.length() * dt) / 0.15));
      const sdt = dt / steps;
      for (let s = 0; s < steps && !dead; s++) {
        a.vel.y -= (a.grav ?? 5) * sdt; // per-arrow gravity (heavy drop on weak draws)
        a.pos.addScaledVector(a.vel, sdt);
        try {
          if (world && typeof world.isSolid === 'function' &&
              world.isSolid(Math.floor(a.pos.x), Math.floor(a.pos.y), Math.floor(a.pos.z))) { dead = true; break; }
        } catch {}
        for (const bot of this.bots) {
          if (bot.team === a.fromTeam || bot.hp <= 0 || bot.respawn > 0) continue;
          if (this._arrowHitsBox(a.pos, bot.pos)) { this._damageBot(bot, a); dead = true; break; }
        }
        if (dead) break;
        if (!a.local && a.fromTeam !== this.localTeam && !this.spectator && !this.eliminated &&
            this.health > 0 && this.respawnTimer <= 0) {
          if (this._arrowHitsBox(a.pos, this._playerPosVec())) {
            const fp = a.pos.clone();
            fp.kbPower = 4; fp.kbVy = 2.5; fp.arrow = true; fp.sprint = false; fp.crit = false; // arrows: less KB
            this.applyHit(a.dmg, fp);
            dead = true; break;
          }
        }
        if (a.local) {
          for (const rc of this._remoteCandidates()) {
            if (this._arrowHitsBox(a.pos, rc.pos)) {
              this._send('hit', {
                targetId: rc.id, dmg: a.dmg, fromTeam: this.localTeam, sprint: false,
                arrow: true, kbPower: 4, kbVy: 2.5, // arrows: less KB
                fx: a.pos.x, fy: a.pos.y, fz: a.pos.z,
              });
              dead = true; break;
            }
          }
          if (dead) break;
        }
      }
      if (a.mesh) {
        try { a.mesh.position.copy(a.pos); a.mesh.lookAt(a.pos.clone().add(a.vel)); } catch {}
      }
      if (dead) {
        try { if (a.mesh && this.scene) this.scene.remove(a.mesh); } catch {}
        this.arrows.splice(i, 1);
      }
    }
  }

  _remoteCandidates() {
    const out = [];
    const players = this.mp && this.mp.players;
    if (!players) return out;
    const tc = this.teamCount;
    let entries = [];
    try {
      if (players instanceof Map) entries = Array.from(players.entries());
      else if (Array.isArray(players)) entries = players.map((p, i) => [p && p.id !== undefined ? p.id : i, p]);
      else if (typeof players === 'object') entries = Object.entries(players);
    } catch { return out; }
    for (const [rawId, entry] of entries) {
      const id = parseInt(rawId, 10);
      if (!Number.isFinite(id)) continue;
      if (this.mp && this.mp.id !== null && typeof this.mp.id !== 'undefined' && String(id) === String(this.mp.id)) continue;
      const team = (((id - 1) % tc) + tc) % tc;
      if (team === this.localTeam) continue;
      const pos = this._entryPos(entry);
      if (!pos) continue;
      out.push({ type: 'remote', id, pos, entry, height: entry.crouch ? 1.5 : 1.8 });
    }
    return out;
  }
  _entryPos(entry) {
    if (!entry) return null;
    // Prefer the latest received position (entry.target), extrapolated by
    // the sender's estimated velocity — aiming at the lagged avatar mesh
    // made remote hits/KB feel delayed. (~0.12s ahead, clamped.)
    const t = entry.target;
    if (t && Number.isFinite(t.x) && Number.isFinite(t.y) && Number.isFinite(t.z)) {
      const v = new THREE.Vector3(t.x, t.y, t.z);
      const vel = entry.vel;
      if (vel && Number.isFinite(vel.x) && Number.isFinite(vel.y) && Number.isFinite(vel.z)) {
        let ex = vel.x * 0.12, ey = vel.y * 0.12, ez = vel.z * 0.12;
        const el = Math.hypot(ex, ey, ez);
        if (el > 1.5) { const s = 1.5 / el; ex *= s; ey *= s; ez *= s; }
        v.x += ex; v.y += ey; v.z += ez;
      }
      return v;
    }
    const candidates = [
      entry.group && entry.group.position,
      entry.position,
      entry.pos,
      entry.mesh && entry.mesh.position,
      entry,
    ];
    for (const c of candidates) {
      if (c && Number.isFinite(c.x) && Number.isFinite(c.y) && Number.isFinite(c.z)) {
        return new THREE.Vector3(c.x, c.y, c.z);
      }
    }
    return null;
  }
  applyHit(dmg, fromPos) {
    if (!this.active || this.ended || this.eliminated || this.respawnTimer > 0 || this.health <= 0) return false;
    const amount = Number(dmg) || 0;
    if (amount <= 0) return false;
    // Hurt immunity (MC: 10 ticks = 0.5s) blocks melee DAMAGE, but knockback
    // still lands and STACKS additively on top of KB already in flight.
    // Arrows bypass immunity entirely and never start it: an arrow hit does
    // not count as one of your 2 hits per second.
    const isArrow = !!(fromPos && fromPos.arrow);
    const immune = !isArrow && (this._hurtCd || 0) > 0;
    if (!immune) {
      if (!isArrow) this._hurtCd = 0.5; // arrows don't start immunity
      // Absorption (golden apple) soaks damage before real health.
      let remaining = amount;
      if ((this.absorption || 0) > 0) {
        const ab = Math.min(this.absorption, remaining);
        this.absorption -= ab;
        remaining -= ab;
      }
      this.health = Math.max(0, this.health - remaining);
    }
    try {
      const pp = this._playerPosVec();
      let dx = pp.x - (fromPos && Number.isFinite(fromPos.x) ? fromPos.x : pp.x);
      let dz = pp.z - (fromPos && Number.isFinite(fromPos.z) ? fromPos.z : pp.z);
      const len = Math.hypot(dx, dz);
      if (len > 0.001) { dx /= len; dz /= len; } else { dx = 0; dz = 0; }
      // Boosted knockback (retuned for gravity 36): walking hit ≈ 2.5 blocks
      // back, 0.75 up (power 11, vy 7.5); sprint ≈ 3.7 back, 1.1 up (16, 9.0).
      // Crits (x1.5 damage in `amount`) use walking knockback. KB decays
      // 4/s in air / 9/s on ground in player.js, giving those distances.
      const sprintKb = fromPos && fromPos.sprint && !fromPos.crit;
      // Arrows pass kbPower/kbVy overrides (same KB as a normal walking hit).
      const power = fromPos && Number.isFinite(fromPos.kbPower) ? fromPos.kbPower : (sprintKb ? 16 : 11);
      const vyv = fromPos && Number.isFinite(fromPos.kbVy) ? fromPos.kbVy : (sprintKb ? 9.0 : 7.5);
      if (this.player && typeof this.player.applyKnockback === 'function') {
        this.player.applyKnockback(dx, dz, power, vyv);
      } else {
        const vel = this.player && this.player.vel;
        if (vel) {
          if (typeof vel.x === 'number') vel.x += dx * power;
          if (typeof vel.z === 'number') vel.z += dz * power;
          vel.y = Math.max(vel.y || 0, vyv);
        }
      }
    } catch {}
    if (this.health <= 0) this.die('combat');
    this._updateHud(true);
    return true;
  }
  damagePlayer(dmg, fromPos) { return this.applyHit(dmg, fromPos); }
  die(cause = 'unknown') {
    if (!this.active || this.ended || this.eliminated || this.spectator || this.respawnTimer > 0) return false;
    this.health = 0;
    this.absorption = 0;
    this._eatCharging = false;
    this._bowCharging = false;
    try { if (this.player) this.player.bowSlow = false; } catch {}
    this.goalTimer = 0;
    this._send('death', { team: this.localTeam, cause });
    this._chat('Game', `You died (${cause})`);
    if (this.mode === 'bedwars') {
      this.currency.iron = Math.floor((this.currency.iron || 0) / 2);
      this.currency.gold = Math.floor((this.currency.gold || 0) / 2);
      if (!this.bedsAlive[this.localTeam]) {
        this.eliminated = true;
        this.spectator = true;
        this.respawnTimer = 0;
        try { if (this.player) this.player.fly = true; } catch {}
        this._bannerText = 'Eliminated! Spectating...';
      } else {
        this.respawnTimer = 1;
        try { if (this.player) this.player.fly = true; } catch {}
      }
    } else {
      this.respawnTimer = 1;
      try { if (this.player) this.player.fly = true; } catch {}
    }
    this._updateHud(true);
    return true;
  }
  respawnLocal() {
    if (!this.active) return false;
    this._eatCharging = false;
    try { if (this.player) this.player.bowSlow = false; } catch {}
    this._ensureAppleSlot(); // both players always carry a golden apple
    const spawn = this._spawnFor(this.localTeam);
    this._teleportPlayer(spawn.pos, spawn.yaw);
    this.health = 20;
    this.respawnTimer = 0;
    this.goalTimer = 0;
    if (this.eliminated) {
      this.spectator = true;
      try { if (this.player) this.player.fly = true; } catch {}
    } else {
      this.spectator = false;
      try { if (this.player) this.player.fly = false; } catch {}
    }
    this._updateHud(true);
    return true;
  }

  // ---- win / beds / goals -------------------------------------------------------------
  _checkWin() {
    if (!this.active || this.ended) return -1;
    if (this.mode === 'bridge') {
      for (let t = 0; t < 2; t++) {
        if ((this.scores[t] || 0) >= 5) {
          this.ended = true; this.winner = t;
          this._bannerText = t === this.localTeam ? 'Victory! 🏆' : `${this._teamName(t)} wins!`;
          this._chat('The Bridge', this._bannerText);
          this._updateHud(true);
          return t;
        }
      }
      return -1;
    }
    const alive = [];
    for (let t = 0; t < this.teamCount; t++) if (this.bedsAlive[t]) alive.push(t);
    if (alive.length === 1) {
      this.ended = true; this.winner = alive[0];
      this._bannerText = alive[0] === this.localTeam ? 'Victory! 🏆' : `${this._teamName(alive[0])} wins!`;
      this._chat('BedWars', this._bannerText);
      this._updateHud(true);
      return alive[0];
    }
    if (alive.length === 0) {
      this.ended = true; this.winner = -1; this._bannerText = 'Draw!';
      this._updateHud(true);
    }
    return -1;
  }
  _checkBeds() {
    if (this.mode !== 'bedwars' || !this.world || typeof this.world.getBlock !== 'function') return;
    for (let t = 0; t < this.teamCount; t++) {
      if (!this.bedsAlive[t]) continue;
      const bp = this._bedPos(t);
      if (!bp) continue;
      let cur;
      try { cur = this.world.getBlock(bp.x, bp.y, bp.z); } catch { continue; }
      if (cur === BLOCK.AIR) {
        this.bedsAlive[t] = false;
        this._send('bed', { team: t });
        this._chat('BedWars', `${this._teamName(t)} Bed destroyed!`);
        this._checkWin();
      }
    }
  }
  _resetPositions() {
    const spawn = this._spawnFor(this.localTeam);
    if (!this.spectator) this._teleportPlayer(spawn.pos, spawn.yaw);
    if (this.health > 0 && !this.eliminated) this.health = 20;
    this.goalTimer = 0;
    for (const bot of this.bots) {
      bot.hp = 20; bot.respawn = 0; bot.atkCd = 0; bot.wpIndex = 0;
      try { bot.pos.copy(bot.spawn); bot.vel.set(0, 0, 0); if (bot.group) { bot.group.visible = true; bot.group.position.copy(bot.pos); } } catch {}
    }
  }
  _updateBridgeGoal(dt) {
    if (this.mode !== 'bridge' || this.ended || this.eliminated || this.respawnTimer > 0 || this.health <= 0) return;
    // You must actually TOUCH a portal block in the enemy pit (the portal
    // floor cells) — merely being in the pit area scores nothing.
    const defTeam = 1 - this.localTeam;
    const pitX0 = defTeam === 1 ? 132 - (this.eastShift || 0) : 26;
    const p = this._playerPosVec();
    let touching = false;
    try {
      outer:
      for (let x = pitX0; x <= pitX0 + 2; x++) {
        for (let z = 79; z <= 81; z++) {
          if (this.world.getBlock(x, 40, z) !== BLOCK.PORTAL) continue;
          const eps = 0.01;
          if (p.x + 0.3 + eps > x && p.x - 0.3 - eps < x + 1 &&
              p.z + 0.3 + eps > z && p.z - 0.3 - eps < z + 1 &&
              p.y < 41 + eps && p.y + 1.8 > 40 - eps) { touching = true; break outer; }
        }
      }
    } catch {}
    if (touching) {
      this.goalTimer = 0;
      this.scores[this.localTeam] = (this.scores[this.localTeam] || 0) + 1;
      this._send('goal', { team: this.localTeam });
      this._chat('The Bridge', `${this._teamName(this.localTeam)} scored! ${this.scores[0]} - ${this.scores[1]}`);
      this._bannerText = `${this._teamName(this.localTeam)} scored! ${this.scores[0]} - ${this.scores[1]}`;
      this._bannerTimer = 2;
      this._resetPositions();
      // Scoring costs you your life: you die in the goal and respawn (1s)
      // at your spawn like any other death (unless that point won the game).
      if ((this.scores[this.localTeam] || 0) < 5) {
        this._pointCountdown = 5; // 5s reset countdown
        this.die('goal');
      }
      this._checkWin();
      this._updateHud(true);
    }
  }

  // ---- remote events ---------------------------------------------------------------------
  // ---- Bridge: east platform slowly slides west until the bridge rows touch
  _isHostStep() {
    if (!this._isConnected()) return true;
    if (this.localTeam === 0) return true;
    // Blue drives only if no red player is present.
    return !this._remoteCandidates().some((r) => ((((parseInt(r.id, 10) - 1) % 2) + 2) % 2) === 0);
  }
  _shiftEastIsland() {
    if (this.mode !== 'bridge') return;
    const shift = this.eastShift || 0;
    if (shift >= 41) return;
    const x0 = 101 - shift, x1 = 140;
    const cells = [];
    try {
      for (let x = x0; x <= x1; x++) for (let y = 0; y <= 54; y++) for (let z = 70; z <= 90; z++) {
        const id = this.world.getBlock(x, y, z);
        if (id) cells.push([x, y, z, id]);
      }
    } catch { return; }
    for (const [x, y, z] of cells) this._set(x, y, z, BLOCK.AIR);
    for (const [x, y, z, id] of cells) this._set(x - 1, y, z, id);
    this.eastShift = shift + 1;
    try {
      const p = this._playerRawPos();
      if (p && p.x >= x0) p.x -= 1;
    } catch {}
    for (const bot of this.bots) {
      try {
        if (bot.team === 1) {
          bot.pos.x -= 1; bot.spawn.x -= 1;
          if (bot.group) bot.group.position.x -= 1;
        }
      } catch {}
    }
    try {
      const players = this.mp && this.mp.players;
      const entries = players instanceof Map ? players.values() : [];
      for (const e of entries) {
        const g = e && e.group;
        if (g && g.position && g.position.x >= x0) {
          g.position.x -= 1;
          if (e.target) e.target.x -= 1;
        }
      }
    } catch {}
    try { if (this.world) this.world.dirty = true; } catch {}
  }

  onRemoteEvent(type, data = {}) {
    if (!data || typeof data !== 'object') data = {};
    switch (type) {
      case 'bed': {
        const t = parseInt(data.team, 10);
        if (Number.isFinite(t) && this.bedsAlive[t]) {
          this.bedsAlive[t] = false;
          this._chat('BedWars', `${this._teamName(t)} Bed destroyed!`);
          this._checkWin();
          this._updateHud(true);
        }
        break;
      }
      case 'goal': {
        const t = parseInt(data.team, 10);
        if (Number.isFinite(t)) {
          this.scores[t] = (this.scores[t] || 0) + 1;
          this._chat('The Bridge', `${this._teamName(t)} scored! ${this.scores[0]} - ${this.scores[1]}`);
          this._bannerText = `${this._teamName(t)} scored! ${this.scores[0]} - ${this.scores[1]}`;
          this._bannerTimer = 2;
          this._resetPositions();
          if ((this.scores[t] || 0) < 5) this._pointCountdown = 5;
          this._checkWin();
          this._updateHud(true);
        }
        break;
      }
      case 'arrow': {
        try {
          const o = new THREE.Vector3(Number(data.x) || 0, Number(data.y) || 0, Number(data.z) || 0);
          const v = new THREE.Vector3(Number(data.vx) || 0, Number(data.vy) || 0, Number(data.vz) || 0);
          if (v.lengthSq() > 0) this._spawnArrow(o, v, Number(data.dmg) || 1, parseInt(data.team, 10) || 0, data.shooterId ?? null, false, Number(data.grav));
        } catch {}
        break;
      }
      case 'hit': {
        const myId = this.mp ? this.mp.id : undefined;
        if (myId !== undefined && myId !== null && String(data.targetId) === String(myId)) {
          const fp = new THREE.Vector3(data.fx || 0, data.fy || 0, data.fz || 0);
          fp.sprint = !!data.sprint;
          fp.crit = !!data.crit;
          if (Number.isFinite(data.kbPower)) fp.kbPower = Number(data.kbPower);
          if (Number.isFinite(data.kbVy)) fp.kbVy = Number(data.kbVy);
          fp.arrow = !!data.arrow;
          this.applyHit(data.dmg !== undefined ? data.dmg : 2, fp);
        }
        break;
      }
      case 'death': {
        const who = data.name || data.playerName || (data.team !== undefined && data.team !== null ? this._teamName(parseInt(data.team, 10)) : 'Player');
        this._chat('Game', `${who} died (${data.cause || 'unknown'})`);
        break;
      }
      case 'shift': {
        if (this.mode === 'bridge') this._shiftEastIsland();
        break;
      }
      case 'spectate-all': {
        if (this.mode === 'bridge') {
          const ts = parseInt(data.teamSize, 10);
          if (Number.isFinite(ts) && ts >= 1 && ts <= 3) this.playersPerTeam = ts;
          this._forceSpectate();
        }
        break;
      }
      case 'reset': {
        if (this.mode) this.start(this.mode, { bots: this._botsArg, silent: true, teamSize: data.teamSize });
        break;
      }
      default: break;
    }
  }

  // ---- HUD --------------------------------------------------------------------------------
  _updateHud(force = false) {
    if (typeof document === 'undefined') return;
    const hud = this._el('mode-hud');
    const title = this._el('mode-title');
    const status = this._el('mode-status');
    const currency = this._el('mode-currency');
    const banner = this._el('mode-banner');
    if (this.active) this._showEl(hud); else this._hideEl(hud);
    if (title) { try { title.textContent = this.mode === 'bridge' ? 'The Bridge' : 'BedWars'; } catch {} }
    if (status) {
      try {
        if (this._statusTimer > 0 && this._statusText) status.textContent = this._statusText;
        else if (this.mode === 'bridge') status.textContent = `Score ${this.scores[0] || 0} - ${this.scores[1] || 0} first to 5`;
        else {
          const beds = this._teams().map((t, i) => `${t.name[0]}${this.bedsAlive[i] ? '✓' : '✗'}`).join(' ');
          status.textContent = `You are ${this._teamName(this.localTeam)} | Beds: ${beds}`;
        }
      } catch {}
    }
    if (currency) {
      try {
        const arrowTxt = (this.arrowCount || 0) > 0 ? '🏹×1' : `🏹…${Math.max(0, Math.ceil(5 - (this._arrowRegen || 0)))}s`;
        const appleTxt = `🍎×${Math.max(0, this.appleCount || 0)}`;
        if (this.mode === 'bridge') currency.textContent = `❤ ${Math.ceil(this.health)}  Score ${this.scores[0] || 0} - ${this.scores[1] || 0}  ${arrowTxt}  ${appleTxt}`;
        else currency.textContent = `⛓ ${this.currency.iron || 0}  🥇 ${this.currency.gold || 0}  💎 ${this.currency.diamond || 0}  💚 ${this.currency.emerald || 0}  ❤ ${Math.ceil(this.health)}  Sword Lv${this.swordLvl} Pick Lv${this.pickLvl}  ${arrowTxt}  ${appleTxt}`;
      } catch {}
    }
    const heartsEl = this._el('mode-hearts');
    if (heartsEl) {
      try {
        const hpOnly = Math.max(0, Math.ceil(this.health || 0));
        const hp = Math.max(0, Math.min(20, Math.ceil((this.health || 0) + (this.absorption || 0))));
        let html = '';
        for (let i = 0; i < 10; i++) {
          const v = hp - i * 2;
          const absorbOnly = i * 2 >= hpOnly;
          const cls = absorbOnly && v >= 1 ? 'absorb' : v >= 2 ? 'full' : v === 1 ? 'half' : 'empty';
          html += `<span class="heart ${cls}">♥</span>`;
        }
        heartsEl.innerHTML = html;
      } catch {}
    }
    // Player list: everyone connected, in the queue (waiting room) or in game.
    const playersEl = this._el('mode-players');
    if (playersEl) {
      try {
        const stageOf = (pos, isMe) => {
          if (this.mode !== 'bridge') return 'in game';
          if (isMe) {
            if (this.spectator) return 'spectating';
            if (!this.bridgeStarted) return 'in queue';
            return 'in game';
          }
          return pos && pos.y >= 60 ? 'in queue' : 'in game';
        };
        const myName = (this.mp && this.mp.name) || 'You';
        const lines = [`${myName} (you) — ${stageOf(null, true)}`];
        const entries = this.mp && this.mp.players;
        if (entries && typeof entries.forEach === 'function') {
          entries.forEach((e, id) => {
            const pos = this._entryPos(e);
            lines.push(`${e.name || 'Player' + id} — ${stageOf(pos, false)}`);
          });
        }
        playersEl.textContent = lines.join('\n');
      } catch {}
    }
    if (banner) {
      let text = '';
      if (this.ended && this._bannerText) text = this._bannerText;
      else if (this.eliminated) text = 'Eliminated! Spectating...';
      else if (this.respawnTimer > 0) text = 'Respawning...';
      else if (this._bannerTimer > 0 && this._bannerText) text = this._bannerText;
      try { banner.textContent = text; } catch {}
      if (text) this._showEl(banner); else this._hideEl(banner);
    }
  }

  // ---- main update ---------------------------------------------------------------------------
  update(dt) {
    if (!this.active) return;
    if (!Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, 10);
    this._time += dt;
    let _bridgeWaiting = false;
    if (this._statusTimer > 0) this._statusTimer = Math.max(0, this._statusTimer - dt);
    if (this._bannerTimer > 0) this._bannerTimer = Math.max(0, this._bannerTimer - dt);
    this._attackCd = Math.max(0, (this._attackCd || 0) - dt);
    this._hurtCd = Math.max(0, (this._hurtCd || 0) - dt);
    // Arrow regen: 1 arrow back 5s after the last shot.
    if ((this.arrowCount || 0) < 1) {
      this._arrowRegen = (this._arrowRegen || 0) + dt;
      if (this._arrowRegen >= 5) { this.arrowCount = 1; this._arrowRegen = 0; this._updateHud(true); }
    }
    this._updateArrows(dt);
    // Eating animation finishes by itself after 1.6s of holding.
    if (this._eatCharging && performance.now() / 1000 - (this._eatStartT || 0) >= 1.6) this.eatRelease(1.6);

    // The Bridge flow: bridges start connected. Players wait inside their
    // glass room above the island; once a second player is in, a 10s
    // countdown runs in the room, then everyone drops to their spawn.
    // After each point there's a 5s reset countdown at the spawns.
    // Late joiners fly-spectate instead.
    if (this.mode === 'bridge' && !this.ended) {
      // Over-capacity joins mid-match (e.g. a third person in a 1v1): send
      // everyone spectating the game they were in.
      if (!this.spectator && this.bridgeStarted && !this._botsArg && this._isConnected()) {
        let othersNow = 0;
        try { if (this.mp.players && typeof this.mp.players.size === 'number') othersNow = this.mp.players.size; } catch {}
        if (othersNow >= 2 * (this.playersPerTeam || 1)) {
          this._forceSpectate();
          this._send('spectate-all', { teamSize: this.playersPerTeam });
        }
      }
      if (this._bridgePhase === 'spectate' || this.spectator) {
        this._bannerText = 'Spectating — match already in progress';
        this._bannerTimer = 0.3;
        _bridgeWaiting = true;
        try { if (this.player) this.player.fly = true; } catch {}
      } else if (!this.bridgeStarted) {
        let totalPlayers = 1 + this.bots.length;
        try {
          if (this._isConnected() && this.mp && this.mp.players && typeof this.mp.players.size === 'number') {
            totalPlayers += this.mp.players.size;
          }
        } catch {}
        // Match starts when enough players are in: full capacity for
        // 2v2/3v3 (bots count as filled slots in practice mode).
        const requiredPlayers = this._botsArg ? 2 : 2 * (this.playersPerTeam || 1);
        if (this._bridgePhase !== 'countdown') {
          if (totalPlayers >= requiredPlayers) {
            this._bridgePhase = 'countdown';
            this._bridgeCountdown = 10;
          } else {
            this._bannerText = `Waiting for players… (${totalPlayers}/${requiredPlayers})`;
            this._bannerTimer = 0.3;
          }
        }
        if (this._bridgePhase === 'countdown') {
          this._bridgeCountdown -= dt;
          this._bannerText = `Starting in ${Math.max(1, Math.ceil(this._bridgeCountdown))}...`;
          this._bannerTimer = 0.3;
          if (this._bridgeCountdown <= 0) {
            this.bridgeStarted = true;
            this._bridgePhase = 'playing';
            this._bannerText = 'GO!';
            this._bannerTimer = 2;
            const sp = this._spawnFor(this.localTeam);
            this._teleportPlayer(sp.pos, sp.yaw);
            try { if (this.player) this.player.fly = false; } catch {}
          }
        }
        if (!this.bridgeStarted) {
          _bridgeWaiting = true;
          try { if (this.player) this.player.fly = false; } catch {}
          // Stay inside the glass room (can walk around in it); only
          // teleport back if somehow outside its bounds.
          const room = this._waitingRoomFor(this.localTeam);
          const pp = this._playerRawPos();
          const outside = !pp || pp.x < room.minX || pp.x > room.maxX ||
            pp.z < room.minZ || pp.z > room.maxZ || pp.y < 72.2 || pp.y > 75.8;
          if (outside) { this._teleportPlayer(room.pos, room.yaw); this._zeroVel(); }
        }
      } else if (this._pointCountdown > 0) {
        // 5s countdown after each point, held at spawns.
        this._pointCountdown -= dt;
        this._bannerText = this._pointCountdown > 0
          ? `Next point in ${Math.max(1, Math.ceil(this._pointCountdown))}...`
          : 'GO!';
        this._bannerTimer = this._pointCountdown > 0 ? 0.3 : 2;
        _bridgeWaiting = true;
        const sp = this._spawnFor(this.localTeam);
        const pp2 = this._playerRawPos();
        if (!pp2 || Math.abs(pp2.x - sp.pos.x) > 0.6 || Math.abs(pp2.z - sp.pos.z) > 0.6 || Math.abs(pp2.y - sp.pos.y) > 1.5) {
          this._teleportPlayer(sp.pos, sp.yaw);
        }
        try { if (this.player) this.player.fly = true; } catch {}
        this._zeroVel();
        if (this._pointCountdown <= 0) {
          try { if (this.player) this.player.fly = false; } catch {}
          _bridgeWaiting = false;
        }
      }
    }

    // Respawn countdown: hover locked at spawn, then respawn.
    if (this.respawnTimer > 0) {
      this.respawnTimer -= dt;
      const spawn = this._spawnFor(this.localTeam);
      this._teleportPlayer(spawn.pos, spawn.yaw);
      try { if (this.player) this.player.fly = true; } catch {}
      this._zeroVel();
      if (this.respawnTimer <= 0) this.respawnLocal();
    } else if (!this.eliminated && !this.spectator && this.health > 0) {
      const pp = this._playerPosVec();
      if (pp.y < 35) this.die('void'); // void zone 3 blocks lower than before (was 38)
    }

    if (!this.ended && !_bridgeWaiting) {
      this._updateGenerators(dt);
      this._bedTimer += dt;
      if (this._bedTimer >= 0.3) { this._bedTimer = 0; this._checkBeds(); }
      this._updateBridgeGoal(dt);
    }
    // Bridge: east platform slides west until the bridge rows touch.
    if (this.mode === 'bridge' && !this.ended && (this.eastShift || 0) < 41) {
      this._shiftTimer = (this._shiftTimer || 0) + dt;
      if (this._shiftTimer >= 0.6) {
        this._shiftTimer = 0;
        if (this._isHostStep()) {
          this._shiftEastIsland();
          this._send('shift', {});
        }
      }
    }
    if (!_bridgeWaiting) this._updateBots(dt);

    this._hudTimer += dt;
    if (this._hudTimer >= 0.25) { this._hudTimer = 0; this._updateHud(); }
  }
}
