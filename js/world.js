// Voxel world: dense Uint8Array block storage, procedural terrain
// generation, and meshing into a single indexed BufferGeometry whose faces
// are textured from the atlas in textures.js (see getTileUV there for the
// UV convention this file relies on: u0/v0 = tile's bottom-left in texture
// space, u1/v1 = top-right, v increasing upward).

import * as THREE from 'three';
import { BLOCK, BLOCK_DEFS, DIRS } from './blocks.js';
import { getTileUV, createAtlasTexture } from './textures.js';

export const WORLD_X = 160;
export const WORLD_Y = 80;
export const WORLD_Z = 160;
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
    this._dirtyChunks = new Set(); // "cx,cz" columns needing a mesh rebuild
    this._chunkMeshes = new Map();
    this._worldGroup = null;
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
    this._markDirtyAt(x, z);
  }

  // Chunked meshing (16x16 columns): an edit only marks its column (plus
  // neighbours across a border, whose faces may appear/disappear).
  _markDirtyAt(x, z) {
    const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
    const maxCx = Math.floor((WORLD_X - 1) / 16), maxCz = Math.floor((WORLD_Z - 1) / 16);
    const put = (a, b) => { if (a >= 0 && a <= maxCx && b >= 0 && b <= maxCz) this._dirtyChunks.add(a + ',' + b); };
    put(cx, cz);
    if (x % 16 === 0) put(cx - 1, cz);
    if (x % 16 === 15) put(cx + 1, cz);
    if (z % 16 === 0) put(cx, cz - 1);
    if (z % 16 === 15) put(cx, cz + 1);
  }

  markAllChunksDirty() {
    const maxCx = Math.floor((WORLD_X - 1) / 16), maxCz = Math.floor((WORLD_Z - 1) / 16);
    for (let cx = 0; cx <= maxCx; cx++) for (let cz = 0; cz <= maxCz; cz++) this._dirtyChunks.add(cx + ',' + cz);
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
    const spawnX = Math.floor(WORLD_X / 2);
    const spawnZ = Math.floor(WORLD_Z / 2);
    this.spawn = {
      x: spawnX,
      z: spawnZ,
      y: heights[spawnX + spawnZ * WORLD_X],
    };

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

    // --- Seeded structures (after trees) ---------------------------------
    // Placed deterministically from `rng`: on land (surface GRASS/SAND and
    // h > WATER_LEVEL), with their whole flattened footprint more than 10
    // blocks (Chebyshev) from the centre spawn and at least 18 blocks
    // (Chebyshev) between structure centres. Each footprint is flattened
    // to a floor at its median terrain height, so structure floors are
    // solid and walkable; doors/openings are 2 blocks high.
    // SANDSTONE (74) / GEN_GOLD (87) come from the block registry when
    // present; fall back to SAND / REDSTONE_BLOCK so the pyramid still
    // renders and collides if those ids have no definition yet.
    const SANDSTONE =
      BLOCK.SANDSTONE != null && BLOCK_DEFS[BLOCK.SANDSTONE]
        ? BLOCK.SANDSTONE
        : BLOCK.SAND;
    const GEN_GOLD =
      BLOCK.GEN_GOLD != null && BLOCK_DEFS[BLOCK.GEN_GOLD]
        ? BLOCK.GEN_GOLD
        : BLOCK.REDSTONE_BLOCK;

    const setB = (x, y, z, id) => {
      if (this.inBounds(x, y, z)) this.data[this.idx(x, y, z)] = id;
    };
    const fillSq = (cx, cz, y, half, id) => {
      for (let dx = -half; dx <= half; dx++) {
        for (let dz = -half; dz <= half; dz++) {
          setB(cx + dx, y, cz + dz, id);
        }
      }
    };

    const placedStructures = [];

    const medianHeight = (cx, cz, half) => {
      const vals = [];
      for (let dx = -half; dx <= half; dx++) {
        for (let dz = -half; dz <= half; dz++) {
          vals.push(heights[cx + dx + (cz + dz) * WORLD_X]);
        }
      }
      vals.sort((a, b) => a - b);
      const med = vals[Math.floor(vals.length / 2)] ?? WATER_LEVEL + 2;
      return clamp(med, WATER_LEVEL + 1, WORLD_Y - 20);
    };

    const footprintStats = (cx, cz, half) => {
      let min = Infinity;
      let max = -Infinity;
      let allLand = true;
      for (let dx = -half; dx <= half; dx++) {
        for (let dz = -half; dz <= half; dz++) {
          const x = cx + dx;
          const z = cz + dz;
          const h = heights[x + z * WORLD_X];
          if (h < min) min = h;
          if (h > max) max = h;
          const surf = this.getBlock(x, h, z);
          if (h <= WATER_LEVEL || (surf !== BLOCK.GRASS && surf !== BLOCK.SAND)) {
            allLand = false;
          }
        }
      }
      return { min, max, allLand, range: max - min };
    };

    const centreIsLand = (cx, cz) => {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const x = cx + dx;
          const z = cz + dz;
          const h = heights[x + z * WORLD_X];
          const surf = this.getBlock(x, h, z);
          if (h <= WATER_LEVEL || (surf !== BLOCK.GRASS && surf !== BLOCK.SAND)) {
            return false;
          }
        }
      }
      return true;
    };

    const findSpot = (flattenHalf) => {
      const margin = flattenHalf + 2;
      const awayFromSpawnAndOthers = (x, z) => {
        // Whole footprint stays >10 (Chebyshev) from the spawn column.
        if (Math.max(Math.abs(x - spawnX), Math.abs(z - spawnZ)) <= 10 + flattenHalf + 1) {
          return false;
        }
        return placedStructures.every(
          (p) => Math.max(Math.abs(x - p.x), Math.abs(z - p.z)) >= 18,
        );
      };
      // Passes relax land strictness only if the stricter ones find nothing.
      const passes = [
        (x, z) => {
          const s = footprintStats(x, z, flattenHalf);
          return s.allLand && s.range <= 8;
        },
        (x, z) => {
          const s = footprintStats(x, z, flattenHalf);
          return s.allLand && s.range <= 14;
        },
        (x, z) => centreIsLand(x, z),
      ];
      for (let pass = 0; pass < passes.length; pass++) {
        for (let attempt = 0; attempt < 900; attempt++) {
          const x = margin + Math.floor(rng() * (WORLD_X - 2 * margin));
          const z = margin + Math.floor(rng() * (WORLD_Z - 2 * margin));
          if (!awayFromSpawnAndOthers(x, z)) continue;
          if (!passes[pass](x, z)) continue;
          return { x, z, baseY: medianHeight(x, z, flattenHalf) };
        }
      }
      // Deterministic grid fallback (spacing/spawn still honoured; the
      // flatten step below raises/fills the footprint to a solid floor).
      for (let x = margin; x < WORLD_X - margin; x += 5) {
        for (let z = margin; z < WORLD_Z - margin; z += 5) {
          if (!awayFromSpawnAndOthers(x, z)) continue;
          return { x, z, baseY: medianHeight(x, z, flattenHalf) };
        }
      }
      return null;
    };

    // Flatten a square footprint to `baseY`: fill below with dirt, clear
    // everything above (trees/canopies included), lay the floor block at
    // `baseY`, and record the new height so later checks stay truthful.
    const flattenTo = (cx, cz, half, baseY, floor) => {
      for (let dx = -half; dx <= half; dx++) {
        for (let dz = -half; dz <= half; dz++) {
          const x = cx + dx;
          const z = cz + dz;
          if (!this.inBounds(x, baseY, z)) continue;
          const hi = x + z * WORLD_X;
          const h = heights[hi];
          for (let y = h + 1; y < baseY; y++) setB(x, y, z, BLOCK.DIRT);
          for (let y = baseY + 1; y < WORLD_Y; y++) setB(x, y, z, BLOCK.AIR);
          setB(x, baseY, z, typeof floor === 'function' ? floor(x, z) : floor);
          heights[hi] = baseY;
        }
      }
    };

    const buildHouse = (cx, cz, baseY, variant) => {
      const wallMat = variant === 1 ? BLOCK.STONE_BRICK : BLOCK.PLANKS;
      for (let dx = -3; dx <= 3; dx++) {
        for (let dz = -3; dz <= 3; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== 3) continue;
          const isCorner = Math.abs(dx) === 3 && Math.abs(dz) === 3;
          const mat = isCorner ? BLOCK.LOG : wallMat;
          for (let dy = 1; dy <= 3; dy++) setB(cx + dx, baseY + dy, cz + dz, mat);
        }
      }
      // Glass windows (y+2) on every side; south windows flank the door.
      const windows = [[0, -3], [3, 0], [-3, 0], [-2, 3], [2, 3]];
      for (const [dx, dz] of windows) setB(cx + dx, baseY + 2, cz + dz, BLOCK.GLASS);
      if (variant === 1) setB(cx, baseY + 2, cz - 3, BLOCK.GLASS);
      // Door: 2-high opening in the south wall (lintel block above stays).
      setB(cx, baseY + 1, cz + 3, BLOCK.AIR);
      setB(cx, baseY + 2, cz + 3, BLOCK.AIR);
      // Sparse corner furniture, clear of the door path.
      setB(cx - 2, baseY + 1, cz - 2, BLOCK.COBBLESTONE);
      setB(cx + 2, baseY + 1, cz - 2, BLOCK.LOG);
      // Stepped plank roof with log trim/cap.
      fillSq(cx, cz, baseY + 4, 4, BLOCK.PLANKS);
      fillSq(cx, cz, baseY + 5, 3, BLOCK.PLANKS);
      fillSq(cx, cz, baseY + 6, 2, BLOCK.PLANKS);
      fillSq(cx, cz, baseY + 7, 1, BLOCK.LOG);
      setB(cx, baseY + 8, cz, BLOCK.LOG);
    };

    const buildTower = (cx, cz, baseY) => {
      // Hollow 7x7 stone-brick tower, walls baseY+1 .. baseY+11.
      for (let dx = -3; dx <= 3; dx++) {
        for (let dz = -3; dz <= 3; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== 3) continue;
          for (let dy = 1; dy <= 11; dy++) {
            setB(cx + dx, baseY + dy, cz + dz, BLOCK.STONE_BRICK);
          }
        }
      }
      const windows = [
        [0, -3, 6], [0, -3, 9], [3, 0, 6], [3, 0, 9],
        [-3, 0, 6], [-3, 0, 9], [-2, 3, 6], [2, 3, 6],
      ];
      for (const [dx, dz, dy] of windows) {
        setB(cx + dx, baseY + dy, cz + dz, BLOCK.GLASS);
      }
      // Door: 2-high opening in the south wall.
      setB(cx, baseY + 1, cz + 3, BLOCK.AIR);
      setB(cx, baseY + 2, cz + 3, BLOCK.AIR);
      // Interior staircase spiralling up the walls to the top platform.
      const stairs = [
        [2, 2, 1], [2, 1, 2], [2, 0, 3], [2, -1, 4], [2, -2, 5],
        [1, -2, 6], [0, -2, 7], [-1, -2, 8], [-2, -2, 9],
        [-2, -1, 10], [-2, 0, 11],
      ];
      for (const [dx, dz, dy] of stairs) {
        setB(cx + dx, baseY + dy, cz + dz, BLOCK.STONE_BRICK);
      }
      // Top platform at baseY+12, with an exit hole over the last steps
      // (jump south onto the platform block at (-2,+1)).
      for (let dx = -3; dx <= 3; dx++) {
        for (let dz = -3; dz <= 3; dz++) {
          if (dx === -2 && (dz === -1 || dz === 0)) continue;
          setB(cx + dx, baseY + 12, cz + dz, BLOCK.STONE_BRICK);
        }
      }
      // Crenellations around the platform edge, caps on the corners.
      for (let dx = -3; dx <= 3; dx++) {
        for (let dz = -3; dz <= 3; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== 3) continue;
          if (((dx + dz) & 1) === 0) setB(cx + dx, baseY + 13, cz + dz, BLOCK.STONE_BRICK);
        }
      }
      for (const sx of [-3, 3]) {
        for (const sz of [-3, 3]) setB(cx + sx, baseY + 14, cz + sz, BLOCK.STONE_BRICK);
      }
    };

    const buildPyramid = (cx, cz, baseY) => {
      // Solid stepped pyramid: 11x11 base shrinking by 1 every layer.
      for (let i = 0; i < 5; i++) {
        fillSq(cx, cz, baseY + 1 + i, 5 - i, SANDSTONE);
      }
      setB(cx, baseY + 6, cz, SANDSTONE);
      // Entrance tunnel (1 wide, 2 high) from the south face to the chamber.
      for (let dz = 1; dz <= 5; dz++) {
        setB(cx, baseY + 1, cz + dz, BLOCK.AIR);
        setB(cx, baseY + 2, cz + dz, BLOCK.AIR);
      }
      // Interior chamber (3x3, 2 high) at the centre.
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          setB(cx + dx, baseY + 1, cz + dz, BLOCK.AIR);
          setB(cx + dx, baseY + 2, cz + dz, BLOCK.AIR);
        }
      }
      // Treasure along the chamber's back wall + one pedestal block.
      setB(cx - 1, baseY + 1, cz - 1, GEN_GOLD);
      setB(cx, baseY + 1, cz - 1, GEN_GOLD);
      setB(cx + 1, baseY + 1, cz - 1, GEN_GOLD);
      setB(cx, baseY + 1, cz, GEN_GOLD);
      // Gateway pillars + lintel framing the tunnel entrance (on the
      // flattened apron just south of the pyramid base).
      for (const sx of [-1, 1]) {
        setB(cx + sx, baseY + 1, cz + 6, SANDSTONE);
        setB(cx + sx, baseY + 2, cz + 6, SANDSTONE);
      }
      for (let dx = -1; dx <= 1; dx++) setB(cx + dx, baseY + 3, cz + 6, SANDSTONE);
    };

    const buildRuin = (cx, cz, baseY) => {
      // Scattered rubble first; pillars/walls below overwrite it.
      const rubble = [BLOCK.COBBLESTONE, BLOCK.STONE_BRICK, BLOCK.GRAVEL];
      for (let i = 0; i < 16; i++) {
        const rx = cx - 3 + Math.floor(rng() * 7);
        const rz = cz - 3 + Math.floor(rng() * 7);
        setB(rx, baseY + 1, rz, rubble[Math.floor(rng() * rubble.length)]);
      }
      const pillar = (dx, dz, h, topId) => {
        for (let dy = 1; dy <= h; dy++) {
          setB(cx + dx, baseY + dy, cz + dz, dy === h && topId ? topId : BLOCK.STONE_BRICK);
        }
      };
      // Broken corner/side pillars of varying height.
      const pillarSpots = [
        [-4, -4], [4, -4], [-4, 4], [4, 4], [0, -4], [-4, 0], [4, 0],
      ];
      for (const [dx, dz] of pillarSpots) {
        pillar(dx, dz, 2 + Math.floor(rng() * 4), BLOCK.COBBLESTONE);
      }
      // Stubby broken central pillar cluster.
      pillar(0, -1, 3, BLOCK.COBBLESTONE);
      pillar(1, -1, 2, BLOCK.COBBLESTONE);
      // Broken perimeter wall runs (west + north) and a south stub.
      for (let dz = -4; dz <= -1; dz++) {
        if (dz === -2) continue; // breach in the west wall
        const h = rng() < 0.5 ? 2 : 1;
        for (let dy = 1; dy <= h; dy++) setB(cx - 4, baseY + dy, cz + dz, BLOCK.STONE_BRICK);
      }
      for (let dx = -3; dx <= 0; dx++) {
        const h = rng() < 0.5 ? 2 : 1;
        for (let dy = 1; dy <= h; dy++) setB(cx + dx, baseY + dy, cz - 4, BLOCK.STONE_BRICK);
      }
      for (let dx = 2; dx <= 4; dx++) setB(cx + dx, baseY + 1, cz + 4, BLOCK.STONE_BRICK);
      // Fallen column lying on the floor.
      for (let dx = -1; dx <= 1; dx++) setB(cx + dx, baseY + 1, cz + 2, BLOCK.STONE_BRICK);
    };

    const buildWell = (cx, cz, baseY) => {
      // Cobble ring (3x3 perimeter) with a south entrance gap at ground
      // level, log corner posts, and a stepped plank roof. The centre
      // cell holds water over the solid cobble floor.
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== 1) continue;
          if (dx === 0 && dz === 1) continue; // entrance gap
          setB(cx + dx, baseY + 1, cz + dz, BLOCK.COBBLESTONE);
        }
      }
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          for (let dy = 1; dy <= 3; dy++) setB(cx + sx, baseY + dy, cz + sz, BLOCK.LOG);
        }
      }
      setB(cx, baseY + 1, cz, BLOCK.WATER);
      fillSq(cx, cz, baseY + 4, 2, BLOCK.PLANKS);
      fillSq(cx, cz, baseY + 5, 1, BLOCK.PLANKS);
      setB(cx, baseY + 6, cz, BLOCK.LOG);
    };

    // Largest footprints first so they get first pick of flat land.
    const structureDefs = [
      { kind: 'pyramid', flattenHalf: 6, floor: SANDSTONE },
      { kind: 'tower', flattenHalf: 4, floor: BLOCK.STONE_BRICK },
      { kind: 'house', flattenHalf: 4, floor: BLOCK.PLANKS, variant: 0 },
      { kind: 'house', flattenHalf: 4, floor: BLOCK.STONE_BRICK, variant: 1 },
      { kind: 'house', flattenHalf: 4, floor: BLOCK.PLANKS, variant: 2 },
      {
        kind: 'ruin',
        flattenHalf: 4,
        floor: (x, z) => ((x * 31 + z * 17) % 5 === 0 ? BLOCK.GRAVEL : BLOCK.COBBLESTONE),
      },
      { kind: 'well', flattenHalf: 3, floor: BLOCK.COBBLESTONE },
    ];

    for (const def of structureDefs) {
      const spot = findSpot(def.flattenHalf);
      if (!spot) continue;
      placedStructures.push({ x: spot.x, z: spot.z, kind: def.kind });
      flattenTo(spot.x, spot.z, def.flattenHalf, spot.baseY, def.floor);
      if (def.kind === 'house') buildHouse(spot.x, spot.z, spot.baseY, def.variant ?? 0);
      else if (def.kind === 'tower') buildTower(spot.x, spot.z, spot.baseY);
      else if (def.kind === 'pyramid') buildPyramid(spot.x, spot.z, spot.baseY);
      else if (def.kind === 'ruin') buildRuin(spot.x, spot.z, spot.baseY);
      else if (def.kind === 'well') buildWell(spot.x, spot.z, spot.baseY);
    }

    this.dirty = true;
    this.markAllChunksDirty();
  }

  _buildChunkGeometry(cx, cz) {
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

    const x0 = cx * 16, z0 = cz * 16;
    for (let y = 0; y < WORLD_Y; y++) {
      for (let z = z0; z < z0 + 16; z++) {
        for (let x = x0; x < x0 + 16; x++) {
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

    if (indices.length === 0) return null;

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(normals), 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 3));
    geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(indices), 1));
    return geometry;
  }

  _chunkMesh(cx, cz) {
    const geo = this._buildChunkGeometry(cx, cz);
    if (!geo) return null;
    const mesh = new THREE.Mesh(geo, this.material);
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    return mesh;
  }

  // Build the whole world as a group of per-chunk meshes (16x16 columns).
  buildMesh() {
    const group = new THREE.Group();
    this._chunkMeshes = new Map();
    const maxCx = Math.floor((WORLD_X - 1) / 16), maxCz = Math.floor((WORLD_Z - 1) / 16);
    for (let cx = 0; cx <= maxCx; cx++) {
      for (let cz = 0; cz <= maxCz; cz++) {
        const mesh = this._chunkMesh(cx, cz);
        if (mesh) { group.add(mesh); this._chunkMeshes.set(cx + ',' + cz, mesh); }
      }
    }
    this._worldGroup = group;
    this._dirtyChunks.clear();
    this.dirty = false;
    return group;
  }

  // Rebuild ONLY the chunks changed since the last build (the lag fix:
  // placing/breaking a block no longer remeshes the entire 160x80x160 world).
  rebuildChunkMeshes() {
    if (!this._worldGroup) return this.buildMesh();
    for (const key of this._dirtyChunks) {
      const [cx, cz] = key.split(',').map(Number);
      const old = this._chunkMeshes.get(key);
      if (old) {
        this._worldGroup.remove(old);
        if (old.geometry) old.geometry.dispose();
        this._chunkMeshes.delete(key);
      }
      const mesh = this._chunkMesh(cx, cz);
      if (mesh) { this._worldGroup.add(mesh); this._chunkMeshes.set(key, mesh); }
    }
    this._dirtyChunks.clear();
    this.dirty = false;
    return this._worldGroup;
  }
}
