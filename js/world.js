// Voxel world: dense Uint8Array block storage, procedural terrain
// generation, and meshing into a single indexed BufferGeometry whose faces
// are textured from the atlas in textures.js (see getTileUV there for the
// UV convention this file relies on: u0/v0 = tile's bottom-left in texture
// space, u1/v1 = top-right, v increasing upward).

import * as THREE from 'three';
import { BLOCK, BLOCK_DEFS, DIRS } from './blocks.js';
import { getTileUV, createAtlasTexture } from './textures.js';

export const WORLD_X = 96;
export const WORLD_Y = 48;
export const WORLD_Z = 96;
export const WATER_LEVEL = 17;

// ---------------------------------------------------------------------------
// Small deterministic helpers (noise / rng), module-private.
// ---------------------------------------------------------------------------

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

// mulberry32, same construction as in textures.js.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Integer lattice hash -> [0, 1). Deterministic in (seed, x, z).
function hashLattice(seed, ix, iz) {
  let h =
    Math.imul(seed | 0, 974711) +
    Math.imul(ix | 0, 374761393) +
    Math.imul(iz | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// Value noise: bilinear interpolation of lattice hashes with smoothstep
// easing. `scale` is the lattice cell size in blocks. Returns [0, 1).
function valueNoise(seed, x, z, scale) {
  const gx = x / scale;
  const gz = z / scale;
  const x0 = Math.floor(gx);
  const z0 = Math.floor(gz);
  let fx = gx - x0;
  let fz = gz - z0;
  fx = fx * fx * (3 - 2 * fx); // smoothstep
  fz = fz * fz * (3 - 2 * fz);
  const a = hashLattice(seed, x0, z0);
  const b = hashLattice(seed, x0 + 1, z0);
  const c = hashLattice(seed, x0, z0 + 1);
  const d = hashLattice(seed, x0 + 1, z0 + 1);
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}

// Fractal Brownian motion: 4 octaves of value noise, weighted and
// normalised to [0, 1).
//
// Plain normalised fBm concentrates tightly around 0.5, which would put
// every column near height 27 and never reach the water table. So values
// below the midpoint are stretched x2 (and clamped to [0, 1]); the upper
// half is left unchanged. Heights still come from the contract formula
// clamp(16 + fbm * 22, 4, 36), but low areas can now actually dip below
// WATER_LEVEL and form shallow lakes.
function fbm(seed, x, z) {
  const scales = [16, 8, 4, 2];
  const amps = [1, 0.5, 0.25, 0.125];
  let sum = 0;
  let ampSum = 0;
  for (let o = 0; o < 4; o++) {
    sum += amps[o] * valueNoise(seed + o * 101, x, z, scales[o]);
    ampSum += amps[o];
  }
  const raw = sum / ampSum;
  const shaped = raw < 0.5 ? 0.5 + (raw - 0.5) * 2 : raw;
  return clamp(shaped, 0, 1);
}

// ---------------------------------------------------------------------------
// Face table for meshing.
//
// Each face lists its four corners (offsets within the unit cube the block
// occupies, [x, x+1] x [y, y+1] x [z, z+1]) in sequential order around the
// perimeter, wound counter-clockwise when viewed from outside the block.
// That makes triangles (0, 1, 2) and (0, 2, 3) have outward-facing normals
// by the right-hand rule, matching `dir`.
//
// UV axes per face (see buildMesh): top/bottom faces map x -> u, z -> v;
// +/-x faces map z -> u, y -> v; +/-z faces map x -> u, y -> v. In every
// case the corner at local coordinate 0 gets u0/v0 and at 1 gets u1/v1, so
// e.g. the top edge of a side face (y offset 1) samples v1 (top of tile).
const FACES = [
  {
    dir: [1, 0, 0],
    tile: 'side',
    shade: 0.8,
    corners: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]],
  },
  {
    dir: [-1, 0, 0],
    tile: 'side',
    shade: 0.8,
    corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]],
  },
  {
    dir: [0, 1, 0],
    tile: 'top',
    shade: 1.0,
    corners: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]],
  },
  {
    dir: [0, -1, 0],
    tile: 'bottom',
    shade: 0.5,
    corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]],
  },
  {
    dir: [0, 0, 1],
    tile: 'side',
    shade: 0.65,
    corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
  },
  {
    dir: [0, 0, -1],
    tile: 'side',
    shade: 0.65,
    corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]],
  },
];

export class VoxelWorld {
  constructor() {
    this.data = new Uint8Array(WORLD_X * WORLD_Y * WORLD_Z);
    this.dirty = true;
    this.seed = 1337;
    this.WATER_LEVEL = WATER_LEVEL;
    this.spawn = null;
    this.material = null; // cached Lambert material, created lazily
  }

  // Flat index into `data`: x fastest, then z, then y.
  idx(x, y, z) {
    return x + WORLD_X * (z + WORLD_Z * y);
  }

  inBounds(x, y, z) {
    return (
      x >= 0 && x < WORLD_X &&
      y >= 0 && y < WORLD_Y &&
      z >= 0 && z < WORLD_Z
    );
  }

  getBlock(x, y, z) {
    // Horizontally outside the world, or above it: AIR.
    if (x < 0 || x >= WORLD_X || z < 0 || z >= WORLD_Z || y >= WORLD_Y) {
      return BLOCK.AIR;
    }
    // Below the world: BEDROCK (so bottom faces at y=0 are culled).
    if (y < 0) return BLOCK.BEDROCK;
    return this.data[this.idx(x, y, z)];
  }

  setBlock(x, y, z, id) {
    if (!this.inBounds(x, y, z)) return;
    const i = this.idx(x, y, z);
    if (this.data[i] === id) return; // no change -> leave dirty untouched
    this.data[i] = id;
    this.dirty = true;
  }

  // Solid test. Accepts either voxel coordinates isSolid(x, y, z) or a bare
  // block id isSolid(id).
  isSolid(x, y, z) {
    const id = arguments.length === 1 ? x : this.getBlock(x, y, z);
    return BLOCK_DEFS[id]?.solid ?? false;
  }

  // Y of the highest solid block in a column, or WATER_LEVEL if the column
  // has no solid block (e.g. all water/air, or outside the world).
  heightAt(x, z) {
    for (let y = WORLD_Y - 1; y >= 0; y--) {
      if (this.isSolid(x, y, z)) return y;
    }
    return WATER_LEVEL;
  }

  generate(seed = this.seed) {
    this.seed = seed;
    const rng = mulberry32(seed);
    this.data.fill(BLOCK.AIR);

    // Terrain heights (top solid block y per column), kept so spawn can be
    // taken from the terrain surface before trees are placed.
    const heights = new Int16Array(WORLD_X * WORLD_Z);

    for (let x = 0; x < WORLD_X; x++) {
      for (let z = 0; z < WORLD_Z; z++) {
        const h = clamp(Math.round(16 + fbm(seed, x, z) * 22), 4, 36);
        heights[x + z * WORLD_X] = h;

        const topBlock =
          h <= WATER_LEVEL + 1 ? BLOCK.SAND :
          h >= 30 ? BLOCK.SNOW :
          BLOCK.GRASS;
        const bedrockAtY1 = rng() < 0.5;

        for (let y = 0; y <= h; y++) {
          let id;
          if (y === 0 || (y === 1 && bedrockAtY1)) id = BLOCK.BEDROCK;
          else if (y === h) id = topBlock;
          else if (y >= h - 3) id = BLOCK.DIRT; // 3 dirt layers under the top
          else id = BLOCK.STONE;
          this.data[this.idx(x, y, z)] = id;
        }

        // Fill water from just above the terrain up to the water level.
        for (let y = h + 1; y <= WATER_LEVEL; y++) {
          this.data[this.idx(x, y, z)] = BLOCK.WATER;
        }
      }
    }

    // Occasional underground gravel pockets: in ~5% of columns, replace a
    // 2x2x2 cube of stone with gravel (only blocks that are currently
    // STONE, so pockets always stay underground, below the dirt layers).
    for (let x = 0; x < WORLD_X - 1; x++) {
      for (let z = 0; z < WORLD_Z - 1; z++) {
        if (rng() >= 0.05) continue;
        const maxY = Math.min(
          heights[x + z * WORLD_X],
          heights[x + 1 + z * WORLD_X],
          heights[x + (z + 1) * WORLD_X],
          heights[x + 1 + (z + 1) * WORLD_X],
        ) - 5;
        if (maxY < 2) continue;
        const py = 2 + Math.floor(rng() * (maxY - 2 + 1));
        for (let dx = 0; dx <= 1; dx++) {
          for (let dz = 0; dz <= 1; dz++) {
            for (let dy = 0; dy <= 1; dy++) {
              const bx = x + dx;
              const by = py + dy;
              const bz = z + dz;
              if (this.data[this.idx(bx, by, bz)] === BLOCK.STONE) {
                this.data[this.idx(bx, by, bz)] = BLOCK.GRAVEL;
              }
            }
          }
        }
      }
    }

    // Spawn from the terrain surface (stored heights), before trees — a
    // tree at the spawn column must not move the spawn point.
    this.spawn = { x: 48, z: 48, y: heights[48 + 48 * WORLD_X] };

    // Trees: ~1.2% of eligible grass columns, at least 3 blocks from any
    // edge (so the 5x5 canopy fits), and with spacing between trunks
    // (Chebyshev distance at least 2).
    const treePositions = [];
    const setLeaves = (x, y, z) => {
      if (this.inBounds(x, y, z) && this.getBlock(x, y, z) === BLOCK.AIR) {
        this.data[this.idx(x, y, z)] = BLOCK.LEAVES;
      }
    };
    const leafLayer = (cx, cy, cz, radius) => {
      for (let dx = -radius; dx <= radius; dx++) {
        for (let dz = -radius; dz <= radius; dz++) {
          // Corners of the 5x5 layers are cut randomly (~50% kept).
          if (
            radius === 2 &&
            Math.abs(dx) === 2 && Math.abs(dz) === 2 &&
            rng() < 0.5
          ) {
            continue;
          }
          setLeaves(cx + dx, cy, cz + dz);
        }
      }
    };

    for (let x = 0; x < WORLD_X; x++) {
      for (let z = 0; z < WORLD_Z; z++) {
        if (x < 3 || x >= WORLD_X - 3 || z < 3 || z >= WORLD_Z - 3) continue;
        const h = heights[x + z * WORLD_X];
        if (h <= WATER_LEVEL) continue;
        if (this.getBlock(x, h, z) !== BLOCK.GRASS) continue;
        if (rng() >= 0.012) continue;
        if (treePositions.some((p) => Math.abs(p.x - x) < 2 && Math.abs(p.z - z) < 2)) {
          continue;
        }
        treePositions.push({ x, z });

        const trunkHeight = 4 + Math.floor(rng() * 2); // 4 or 5
        const topY = h + trunkHeight; // topmost log block

        // Canopy first (leaves only replace AIR), centred on the trunk:
        // two 5x5 layers, a 3x3 layer at the top log, and a plus-cross
        // one block above it.
        leafLayer(x, topY - 2, z, 2);
        leafLayer(x, topY - 1, z, 2);
        leafLayer(x, topY, z, 1);
        setLeaves(x, topY + 1, z);
        setLeaves(x + 1, topY + 1, z);
        setLeaves(x - 1, topY + 1, z);
        setLeaves(x, topY + 1, z + 1);
        setLeaves(x, topY + 1, z - 1);

        // Trunk last, overwriting any leaves in the centre column.
        for (let y = h + 1; y <= topY; y++) {
          this.data[this.idx(x, y, z)] = BLOCK.LOG;
        }
      }
    }

    this.dirty = true;
  }

  buildMesh() {
    if (!this.material) {
      this.material = new THREE.MeshLambertMaterial({
        map: createAtlasTexture(),
        vertexColors: true,
        alphaTest: 0.5,
      });
    }

    const positions = [];
    const normals = [];
    const uvs = [];
    const colors = [];
    const indices = [];

    // Cache tile UVs for the duration of the build (getTileUV does a
    // TILE_NAMES lookup; there are only 17 tiles).
    const uvCache = new Map();
    const tileUV = (name) => {
      let uv = uvCache.get(name);
      if (!uv) {
        uv = getTileUV(name);
        uvCache.set(name, uv);
      }
      return uv;
    };

    // --- Mini 3D component models ---------------------------------------
    // Small redstone parts (lever, buttons, plates, wire, torches,
    // repeater/comparator slabs, daylight sensor) are built from sub-boxes
    // instead of a full cube, like Minecraft's block models.
    const emitQuad = (pts, normal, uvs4, shade) => {
      const base = positions.length / 3;
      for (let i = 0; i < 4; i++) {
        positions.push(pts[i][0], pts[i][1], pts[i][2]);
        normals.push(normal[0], normal[1], normal[2]);
        uvs.push(uvs4[i][0], uvs4[i][1]);
        colors.push(shade, shade, shade);
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };
    const emitBox = (x, y, z, min, max, tileFor, transform = null) => {
      for (const face of FACES) {
        const uv = tileUV(tileFor(face));
        const items = face.corners.map((c) => {
          let p = [
            x + min[0] + c[0] * (max[0] - min[0]),
            y + min[1] + c[1] * (max[1] - min[1]),
            z + min[2] + c[2] * (max[2] - min[2]),
          ];
          let n = face.dir;
          if (transform) { const r = transform(p, n); p = r[0]; n = r[1]; }
          let tu, tv;
          if (face.dir[1] !== 0) { tu = c[0]; tv = c[2]; }
          else if (face.dir[0] !== 0) { tu = c[2]; tv = c[1]; }
          else { tu = c[0]; tv = c[1]; }
          return { p, n, uv: [tu ? uv.u1 : uv.u0, tv ? uv.v1 : uv.v0] };
        });
        emitQuad(items.map((o) => o.p), items[0].n, items.map((o) => o.uv), face.shade);
      }
    };
    const rotXX = (px_, py_, pz_, ang) => (p, n) => {
      const cos = Math.cos(ang), sin = Math.sin(ang);
      const dy = p[1] - py_, dz = p[2] - pz_;
      return [
        [p[0], py_ + dy * cos - dz * sin, pz_ + dy * sin + dz * cos],
        [n[0], n[1] * cos - n[2] * sin, n[1] * sin + n[2] * cos],
      ];
    };
    const allTiles = (tile) => () => tile;
    const slabTiles = (top, side) => (face) => (face.tile === 'top' ? top : side);

    // Rotate points/normals around the block centre so a model authored
    // facing +Z (south) can be re-aimed along any facing index (0=N..5=D).
    const rotFacing = (fi, cx, cy, cz) => (p, n) => {
      const dx = p[0] - cx, dy = p[1] - cy, dz = p[2] - cz;
      const map = (a, b, c) => {
        switch (fi) {
          case 0: return [-a, b, -c];
          case 1: return [c, b, -a];
          case 3: return [-c, b, a];
          case 4: return [a, c, -b];
          case 5: return [a, -c, b];
          default: return [a, b, c];
        }
      };
      const o = map(dx, dy, dz);
      const nn = map(n[0], n[1], n[2]);
      return [[cx + o[0], cy + o[1], cz + o[2]], nn];
    };

    const leverModel = (on) => (x, y, z) => {
      // MC lever: cobble base [5,0,4]-[11,3,12], stick [7,1,7]-[9,11,9]
      // rotated -45° (off) / +45° (on) around origin [8,1,8].
      emitBox(x, y, z, [0.3125, 0, 0.25], [0.6875, 0.1875, 0.75], allTiles('cobblestone'));
      const tr = rotXX(x + 0.5, y + 0.0625, z + 0.5, on ? -0.785 : 0.785);
      emitBox(x, y, z, [0.4375, 0.0625, 0.4375], [0.5625, 0.6875, 0.5625], allTiles('log_side'), tr);
    };
    const torchModel = (off) => (x, y, z) => {
      // MC template_redstone_torch: stick [7,0,7]-[9,10,9], head cube
      // [6.5,7.5,6.5]-[9.5,10.5,9.5].
      emitBox(x, y, z, [0.4375, 0, 0.4375], [0.5625, 0.625, 0.5625], allTiles('log_side'));
      emitBox(x, y, z, [0.40625, 0.46875, 0.40625], [0.59375, 0.65625, 0.59375], allTiles(off ? 'torch_head_off' : 'torch_head'));
    };
    const COMPONENT_MODELS = {
      [BLOCK.LEVER_OFF]: leverModel(false),
      [BLOCK.LEVER_ON]: leverModel(true),
      [BLOCK.BUTTON_STONE]: (x, y, z) => emitBox(x, y, z, [0.3125, 0, 0.375], [0.6875, 0.125, 0.625], allTiles('stone')),
      [BLOCK.BUTTON_STONE_PRESSED]: (x, y, z) => emitBox(x, y, z, [0.3125, 0, 0.375], [0.6875, 0.0625, 0.625], allTiles('stone')),
      [BLOCK.BUTTON_WOOD]: (x, y, z) => emitBox(x, y, z, [0.3125, 0, 0.375], [0.6875, 0.125, 0.625], allTiles('planks')),
      [BLOCK.BUTTON_WOOD_PRESSED]: (x, y, z) => emitBox(x, y, z, [0.3125, 0, 0.375], [0.6875, 0.0625, 0.625], allTiles('planks')),
      [BLOCK.PRESSURE_PLATE_STONE]: (x, y, z) => emitBox(x, y, z, [0.0625, 0, 0.0625], [0.9375, 0.0625, 0.9375], allTiles('stone')),
      [BLOCK.PRESSURE_PLATE_STONE_PRESSED]: (x, y, z) => emitBox(x, y, z, [0.0625, 0, 0.0625], [0.9375, 0.03125, 0.9375], allTiles('stone')),
      [BLOCK.PRESSURE_PLATE_WOOD]: (x, y, z) => emitBox(x, y, z, [0.0625, 0, 0.0625], [0.9375, 0.0625, 0.9375], allTiles('planks')),
      [BLOCK.PRESSURE_PLATE_WOOD_PRESSED]: (x, y, z) => emitBox(x, y, z, [0.0625, 0, 0.0625], [0.9375, 0.03125, 0.9375], allTiles('planks')),
      [BLOCK.REDSTONE_WIRE]: (x, y, z) => emitBox(x, y, z, [0, 0, 0], [1, 0.03, 1], allTiles('redstone_wire')),
      [BLOCK.REDSTONE_TORCH]: torchModel(false),
      [BLOCK.REDSTONE_TORCH_OFF]: torchModel(true),
      [BLOCK.DAYLIGHT_SENSOR]: (x, y, z) => emitBox(x, y, z, [0, 0, 0], [1, 0.375, 1],
        (face) => (face.tile === 'top' ? 'daylight_top' : face.tile === 'bottom' ? 'planks' : 'daylight_side')),
    };
    // Repeater/comparator: 2px stone slab + 3D torch posts, authored facing
    // +Z (output at +Z) then rotated by facing index (MC model layout).
    const repeaterModel = (on, fi) => (x, y, z) => {
      const tr = rotFacing(fi, x + 0.5, y, z + 0.5);
      emitBox(x, y, z, [0, 0, 0], [1, 0.125, 1], slabTiles(on ? 'repeater_on' : 'repeater', 'stone'), tr);
      // back torch (input side, always unlit texture in MC models)
      emitBox(x, y, z, [0.4375, 0.125, 0.125], [0.5625, 0.4375, 0.25], allTiles('torch_head_off'), tr);
      // front torch (1-tick position; lights when outputting)
      emitBox(x, y, z, [0.4375, 0.125, 0.375], [0.5625, 0.4375, 0.5], allTiles(on ? 'torch_head' : 'torch_head_off'), tr);
    };
    const comparatorModel = (on, fi) => (x, y, z) => {
      const tr = rotFacing(fi, x + 0.5, y, z + 0.5);
      emitBox(x, y, z, [0, 0, 0], [1, 0.125, 1], slabTiles(on ? 'comparator_on' : 'comparator', 'stone'), tr);
      // back torch (shorter, always unlit) + two front torches
      emitBox(x, y, z, [0.4375, 0.125, 0.125], [0.5625, 0.3125, 0.25], allTiles('torch_head_off'), tr);
      emitBox(x, y, z, [0.25, 0.125, 0.6875], [0.375, 0.4375, 0.8125], allTiles(on ? 'torch_head' : 'torch_head_off'), tr);
      emitBox(x, y, z, [0.625, 0.125, 0.6875], [0.75, 0.4375, 0.8125], allTiles(on ? 'torch_head' : 'torch_head_off'), tr);
      // centre crystal exists only in the powered model
      if (on) emitBox(x, y, z, [0.40625, 0.28125, 0.46875], [0.59375, 0.46875, 0.65625], allTiles('redstone_block'), tr);
    };
    // Piston head: front plate (4px) + arm sticking back into the base cell.
    const pistonHeadModel = (fi) => (x, y, z) => {
      const tr = rotFacing(fi, x + 0.5, y + 0.5, z + 0.5);
      emitBox(x, y, z, [0, 0, 0.75], [1, 1, 1],
        (face) => (face.dir[2] === 1 ? 'piston_head' : 'piston_side'), tr);
      emitBox(x, y, z, [0.375, 0.375, -0.25], [0.625, 0.625, 0.75], allTiles('piston_side'), tr);
    };
    for (const [idStr, def] of Object.entries(BLOCK_DEFS)) {
      if (def.name === 'Redstone Repeater' || def.name === 'Redstone Repeater (on)') {
        COMPONENT_MODELS[idStr] = repeaterModel(def.name.includes('(on)'), def.facingIndex);
      } else if (def.name === 'Redstone Comparator' || def.name === 'Redstone Comparator (on)') {
        COMPONENT_MODELS[idStr] = comparatorModel(def.name.includes('(on)'), def.facingIndex);
      } else if (def.name === 'Piston Head') {
        COMPONENT_MODELS[idStr] = pistonHeadModel(def.facingIndex);
      }
    }

    for (let y = 0; y < WORLD_Y; y++) {
      for (let z = 0; z < WORLD_Z; z++) {
        for (let x = 0; x < WORLD_X; x++) {
          const id = this.data[this.idx(x, y, z)];
          if (id === BLOCK.AIR) continue;
          const def = BLOCK_DEFS[id];
          if (!def) continue;

          const component = COMPONENT_MODELS[id];
          if (component) { component(x, y, z); continue; }

          for (const face of FACES) {
            const nx = x + face.dir[0];
            const ny = y + face.dir[1];
            const nz = z + face.dir[2];
            const neighbor = this.getBlock(nx, ny, nz);
            // Emit the face unless the neighbour hides it: opaque
            // neighbours always hide it; transparent neighbours hide it
            // only when they are the same block (glass against glass,
            // water against water), so adjacent glass/water blocks merge
            // seamlessly while their faces against other blocks show.
            const neighborDef = BLOCK_DEFS[neighbor];
            const visible =
              neighbor === BLOCK.AIR ||
              (neighborDef?.transparent && neighbor !== id);
            if (!visible) continue;

            // Front tile (piston face, observer face) on the facing side.
            let tileName = def.tiles[face.tile];
            if (def.tiles.front && def.facingIndex != null) {
              const fd = DIRS[def.facingIndex];
              if (face.dir[0] === fd[0] && face.dir[1] === fd[1] && face.dir[2] === fd[2]) {
                tileName = def.tiles.front;
              }
            }
            if (def.tiles.back && def.facingIndex != null) {
              const bd = DIRS[def.facingIndex];
              if (face.dir[0] === -bd[0] && face.dir[1] === -bd[1] && face.dir[2] === -bd[2]) {
                tileName = def.tiles.back;
              }
            }
            const uv = tileUV(tileName);
            const base = positions.length / 3;

            for (const corner of face.corners) {
              positions.push(x + corner[0], y + corner[1], z + corner[2]);
              normals.push(face.dir[0], face.dir[1], face.dir[2]);

              // UV axes by face orientation (see FACES comment above).
              let tuckedU;
              let tuckedV;
              if (face.dir[1] !== 0) {
                tuckedU = corner[0]; // top/bottom: x -> u
                tuckedV = corner[2]; //        z -> v
              } else if (face.dir[0] !== 0) {
                tuckedU = corner[2]; // +/-x: z -> u
                tuckedV = corner[1]; //      y -> v
              } else {
                tuckedU = corner[0]; // +/-z: x -> u
                tuckedV = corner[1]; //      y -> v
              }
              // Rotate top/bottom UVs for directional blocks (repeater and
              // comparator arrows, observer top) so they point along facing.
              if (def.facingIndex != null && def.facingIndex < 4 && face.dir[1] !== 0) {
                const fi = def.facingIndex & 3;
                let ru = tuckedU, rv = tuckedV;
                if (fi === 1) { ru = 1 - tuckedV; rv = tuckedU; }
                else if (fi === 2) { ru = 1 - tuckedU; rv = 1 - tuckedV; }
                else if (fi === 3) { ru = tuckedV; rv = 1 - tuckedU; }
                tuckedU = ru; tuckedV = rv;
              }
              uvs.push(
                tuckedU ? uv.u1 : uv.u0,
                tuckedV ? uv.v1 : uv.v0,
              );

              colors.push(face.shade, face.shade, face.shade);
            }

            indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
          }
        }
      }
    }

    this.dirty = false;
    if (indices.length === 0) return null;

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(normals), 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 3));
    geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(indices), 1));

    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    return mesh;
  }
}
