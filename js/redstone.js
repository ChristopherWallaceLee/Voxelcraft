// Redstone simulation — a faithful-enough subset of Minecraft mechanics:
//   * Wire power 0..15 with decay, diagonal up/down connections, and
//     conduction through solid blocks (weak power).
//   * Sources: redstone block (15), lever, buttons (timed pulses),
//     pressure plates (any player standing on them), torches (invert when
//     the block below is powered), daylight sensors (time-of-day signal).
//   * Repeaters: 2-tick delay, directional, side-locked by another repeater.
//   * Comparators: compare/subtract modes, right-click to toggle.
//   * Pistons: push up to 12 blocks (sticky pistons pull back), small
//     components in the path are destroyed, heads/wiring simplified.
//   * Observers: 2-tick pulse when the watched block changes.
//   * Lamps and TNT (prime -> fuse -> explosion, chain reactions).
// Every client simulates locally from the same block edits, so mechanics
// stay in sync over multiplayer. Fixed 50 ms ticks (20/s like Minecraft).
import { BLOCK, BLOCK_DEFS, DIRS } from './blocks.js';
import { WORLD_X, WORLD_Y, WORLD_Z } from './world.js';

const TICK = 0.05;
const key = (x, y, z) => `${x},${y},${z}`;

// kind lookup for directional ids, built from BLOCK_DEFS metadata.
const DIR_KIND = new Map();
for (const [idStr, def] of Object.entries(BLOCK_DEFS)) {
  if (def.facingIndex == null) continue;
  const kind = {
    'Redstone Repeater (on)': 'repeater', 'Redstone Repeater': 'repeater',
    'Redstone Comparator': 'comparator', 'Redstone Comparator (on)': 'comparator', 'Piston': 'piston',
    'Sticky Piston': 'sticky', 'Piston Head': 'head', 'Observer': 'observer',
  }[def.name];
  if (kind) DIR_KIND.set(Number(idStr), { kind, dir: def.facingIndex, def });
}
const REPEATER_ON = new Map(); // dir -> on-variant id
const REPEATER_OFF = new Map();
for (const [id, info] of DIR_KIND) {
  if (info.kind !== 'repeater') continue;
  (BLOCK_DEFS[id].name.includes('(on)') ? REPEATER_ON : REPEATER_OFF).set(info.dir, id);
}
const COMPARATOR_ON = new Map(); // dir -> on-variant id
const COMPARATOR_OFF = new Map();
for (const [id, info] of DIR_KIND) {
  if (info.kind !== 'comparator') continue;
  (BLOCK_DEFS[id].name.includes('(on)') ? COMPARATOR_ON : COMPARATOR_OFF).set(info.dir, id);
}
function headIdFor(dir, sticky) {
  for (const [id, info] of DIR_KIND) {
    if (info.kind === 'head' && info.dir === dir) return id;
  }
  return BLOCK.PISTON_HEAD_N;
}
const SMALL = new Set([
  BLOCK.REDSTONE_WIRE, BLOCK.REDSTONE_TORCH, BLOCK.REDSTONE_TORCH_OFF,
  BLOCK.LEVER_OFF, BLOCK.LEVER_ON, BLOCK.BUTTON_STONE, BLOCK.BUTTON_STONE_PRESSED,
  BLOCK.BUTTON_WOOD, BLOCK.BUTTON_WOOD_PRESSED,
  BLOCK.PRESSURE_PLATE_STONE, BLOCK.PRESSURE_PLATE_STONE_PRESSED,
  BLOCK.PRESSURE_PLATE_WOOD, BLOCK.PRESSURE_PLATE_WOOD_PRESSED,
]);
// Small attachment blocks that BREAK when a piston pushes into them.
// (Repeaters/comparators/observers are pushable blocks in Minecraft and
// move instead; daylight sensors are immovable in Java Edition.)
const isSmall = (id) => SMALL.has(id);
const ORTHO = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];

export class RedstoneEngine {
  // hooks: setBlock(x,y,z,id) (goes through main's wrapper: records + syncs),
  //        getPlayerCells() -> [{x,y,z}] feet positions (local + remote),
  //        getDaySignal() -> 0..15
  constructor(world, hooks) {
    this.world = world;
    this.setBlock = hooks.setBlock;
    this.getPlayerCells = hooks.getPlayerCells || (() => []);
    this.getDaySignal = hooks.getDaySignal || (() => 0);
    this.tracked = new Set();       // "x,y,z" of every redstone-relevant cell
    this.wirePower = new Map();
    this.blockPower = new Map();
    this.repeaterState = new Map(); // key -> {out:0|1, timer, delay:1..4}
    this.comparatorState = new Map(); // key -> {out:0..15, mode:0|1, pending, timer}
    this.dayState = new Map(); // key -> {inverted:boolean} (daylight sensors)
    this.observerState = new Map(); // key -> {prev, pulse}
    this.buttonTimers = new Map();  // key -> {left, idleId}
    this.tntTimers = new Map();     // key -> ticks left
    this.pistonsExtended = new Set();
    this.acc = 0;
    this._scanWorld();
  }

  _scanWorld() {
    for (let y = 0; y < WORLD_Y; y++)
      for (let z = 0; z < WORLD_Z; z++)
        for (let x = 0; x < WORLD_X; x++) {
          const id = this.world.getBlock(x, y, z);
          if (this._relevant(id)) this.tracked.add(key(x, y, z));
        }
  }
  _relevant(id) {
    return id >= 16 && id !== BLOCK.SLIME_BLOCK;
  }

  // Called from main's setBlock wrapper on EVERY block change.
  notify(x, y, z) {
    const k = key(x, y, z);
    const id = this.world.getBlock(x, y, z);
    if (this._relevant(id)) {
      this.tracked.add(k);
    } else {
      this.tracked.delete(k);
      this.repeaterState.delete(k);
      this.comparatorState.delete(k);
      this.dayState.delete(k);
      this.observerState.delete(k);
      this.buttonTimers.delete(k);
      this.tntTimers.delete(k);
      this.pistonsExtended.delete(k);
    }
  }

  // Full reset + rescan (used after a multiplayer world regenerate).
  rescan() {
    this.tracked.clear();
    this.wirePower.clear();
    this.blockPower.clear();
    this.repeaterState.clear();
    this.comparatorState.clear();
    this.dayState.clear();
    this.observerState.clear();
    this.buttonTimers.clear();
    this.tntTimers.clear();
    this.pistonsExtended.clear();
    this._scanWorld();
  }

  // --- public actions (from main's use-block handler) ---------------------
  pressButton(x, y, z) {
    const id = this.world.getBlock(x, y, z);
    const map = {
      [BLOCK.BUTTON_STONE]: [BLOCK.BUTTON_STONE_PRESSED, 20],
      [BLOCK.BUTTON_WOOD]: [BLOCK.BUTTON_WOOD_PRESSED, 30],
      [BLOCK.BUTTON_STONE_PRESSED]: [BLOCK.BUTTON_STONE_PRESSED, 20],
      [BLOCK.BUTTON_WOOD_PRESSED]: [BLOCK.BUTTON_WOOD_PRESSED, 30],
    }[id];
    if (!map) return false;
    const [pressedId, ticks] = map;
    if (id !== pressedId) this.setBlock(x, y, z, pressedId);
    this.buttonTimers.set(key(x, y, z), { left: ticks, idleId: id === BLOCK.BUTTON_STONE_PRESSED ? BLOCK.BUTTON_STONE : id === BLOCK.BUTTON_WOOD_PRESSED ? BLOCK.BUTTON_WOOD : id });
    return true;
  }

  toggleComparatorMode(x, y, z) {
    const k = key(x, y, z);
    const st = this.comparatorState.get(k) || { out: 0, mode: 0 };
    st.mode = st.mode ? 0 : 1;
    this.comparatorState.set(k, st);
    return st.mode;
  }
  setComparatorMode(x, y, z, mode) {
    const k = key(x, y, z);
    const st = this.comparatorState.get(k) || { out: 0, mode: 0 };
    st.mode = mode ? 1 : 0;
    this.comparatorState.set(k, st);
  }

  cycleRepeaterDelay(x, y, z) {
    const k = key(x, y, z);
    const st = this.repeaterState.get(k) || { out: 0, timer: 0, delay: 1 };
    st.delay = (st.delay || 1) % 4 + 1;
    this.repeaterState.set(k, st);
    return st.delay;
  }
  setRepeaterDelay(x, y, z, setting) {
    const k = key(x, y, z);
    const st = this.repeaterState.get(k) || { out: 0, timer: 0, delay: 1 };
    st.delay = Math.min(4, Math.max(1, setting | 0));
    this.repeaterState.set(k, st);
  }
  toggleDaylightInverted(x, y, z) {
    const k = key(x, y, z);
    const st = this.dayState.get(k) || { inverted: false };
    st.inverted = !st.inverted;
    this.dayState.set(k, st);
    return st.inverted ? 1 : 0;
  }
  setDaylightInverted(x, y, z, inverted) {
    this.dayState.set(key(x, y, z), { inverted: !!inverted });
  }

  // --- power queries --------------------------------------------------------
  // Level block at (x,y,z) emits INTO the cell (tx,ty,tz) this tick.
  _emitsTo(x, y, z, tx, ty, tz) {
    const id = this.world.getBlock(x, y, z);
    switch (id) {
      case BLOCK.REDSTONE_BLOCK:
      case BLOCK.LEVER_ON:
      case BLOCK.BUTTON_STONE_PRESSED:
      case BLOCK.BUTTON_WOOD_PRESSED:
      case BLOCK.PRESSURE_PLATE_STONE_PRESSED:
      case BLOCK.PRESSURE_PLATE_WOOD_PRESSED:
        return 15;
      case BLOCK.REDSTONE_TORCH:
        return (tx === x && tz === z && ty < y) ? 0 : 15; // not downward
      case BLOCK.DAYLIGHT_SENSOR:
        { const s = this.getDaySignal(); return this.dayState.get(key(x, y, z))?.inverted ? 15 - s : s; }
      default: {
        const info = DIR_KIND.get(id);
        if (!info) return 0;
        const d = DIRS[info.dir];
        if (info.kind === 'repeater') {
          const st = this.repeaterState.get(key(x, y, z));
          return (st && st.out && tx === x + d[0] && ty === y + d[1] && tz === z + d[2]) ? 15 : 0;
        }
        if (info.kind === 'comparator') {
          const st = this.comparatorState.get(key(x, y, z));
          return (st && tx === x + d[0] && ty === y + d[1] && tz === z + d[2]) ? st.out : 0;
        }
        if (info.kind === 'observer') {
          const st = this.observerState.get(key(x, y, z));
          return (st && st.pulse > 0 && tx === x - d[0] && ty === y - d[1] && tz === z - d[2]) ? 15 : 0;
        }
        return 0;
      }
    }
  }

  // Non-directional source level of the block AT a cell (for reading a
  // source block as an input, e.g. comparator backed by a redstone block).
  _selfEmit(x, y, z) {
    switch (this.world.getBlock(x, y, z)) {
      case BLOCK.REDSTONE_BLOCK:
      case BLOCK.LEVER_ON:
      case BLOCK.BUTTON_STONE_PRESSED:
      case BLOCK.BUTTON_WOOD_PRESSED:
      case BLOCK.PRESSURE_PLATE_STONE_PRESSED:
      case BLOCK.PRESSURE_PLATE_WOOD_PRESSED:
      case BLOCK.REDSTONE_TORCH:
        return 15;
      case BLOCK.DAYLIGHT_SENSOR:
        { const s = this.getDaySignal(); return this.dayState.get(key(x, y, z))?.inverted ? 15 - s : s; }
      default:
        return 0;
    }
  }

  // Power received by cell (x,y,z) from wires, blocks and neighbours.
  receivedPower(x, y, z) {
    let p = this.wirePower.get(key(x, y, z)) || 0;
    p = Math.max(p, this._selfEmit(x, y, z));
    p = Math.max(p, this.blockPower.get(key(x, y, z)) || 0);
    for (const d of DIRS) {
      const nx = x + d[0], ny = y + d[1], nz = z + d[2];
      p = Math.max(p, this._emitsTo(nx, ny, nz, x, y, z));
      if (this.world.getBlock(nx, ny, nz) === BLOCK.REDSTONE_WIRE) {
        p = Math.max(p, this.wirePower.get(key(nx, ny, nz)) || 0);
      }
    }
    // also straight up/down neighbours (DIRS are horizontal only)
    p = Math.max(p,
      this._emitsTo(x, y - 1, z, x, y, z),
      this._emitsTo(x, y + 1, z, x, y, z));
    if (this.world.getBlock(x, y - 1, z) === BLOCK.REDSTONE_WIRE) p = Math.max(p, this.wirePower.get(key(x, y - 1, z)) || 0);
    if (this.world.getBlock(x, y + 1, z) === BLOCK.REDSTONE_WIRE) p = Math.max(p, this.wirePower.get(key(x, y + 1, z)) || 0);
    return p;
  }

  _wireNeighbors(x, y, z) {
    const out = [];
    const seen = new Set();
    const push = (nx, ny, nz) => {
      const k = key(nx, ny, nz);
      if (seen.has(k)) return;
      seen.add(k);
      if (this.world.getBlock(nx, ny, nz) === BLOCK.REDSTONE_WIRE) out.push([nx, ny, nz]);
    };
    for (const d of DIRS) push(x + d[0], y + d[1], z + d[2]);
    for (const dx of [-1, 0, 1]) for (const dz of [-1, 0, 1]) {
      if (!dx && !dz) continue;
      push(x + dx, y, z + dz);
      push(x + dx, y - 1, z + dz);
      push(x + dx, y + 1, z + dz);
    }
    push(x, y - 1, z); push(x, y + 1, z);
    return out;
  }

  _computePower() {
    this.wirePower = new Map();
    this.blockPower = new Map();
    const seedWire = (x, y, z, level) => {
      if (level <= 0) return;
      const k = key(x, y, z);
      if ((this.wirePower.get(k) || 0) >= level) return;
      this.wirePower.set(k, level);
      if (level > 1) {
        for (const [nx, ny, nz] of this._wireNeighbors(x, y, z)) seedWire(nx, ny, nz, level - 1);
      }
    };
    const strongAt = (x, y, z) => {
      // emitter level into any adjacent cell (ignoring direction exceptions
      // except torch-downward handled via _emitsTo per-target below)
      return {
        level: Math.max(
          this._emitsTo(x, y, z, x + 1, y, z),
          this._emitsTo(x, y, z, x - 1, y, z),
          this._emitsTo(x, y, z, x, y, z + 1),
          this._emitsTo(x, y, z, x, y, z - 1),
          this._emitsTo(x, y, z, x, y + 1, z),
        ),
      }.level;
    };

    for (let pass = 0; pass < 3; pass++) {
      // 1) wires fed by tracked emitters (and by block power on later passes)
      for (const k of this.tracked) {
        const [x, y, z] = k.split(',').map(Number);
        const id = this.world.getBlock(x, y, z);
        if (id === BLOCK.REDSTONE_WIRE) continue;
        const lvl = pass === 0 ? strongAt(x, y, z) : (this.blockPower.get(k) || 0);
        if (lvl <= 0) continue;
        const targets = [
          ...DIRS.map((d) => [x + d[0], y + d[1], z + d[2]]),
          [x, y + 1, z], [x, y - 1, z],
        ];
        for (const [tx, ty, tz] of targets) {
          if (this.world.getBlock(tx, ty, tz) !== BLOCK.REDSTONE_WIRE) continue;
          const into = pass === 0 ? this._emitsTo(x, y, z, tx, ty, tz) : lvl;
          if (into > 0) seedWire(tx, ty, tz, into);
        }
        // Diagonal wire connections to emitters (same-level + down-slope).
        for (const dx of [-1, 0, 1]) for (const dz of [-1, 0, 1]) {
          if (!dx && !dz) continue;
          for (const ty of [y, y - 1]) {
            const tx = x + dx, tz = z + dz;
            if (this.world.getBlock(tx, ty, tz) !== BLOCK.REDSTONE_WIRE) continue;
            const into = pass === 0 ? this._emitsTo(x, y, z, tx, ty, tz) : lvl;
            if (into > 0) seedWire(tx, ty, tz, into);
          }
        }
      }
      // 2) solid blocks adjacent to powered wire / strong sources get powered
      const raise = (x, y, z, level) => {
        if (level <= 0) return;
        const id = this.world.getBlock(x, y, z);
        const def = BLOCK_DEFS[id];
        if (!def || !def.solid || id === BLOCK.REDSTONE_WIRE) return;
        const k = key(x, y, z);
        if (level > (this.blockPower.get(k) || 0)) this.blockPower.set(k, level);
      };
      for (const [k, lvl] of this.wirePower) {
        const [x, y, z] = k.split(',').map(Number);
        for (const d of DIRS) raise(x + d[0], y + d[1], z + d[2], lvl);
        raise(x, y + 1, z, lvl); raise(x, y - 1, z, lvl);
      }
      for (const k of this.tracked) {
        const [x, y, z] = k.split(',').map(Number);
        const lvl = strongAt(x, y, z);
        if (lvl <= 0) continue;
        for (const d of DIRS) raise(x + d[0], y + d[1], z + d[2], this._emitsTo(x, y, z, x + d[0], y + d[1], z + d[2]));
        raise(x, y + 1, z, this._emitsTo(x, y, z, x, y + 1, z));
        raise(x, y - 1, z, this._emitsTo(x, y, z, x, y - 1, z));
      }
    }
  }

  // --- tick -------------------------------------------------------------------
  tick(dt) {
    this.acc += dt;
    let guard = 0;
    while (this.acc >= TICK && guard++ < 6) {
      this.acc -= TICK;
      this._step();
    }
    if (this.acc > TICK) this.acc = 0;
  }

  _step() {
    const cells = [...this.tracked].map((k) => k.split(',').map(Number));

    // Timers: buttons expiring, TNT fuses, observer pulses decay.
    for (const [k, t] of [...this.buttonTimers]) {
      if (--t.left <= 0) {
        this.buttonTimers.delete(k);
        const [x, y, z] = k.split(',').map(Number);
        const cur = this.world.getBlock(x, y, z);
        if (cur === BLOCK.BUTTON_STONE_PRESSED || cur === BLOCK.BUTTON_WOOD_PRESSED) {
          this.setBlock(x, y, z, t.idleId);
        }
      } else this.buttonTimers.set(k, t);
    }
    for (const [k, left] of [...this.tntTimers]) {
      if (left <= 1) {
        this.tntTimers.delete(k);
        const [x, y, z] = k.split(',').map(Number);
        if (this.world.getBlock(x, y, z) === BLOCK.TNT_PRIMED) this._explode(x, y, z);
      } else this.tntTimers.set(k, left - 1);
    }
    for (const st of this.observerState.values()) if (st.pulse > 0) st.pulse--;

    // Pressure plates follow player feet (local + remote avatars).
    const feet = this.getPlayerCells();
    for (const [x, y, z] of cells) {
      const id = this.world.getBlock(x, y, z);
      const plate = {
        [BLOCK.PRESSURE_PLATE_STONE]: [BLOCK.PRESSURE_PLATE_STONE_PRESSED, true],
        [BLOCK.PRESSURE_PLATE_STONE_PRESSED]: [BLOCK.PRESSURE_PLATE_STONE, true],
        [BLOCK.PRESSURE_PLATE_WOOD]: [BLOCK.PRESSURE_PLATE_WOOD_PRESSED, false],
        [BLOCK.PRESSURE_PLATE_WOOD_PRESSED]: [BLOCK.PRESSURE_PLATE_WOOD, false],
      }[id];
      if (!plate) continue;
      const [other, isStone] = plate;
      const pressedId = isStone ? BLOCK.PRESSURE_PLATE_STONE_PRESSED : BLOCK.PRESSURE_PLATE_WOOD_PRESSED;
      const stands = feet.some((p) =>
        p.x >= x && p.x < x + 1 && p.z >= z && p.z < z + 1 && p.y >= y - 0.6 && p.y <= y + 0.6);
      if (stands && id !== pressedId) this.setBlock(x, y, z, pressedId);
      else if (!stands && id === pressedId) this.setBlock(x, y, z, other);
    }

    this._computePower();

    // Torches invert based on the block below (uses this tick's blockPower).
    for (const [x, y, z] of cells) {
      const id = this.world.getBlock(x, y, z);
      const belowPowered = (this.blockPower.get(key(x, y - 1, z)) || 0) > 0;
      if (id === BLOCK.REDSTONE_TORCH && belowPowered) this.setBlock(x, y, z, BLOCK.REDSTONE_TORCH_OFF);
      else if (id === BLOCK.REDSTONE_TORCH_OFF && !belowPowered) this.setBlock(x, y, z, BLOCK.REDSTONE_TORCH);
    }

    // Repeaters (delay + side locking) and comparators.
    for (const [x, y, z] of cells) {
      const id = this.world.getBlock(x, y, z);
      const info = DIR_KIND.get(id);
      if (!info) continue;
      const d = DIRS[info.dir];
      const k = key(x, y, z);
      if (info.kind === 'repeater') {
        // Locked if a repeater on either side is outputting.
        const locked = [DIRS[(info.dir + 1) % 4], DIRS[(info.dir + 3) % 4]].some(([sx, sz]) => {
          const sId = this.world.getBlock(x + sx, y, z + sz);
          const sInfo = DIR_KIND.get(sId);
          if (!sInfo || sInfo.kind !== 'repeater') return false;
          const st = this.repeaterState.get(key(x + sx, y, z + sz));
          return !!(st && st.out);
        });
        if (locked) continue;
        const st = this.repeaterState.get(k) || { out: 0, timer: 0, delay: 1 };
        const input = this.receivedPower(x - d[0], y - d[1], z - d[2]) > 0 ? 1 : 0;
        if (input === st.out) st.timer = 0;
        else if (++st.timer >= (st.delay || 1) * 2) {
          st.out = input; st.timer = 0;
          const want = input ? REPEATER_ON.get(info.dir) : REPEATER_OFF.get(info.dir);
          if (want && want !== id) this.setBlock(x, y, z, want);
        }
        this.repeaterState.set(k, st);
      } else if (info.kind === 'comparator') {
        const st = this.comparatorState.get(k) || { out: 0, mode: 0, pending: 0, timer: 0 };
        const back = this.receivedPower(x - d[0], y - d[1], z - d[2]);
        const sideD = [DIRS[(info.dir + 1) % 4], DIRS[(info.dir + 3) % 4]];
        const side = Math.max(this.receivedPower(x + sideD[0][0], y, z + sideD[0][2]), this.receivedPower(x + sideD[1][0], y, z + sideD[1][2]));
        const target = st.mode === 1 ? Math.max(back - side, 0) : (back >= side ? back : 0);
        // 1 game-tick output delay (Minecraft comparator)
        if (target !== st.out) {
          if (st.pending !== target) { st.pending = target; st.timer = 0; }
          else if (++st.timer >= 1) { st.out = target; st.timer = 0; }
        } else { st.pending = target; st.timer = 0; }
        this.comparatorState.set(k, st);
        const want = st.out > 0 ? COMPARATOR_ON.get(info.dir) : COMPARATOR_OFF.get(info.dir);
        if (want && want !== id) this.setBlock(x, y, z, want);
      }
    }

    // Pistons.
    for (const [x, y, z] of cells) {
      const id = this.world.getBlock(x, y, z);
      const info = DIR_KIND.get(id);
      if (!info || (info.kind !== 'piston' && info.kind !== 'sticky')) continue;
      const k = key(x, y, z);
      // Quasi-connectivity (Java): also powered from directly above.
      const powered = this.receivedPower(x, y, z) > 0 || this.receivedPower(x, y + 1, z) > 0;
      const extended = this.pistonsExtended.has(k);
      if (powered && !extended) this._extend(x, y, z, info);
      else if (!powered && extended) this._retract(x, y, z, info);
    }

    // Lamps.
    for (const [x, y, z] of cells) {
      const id = this.world.getBlock(x, y, z);
      if (id !== BLOCK.REDSTONE_LAMP && id !== BLOCK.REDSTONE_LAMP_ON) continue;
      const on = this.receivedPower(x, y, z) > 0;
      const want = on ? BLOCK.REDSTONE_LAMP_ON : BLOCK.REDSTONE_LAMP;
      if (want !== id) this.setBlock(x, y, z, want);
    }

    // Observers: watched-block change -> pulse.
    for (const [x, y, z] of cells) {
      const id = this.world.getBlock(x, y, z);
      const info = DIR_KIND.get(id);
      if (!info || info.kind !== 'observer') continue;
      const d = DIRS[info.dir];
      const frontId = this.world.getBlock(x + d[0], y + d[1], z + d[2]);
      const k = key(x, y, z);
      const st = this.observerState.get(k);
      if (!st) { this.observerState.set(k, { prev: frontId, pulse: 0 }); continue; }
      if (frontId !== st.prev) { st.pulse = 2; st.prev = frontId; }
    }

    // TNT ignition from power.
    for (const [x, y, z] of cells) {
      if (this.world.getBlock(x, y, z) !== BLOCK.TNT) continue;
      if (this.receivedPower(x, y, z) > 0) {
        this.setBlock(x, y, z, BLOCK.TNT_PRIMED);
        this.tntTimers.set(key(x, y, z), 60 + Math.floor(Math.random() * 20));
      }
    }
  }

  // Minecraft push rules (Java): bedrock/obsidian-class blocks, piston
  // bases/heads and daylight sensors (block entities) cannot be pushed.
  _pushable(id) {
    if (!id || id === BLOCK.WATER) return false;
    if (id === BLOCK.BEDROCK || id === BLOCK.DAYLIGHT_SENSOR || id === BLOCK.TNT_PRIMED) return false;
    const info = DIR_KIND.get(id);
    if (info && (info.kind === 'piston' || info.kind === 'sticky' || info.kind === 'head')) return false;
    return true;
  }

  _captureStates(cells) {
    // cells: [{x,y,z,dx,dy,dz}] move destinations by (dx,dy,dz)
    const saved = new Map();
    for (const c of cells) {
      const k = key(c.x, c.y, c.z);
      const st = {};
      if (this.repeaterState.has(k)) st.rep = this.repeaterState.get(k);
      if (this.comparatorState.has(k)) st.comp = this.comparatorState.get(k);
      if (this.dayState.has(k)) st.day = this.dayState.get(k);
      if (Object.keys(st).length) saved.set(key(c.x + c.dx, c.y + c.dy, c.z + c.dz), st);
    }
    return saved;
  }
  _restoreStates(saved) {
    for (const [k, st] of saved) {
      if (st.rep) this.repeaterState.set(k, st.rep);
      if (st.comp) this.comparatorState.set(k, st.comp);
      if (st.day) this.dayState.set(k, st.day);
    }
  }

  // Line ahead of the piston + anything stuck to a slime block in it.
  _collectPushGroup(x, y, z, d) {
    const cells = [];
    const seen = new Set();
    const add = (cx, cy, cz, id) => {
      const k = key(cx, cy, cz);
      if (seen.has(k)) return null;
      seen.add(k);
      const c = { x: cx, y: cy, z: cz, id };
      cells.push(c);
      return c;
    };
    let cx = x + d[0], cy = y + d[1], cz = z + d[2];
    for (let i = 0; i < 12; i++) {
      const id = this.world.getBlock(cx, cy, cz);
      if (id === BLOCK.AIR || id === BLOCK.WATER || isSmall(id)) break;
      if (!this._pushable(id)) return null;
      add(cx, cy, cz, id);
      cx += d[0]; cy += d[1]; cz += d[2];
    }
    const baseKey = key(x, y, z);
    const queue = cells.filter((c) => c.id === BLOCK.SLIME_BLOCK);
    while (queue.length) {
      const c = queue.shift();
      for (const nd of ORTHO) {
        // Slime stickiness is perpendicular to the push direction, and a
        // horizontally-moving slime does not drag the block below it
        // (that's what lets slime machines slide along the ground).
        if (nd[0] === d[0] && nd[1] === d[1] && nd[2] === d[2]) continue;
        if (nd[0] === -d[0] && nd[1] === -d[1] && nd[2] === -d[2]) continue;
        if (d[1] === 0 && nd[1] === -1) continue;
        const nx = c.x + nd[0], ny = c.y + nd[1], nz = c.z + nd[2];
        const nk = key(nx, ny, nz);
        if (seen.has(nk) || nk === baseKey) continue;
        const nid = this.world.getBlock(nx, ny, nz);
        if (!nid || nid === BLOCK.WATER || isSmall(nid)) continue;
        if (!this._pushable(nid)) return null;
        const nc = add(nx, ny, nz, nid);
        if (nc && nid === BLOCK.SLIME_BLOCK) queue.push(nc);
        if (cells.length > 12) return null;
      }
    }
    return cells.length > 12 ? null : cells;
  }

  _extend(x, y, z, info) {
    const d = DIRS[info.dir];
    const cells = this._collectPushGroup(x, y, z, d);
    if (!cells) return;
    const inGroup = new Set(cells.map((c) => key(c.x, c.y, c.z)));
    for (const c of cells) {
      const dx = c.x + d[0], dy = c.y + d[1], dz = c.z + d[2];
      if (inGroup.has(key(dx, dy, dz))) continue;
      const did = this.world.getBlock(dx, dy, dz);
      if (did !== BLOCK.AIR && did !== BLOCK.WATER && !isSmall(did)) return;
    }
    const saved = this._captureStates(cells.map((c) => ({ ...c, dx: d[0], dy: d[1], dz: d[2] })));
    const sorted = [...cells].sort((a, b) =>
      (b.x * d[0] + b.y * d[1] + b.z * d[2]) - (a.x * d[0] + a.y * d[1] + a.z * d[2]));
    for (const c of sorted) this.setBlock(c.x + d[0], c.y + d[1], c.z + d[2], c.id);
    this.setBlock(x + d[0], y + d[1], z + d[2], headIdFor(info.dir, info.kind === 'sticky'));
    this.pistonsExtended.add(key(x, y, z));
    this._restoreStates(saved);
  }

  _retract(x, y, z, info) {
    const d = DIRS[info.dir];
    const hx = x + d[0], hy = y + d[1], hz = z + d[2];
    const headId = headIdFor(info.dir, info.kind === 'sticky');
    this.pistonsExtended.delete(key(x, y, z));
    if (this.world.getBlock(hx, hy, hz) !== headId) return;

    // Sticky: pull the block in front of the head (and its slime group).
    let cells = [];
    if (info.kind === 'sticky') {
      const sx = hx + d[0], sy = hy + d[1], sz = hz + d[2];
      const sid = this.world.getBlock(sx, sy, sz);
      if (sid && this._pushable(sid) && !isSmall(sid)) {
        const seen = new Set([key(sx, sy, sz), key(hx, hy, hz), key(x, y, z)]);
        cells = [{ x: sx, y: sy, z: sz, id: sid }];
        const queue = [{ x: sx, y: sy, z: sz, id: sid }];
        let ok = true;
        while (queue.length && ok) {
          const c = queue.shift();
          if (c.id !== BLOCK.SLIME_BLOCK) continue;
          for (const nd of ORTHO) {
            if (nd[0] === d[0] && nd[1] === d[1] && nd[2] === d[2]) continue;
            if (nd[0] === -d[0] && nd[1] === -d[1] && nd[2] === -d[2]) continue;
            if (d[1] === 0 && nd[1] === -1) continue;
            const nx = c.x + nd[0], ny = c.y + nd[1], nz = c.z + nd[2];
            const nk = key(nx, ny, nz);
            if (seen.has(nk)) continue;
            const nid = this.world.getBlock(nx, ny, nz);
            if (!nid || nid === BLOCK.WATER || isSmall(nid)) continue;
            if (!this._pushable(nid)) { ok = false; break; }
            seen.add(nk);
            const nc = { x: nx, y: ny, z: nz, id: nid };
            cells.push(nc);
            if (nid === BLOCK.SLIME_BLOCK) queue.push(nc);
            if (cells.length > 12) { ok = false; break; }
          }
        }
        if (!ok) cells = [];
        if (cells.length) {
          const inGroup = new Set(cells.map((c) => key(c.x, c.y, c.z)));
          cells = cells.filter((c) => {
            const dx = c.x - d[0], dy = c.y - d[1], dz = c.z - d[2];
            if (dx === hx && dy === hy && dz === hz) return true;
            if (inGroup.has(key(dx, dy, dz))) return true;
            const did = this.world.getBlock(dx, dy, dz);
            return did === BLOCK.AIR || did === BLOCK.WATER || isSmall(did);
          });
          if (!cells.some((c) => c.x === sx && c.y === sy && c.z === sz)) cells = [];
        }
      }
    }
    const saved = this._captureStates(cells.map((c) => ({ ...c, dx: -d[0], dy: -d[1], dz: -d[2] })));
    this.setBlock(hx, hy, hz, BLOCK.AIR);
    const sorted = [...cells].sort((a, b) =>
      (a.x * d[0] + a.y * d[1] + a.z * d[2]) - (b.x * d[0] + b.y * d[1] + b.z * d[2]));
    for (const c of sorted) {
      this.setBlock(c.x - d[0], c.y - d[1], c.z - d[2], c.id);
      this.setBlock(c.x, c.y, c.z, BLOCK.AIR);
    }
    this._restoreStates(saved);
  }

  _explode(cx, cy, cz) {
    const R = 3.2;
    for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) for (let dz = -3; dz <= 3; dz++) {
      if (dx * dx + dy * dy + dz * dz > R * R) continue;
      const x = cx + dx, y = cy + dy, z = cz + dz;
      const id = this.world.getBlock(x, y, z);
      if (!id || id === BLOCK.BEDROCK) continue;
      if (id === BLOCK.TNT) {
        this.setBlock(x, y, z, BLOCK.TNT_PRIMED);
        this.tntTimers.set(key(x, y, z), 5 + Math.floor(Math.random() * 15));
      } else if (id !== BLOCK.TNT_PRIMED || (x === cx && y === cy && z === cz)) {
        this.setBlock(x, y, z, BLOCK.AIR);
      }
      // Other primed TNT keeps its own fuse.
    }
  }
}
