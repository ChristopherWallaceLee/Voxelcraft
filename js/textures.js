// Procedural texture atlas.
//
// Every tile is drawn as 16x16 pixel art with a seeded RNG (mulberry32, one
// seed per tile name) so the output is deterministic across runs, then scaled
// up to TILE_PX x TILE_PX with nearest-neighbour smoothing off, giving the
// crisp Minecraft look without shipping any image assets.

import * as THREE from 'three';

// Tile names in atlas order: tiles are laid out left-to-right,
// top-to-bottom in exactly this order.
export const TILE_NAMES = [
  'grass_top',
  'grass_side',
  'dirt',
  'stone',
  'cobblestone',
  'planks',
  'log_side',
  'log_top',
  'leaves',
  'sand',
  'glass',
  'brick',
  'water',
  'snow',
  'bedrock',
  'stone_brick',
  'gravel',
  // Redstone kit
  'redstone_wire',
  'redstone_torch',
  'redstone_torch_off',
  'repeater',
  'repeater_on',
  'comparator',
  'piston_side',
  'piston_front',
  'piston_head',
  'lever_off',
  'lever_on',
  'button_stone',
  'button_wood',
  'plate_stone',
  'plate_wood',
  'lamp_off',
  'lamp_on',
  'observer_front',
  'observer_side',
  'daylight_top',
  'daylight_side',
  'tnt_side',
  'tnt_top',
  'redstone_block',
  'slime',
  'torch_head',
  'torch_head_off',
  'piston_bottom',
  'comparator_on',
  'observer_back',
  // BedWars / The Bridge / larger structures
  'sandstone',
  'obsidian',
  'wool_red',
  'wool_blue',
  'wool_green',
  'wool_yellow',
  'wool_white',
  'bed_red',
  'bed_blue',
  'bed_green',
  'bed_yellow',
  'portal',
  'gen_iron',
  'gen_gold',
  'gen_diamond',
  'gen_emerald',
  'shop',
  'diamond_sword',
  'wool_purple',
  'bow',
  'golden_apple',
];

export const ATLAS_COLS = 8;
export const ATLAS_ROWS = 9;
export const TILE_PX = 64;

const SRC_PX = 16; // pixel-art resolution each tile is authored at

/**
 * UV rectangle for a tile, in TEXTURE SPACE for a THREE.CanvasTexture with
 * the default flipY = true.
 *
 * How the mapping works (world meshing code can rely on this):
 *   - Tiles are drawn onto the atlas canvas left-to-right,
 *     top-to-bottom in TILE_NAMES order. For tile index i:
 *       col = i % ATLAS_COLS,          row = floor(i / ATLAS_COLS)
 *     where row 0 is the TOP row of the canvas as drawn.
 *   - Horizontally there is no flip, so:
 *       u0 = col / ATLAS_COLS,
 *       u1 = (col + 1) / ATLAS_COLS
 *   - CanvasTexture's flipY flips the canvas image vertically on upload,
 *     so the top row of the canvas (row 0) ends up near v = 1 (v=1 is the
 *     top of the texture in three.js UV space), and the bottom canvas row
 *     ends up near v = 0. Hence for a tile in canvas row `row`:
 *       v1 = 1 - row / ATLAS_ROWS            (top edge of the tile)
 *       v0 = 1 - (row + 1) / ATLAS_ROWS      (bottom edge of the tile)
 *     i.e. v0 is the tile's bottom edge and v1 is its top edge, exactly as
 *     three.js UV conventions expect (v=0 bottom, v=1 top). For example
 *     'grass_top' (index 0, row 0) occupies roughly u:[0, 1/6], v:[2/3, 1].
 *   - A half-texel inset is applied on every side (0.5 canvas pixels' worth
 *     of UV) so neighbouring tiles never bleed into each other:
 *       epsU = 0.5 / (ATLAS_COLS * TILE_PX),
 *       epsV = 0.5 / (ATLAS_ROWS * TILE_PX)
 *     u0 += epsU, u1 -= epsU, v0 += epsV, v1 -= epsV.
 *
 * @param {string} name tile name from TILE_NAMES
 * @returns {{u0:number, v0:number, u1:number, v1:number}}
 */
export function getTileUV(name) {
  const index = TILE_NAMES.indexOf(name);
  if (index === -1) {
    throw new Error(`getTileUV: unknown tile "${name}"`);
  }
  const col = index % ATLAS_COLS;
  const row = Math.floor(index / ATLAS_COLS);
  const epsU = 0.5 / (ATLAS_COLS * TILE_PX);
  const epsV = 0.5 / (ATLAS_ROWS * TILE_PX);
  return {
    u0: col / ATLAS_COLS + epsU,
    v0: 1 - (row + 1) / ATLAS_ROWS + epsV,
    u1: (col + 1) / ATLAS_COLS - epsU,
    v1: 1 - row / ATLAS_ROWS - epsV,
  };
}

// ---------------------------------------------------------------------------
// Seeded RNG (mulberry32) + per-tile seeding
// ---------------------------------------------------------------------------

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

// Stable FNV-1a hash of the tile name, so each tile always gets the same
// seed regardless of draw order.
function seedForTile(name) {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

// ---------------------------------------------------------------------------
// Tile painters. Each receives `px(x, y, color)` for the 16x16 tile canvas
// and the tile's seeded rng. Tiles start fully transparent; painters only
// paint the pixels they want opaque (leaves/glass exploit this for holes).
// ---------------------------------------------------------------------------

function fillNoise(px, rng, palette) {
  for (let y = 0; y < SRC_PX; y++) {
    for (let x = 0; x < SRC_PX; x++) {
      px(x, y, pick(rng, palette));
    }
  }
}

const DIRT_PALETTE = ['#8a5f3c', '#795232', '#96683f', '#6e4a2f', '#825a38', '#a0714a'];
const GRASS_PALETTE = ['#67b34a', '#5da63f', '#71bd51', '#579c39', '#6cb847', '#7fc75e'];

function drawGrassTop(px, rng) {
  fillNoise(px, rng, GRASS_PALETTE);
  // Short blade speckles: darker roots + brighter tips, like MC grass.
  for (let i = 0; i < 42; i++) {
    const x = Math.floor(rng() * SRC_PX);
    const y = Math.floor(rng() * (SRC_PX - 1));
    px(x, y, pick(rng, ['#4d8f33', '#47852f']));
    px(x, y + 1, pick(rng, ['#8fd45e', '#7fc75e']));
  }
}

function drawGrassSide(px, rng) {
  fillNoise(px, rng, DIRT_PALETTE);
  // Green fringe hanging down from the top edge, 2-4px deep per column.
  for (let x = 0; x < SRC_PX; x++) {
    const depth = 2 + Math.floor(rng() * 3); // 2..4
    for (let y = 0; y < depth; y++) {
      if (y === depth - 1) {
        px(x, y, pick(rng, ['#4d8f33', '#579c39', '#47852f']));
      } else {
        px(x, y, pick(rng, GRASS_PALETTE));
      }
    }
  }
}

function drawDirt(px, rng) {
  fillNoise(px, rng, DIRT_PALETTE);
  // Pebbles: tiny dark/light 2px specks scattered through the dirt.
  for (let i = 0; i < 10; i++) {
    const x = Math.floor(rng() * (SRC_PX - 1));
    const y = Math.floor(rng() * (SRC_PX - 1));
    const dark = rng() < 0.5;
    const base = dark ? '#5d3f28' : '#a87e57';
    px(x, y, base);
    px(x + 1, y, base);
    px(x, y + 1, dark ? '#4e3421' : '#96683f');
  }
}

function drawStone(px, rng) {
  fillNoise(px, rng, ['#7d7d7d', '#868686', '#757575', '#7f7f7f', '#6f6f6f', '#8f8f8f']);
  // Soft cloudy patches (2-3px) so it stops looking like TV static.
  for (let i = 0; i < 7; i++) {
    const x = Math.floor(rng() * (SRC_PX - 2));
    const y = Math.floor(rng() * (SRC_PX - 2));
    const c = rng() < 0.5 ? '#888888' : '#747474';
    rect(px, x, y, x + rng() % 2 + 1, y + 1, c);
  }
  // A few short dark cracks: random walks a few pixels long.
  for (let c = 0; c < 4; c++) {
    let x = Math.floor(rng() * SRC_PX);
    let y = Math.floor(rng() * SRC_PX);
    const steps = 4 + Math.floor(rng() * 5);
    for (let s = 0; s < steps; s++) {
      px(x, y, pick(rng, ['#555555', '#5c5c5c', '#4d4d4d']));
      const d = Math.floor(rng() * 4);
      if (d === 0) x = Math.min(SRC_PX - 1, x + 1);
      else if (d === 1) x = Math.max(0, x - 1);
      else if (d === 2) y = Math.min(SRC_PX - 1, y + 1);
      else y = Math.max(0, y - 1);
    }
  }
}

function drawCobblestone(px, rng) {
  // Rounded cells: a 4x4 grid of 4px cells, dark mortar on each cell's
  // top/left edge, a highlight in the top-left interior and shade at the
  // bottom/right interior so each cell reads as a rounded stone.
  const shades = [
    { light: '#9a9a9a', mid: '#828282', dark: '#6d6d6d' },
    { light: '#8f8f8f', mid: '#787878', dark: '#636363' },
    { light: '#a3a3a3', mid: '#8a8a8a', dark: '#717171' },
    { light: '#949494', mid: '#7c7c7c', dark: '#666666' },
  ];
  const cells = [];
  for (let cy = 0; cy < 4; cy++) {
    cells[cy] = [];
    for (let cx = 0; cx < 4; cx++) cells[cy][cx] = pick(rng, shades);
  }
  for (let y = 0; y < SRC_PX; y++) {
    for (let x = 0; x < SRC_PX; x++) {
      const lx = x % 4;
      const ly = y % 4;
      const cell = cells[Math.floor(y / 4)][Math.floor(x / 4)];
      if (lx === 0 || ly === 0) {
        px(x, y, pick(rng, ['#4f4f4f', '#5a5a5a', '#484848']));
      } else if (lx === 1 && ly === 1) {
        px(x, y, cell.light);
      } else if (lx === 3 || ly === 3) {
        px(x, y, rng() < 0.3 ? cell.mid : cell.dark);
      } else {
        px(x, y, rng() < 0.75 ? cell.mid : cell.light);
      }
    }
  }
}

function drawPlanks(px, rng) {
  // Horizontal boards, 4px tall, with a dark seam, one offset vertical
  // joint per board, and nail heads near the joint and board ends.
  const boardPalettes = [
    ['#b08a4f', '#a87f47', '#bb9257'],
    ['#ac844b', '#a37b42', '#b78c52'],
    ['#b58f55', '#ab8349', '#c0955c'],
    ['#a9824a', '#9f7942', '#b0884e'],
  ];
  const joints = boardPalettes.map(() => 2 + Math.floor(rng() * 12));
  for (let y = 0; y < SRC_PX; y++) {
    const board = Math.floor(y / 4);
    const ly = y % 4;
    for (let x = 0; x < SRC_PX; x++) {
      if (ly === 3 || x === joints[board]) {
        px(x, y, pick(rng, ['#76572f', '#6e512b', '#7d5d35']));
      } else {
        px(x, y, pick(rng, boardPalettes[board]));
      }
    }
  }
  // Nails: dark dots flanking each joint and near both board ends.
  for (let board = 0; board < 4; board++) {
    const top = board * 4;
    const nailXs = [1, joints[board], 14];
    for (const nx of nailXs) {
      px(nx, top + 1, '#4c3a20');
    }
  }
}

function drawLogSide(px, rng) {
  // Vertical bark stripes: runs of 1-3 columns sharing a bark shade, with
  // occasional dark cracks and light flecks running down the column.
  const bark = ['#6b5334', '#5d472c', '#75603c', '#655033', '#59452c'];
  const colColor = [];
  let x = 0;
  while (x < SRC_PX) {
    const run = 1 + Math.floor(rng() * 3);
    const color = pick(rng, bark);
    for (let i = 0; i < run && x < SRC_PX; i++, x++) colColor[x] = color;
  }
  for (let yy = 0; yy < SRC_PX; yy++) {
    for (let xx = 0; xx < SRC_PX; xx++) {
      const r = rng();
      if (r < 0.08) px(xx, yy, '#42331f');
      else if (r < 0.14) px(xx, yy, '#857050');
      else px(xx, yy, colColor[xx]);
    }
  }
  // A knot: dark 2x2 ring with a lighter centre.
  const kx = 3 + Math.floor(rng() * 9);
  const ky = 3 + Math.floor(rng() * 10);
  rect(px, kx, ky, kx + 1, ky + 1, '#3a2a18');
  px(kx, ky, '#6b4a2a');
}

function drawLogTop(px, rng) {
  // Square growth rings around the centre, bark-dark outer border.
  for (let y = 0; y < SRC_PX; y++) {
    for (let x = 0; x < SRC_PX; x++) {
      if (x === 0 || y === 0 || x === SRC_PX - 1 || y === SRC_PX - 1) {
        px(x, y, pick(rng, ['#5d472c', '#655033', '#52402a']));
        continue;
      }
      const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
      const ring = Math.floor(d);
      if (ring % 2 === 0) {
        px(x, y, pick(rng, ['#b59a67', '#ac9260', '#bda26f']));
      } else {
        px(x, y, pick(rng, ['#8a7148', '#826b44', '#937a50']));
      }
    }
  }
}

function drawLeaves(px, rng) {
  // Dark greens with transparent holes (~14% of pixels left unpainted).
  for (let y = 0; y < SRC_PX; y++) {
    for (let x = 0; x < SRC_PX; x++) {
      const r = rng();
      if (r < 0.14) continue; // hole: leave transparent
      if (r < 0.24) px(x, y, pick(rng, ['#1e4d12', '#265c18', '#1a4410']));
      else if (r < 0.34) px(x, y, pick(rng, ['#57b04a', '#63bd52'])); // sunlit flecks
      else px(x, y, pick(rng, ['#2d6a1e', '#357a24', '#2f7020', '#3c852e', '#326f22']));
    }
  }
}

function drawSand(px, rng) {
  fillNoise(px, rng, ['#dcd29a', '#d8ce92', '#e3daab', '#d2c68a', '#ddd3a0']);
  for (let i = 0; i < 18; i++) {
    px(Math.floor(rng() * SRC_PX), Math.floor(rng() * SRC_PX), pick(rng, ['#c9bd85', '#e9e1b5']));
  }
}

function drawGlass(px, rng) {
  // Visible pale pane: faint blue-white tint fill (alpha above the 0.5
  // alphaTest cutoff so it still renders), pale frame, diagonal streaks.
  for (let y = 0; y < SRC_PX; y++) {
    for (let x = 0; x < SRC_PX; x++) {
      px(x, y, rng() < 0.5 ? 'rgba(195, 230, 244, 0.62)' : 'rgba(210, 240, 250, 0.58)');
    }
  }
  for (let y = 0; y < SRC_PX; y++) {
    for (let x = 0; x < SRC_PX; x++) {
      const onBorder = x === 0 || y === 0 || x === SRC_PX - 1 || y === SRC_PX - 1;
      if (!onBorder) continue;
      if (y === 0 || x === 0) {
        px(x, y, 'rgba(235, 248, 250, 0.95)');
      } else {
        px(x, y, rng() < 0.5 ? 'rgba(190, 220, 228, 0.9)' : 'rgba(205, 232, 238, 0.92)');
      }
    }
  }
  const streaks = [
    [[3, 11], [4, 10], [5, 9], [6, 8], [7, 7]],
    [[7, 13], [8, 12], [9, 11], [10, 10]],
  ];
  for (const line of streaks) {
    for (const [sx, sy] of line) {
      px(sx, sy, 'rgba(255, 255, 255, 0.85)');
    }
  }
}

function drawBrick(px, rng) {
  // Red bricks 8x4 with offset alternate rows, light mortar between.
  const mortar = ['#b8b0a4', '#bcb3a8', '#b0a697'];
  const reds = ['#9c4a38', '#8f4232', '#a55340', '#964636'];
  // Per-brick base colour (band, brick id) so bricks differ from each other.
  const brickBase = new Map();
  const baseFor = (band, id) => {
    const key = `${band}:${id}`;
    if (!brickBase.has(key)) brickBase.set(key, pick(rng, reds));
    return brickBase.get(key);
  };
  for (let y = 0; y < SRC_PX; y++) {
    const band = Math.floor(y / 4);
    const ly = y % 4;
    const offset = band % 2 === 1 ? 4 : 0;
    for (let x = 0; x < SRC_PX; x++) {
      const lx = (x + offset) % 8;
      if (ly === 3 || lx === 7) {
        px(x, y, pick(rng, mortar));
      } else {
        const base = baseFor(band, Math.floor((x + offset) / 8));
        px(x, y, rng() < 0.8 ? base : pick(rng, reds));
      }
    }
  }
}

function drawWater(px, rng) {
  fillNoise(px, rng, ['#2f5fd0', '#3568dd', '#2a55c0', '#3a72e8', '#315fbb']);
  // Lighter horizontal streaks.
  for (let i = 0; i < 7; i++) {
    const y = Math.floor(rng() * SRC_PX);
    const x0 = Math.floor(rng() * 12);
    const len = 2 + Math.floor(rng() * 4);
    for (let k = 0; k < len && x0 + k < SRC_PX; k++) {
      px(x0 + k, y, pick(rng, ['#6fa8ff', '#5f9bf5', '#7db4ff']));
    }
  }
}

function drawSnow(px, rng) {
  fillNoise(px, rng, ['#f2fbfb', '#eef5f5', '#f7fefe', '#e9f1f1', '#f4fafa']);
}

function drawBedrock(px, rng) {
  // High-contrast dark blotches: coarse 2x2 blocks pick a shade, pixels
  // mostly follow their blotch with occasional speckle on top.
  const blotches = [];
  for (let by = 0; by < 8; by++) {
    blotches[by] = [];
    for (let bx = 0; bx < 8; bx++) {
      blotches[by][bx] = pick(rng, [
        '#2e2e2e',
        '#3d3d3d',
        '#565656',
        '#6f6f6f',
        '#454545',
        '#5f5f5f',
        '#383838',
      ]);
    }
  }
  for (let y = 0; y < SRC_PX; y++) {
    for (let x = 0; x < SRC_PX; x++) {
      const r = rng();
      if (r < 0.06) px(x, y, '#242424');
      else if (r < 0.1) px(x, y, '#8a8a8a');
      else if (r < 0.2) px(x, y, pick(rng, ['#3d3d3d', '#565656', '#6f6f6f']));
      else px(x, y, blotches[Math.floor(y / 2)][Math.floor(x / 2)]);
    }
  }
}

function drawStoneBrick(px, rng) {
  // Large bricks: 2 rows of 8px, alternate row offset by 4px, dark mortar.
  const mortar = ['#55575a', '#5c5e61', '#4e5053'];
  const grays = ['#7a7d7f', '#82858a', '#73767a', '#7e8184'];
  const brickBase = new Map();
  const baseFor = (band, id) => {
    const key = `${band}:${id}`;
    if (!brickBase.has(key)) brickBase.set(key, pick(rng, grays));
    return brickBase.get(key);
  };
  for (let y = 0; y < SRC_PX; y++) {
    const band = Math.floor(y / 8);
    const ly = y % 8;
    const offset = band % 2 === 1 ? 4 : 0;
    for (let x = 0; x < SRC_PX; x++) {
      const lx = (x + offset) % 8;
      if (ly === 7 || lx === 7) {
        px(x, y, pick(rng, mortar));
      } else {
        const base = baseFor(band, Math.floor((x + offset) / 8));
        px(x, y, rng() < 0.82 ? base : pick(rng, grays));
      }
    }
  }
}

function drawGravel(px, rng) {
  // Mixed gray/tan noise, plus a few 2x2 pebble clusters on top.
  fillNoise(px, rng, ['#8a8078', '#7a726a', '#9a9288', '#6e6660', '#a89c8c', '#7d7468', '#93887a']);
  for (let i = 0; i < 9; i++) {
    const x = Math.floor(rng() * (SRC_PX - 1));
    const y = Math.floor(rng() * (SRC_PX - 1));
    const color = pick(rng, ['#5f5852', '#b0a494', '#776e64', '#a39884']);
    px(x, y, color);
    px(x + 1, y, color);
    px(x, y + 1, color);
    px(x + 1, y + 1, color);
  }
}

// --- Redstone kit painters -------------------------------------------------
function rect(px, x0, y0, x1, y1, color) {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) px(x, y, color);
}
const REDS = ['#ff2a1a', '#e5101d', '#ff5340', '#d90429'];
const REDS_DIM = ['#7a1f16', '#8f2418', '#6d1a12'];

function drawRedstoneWire(px, rng) {
  rect(px, 1, 7, 14, 8, pick(rng, REDS));
  rect(px, 7, 1, 8, 14, pick(rng, REDS));
  px(7, 7, '#ffb3a0'); px(8, 8, '#ffb3a0');
}
function torchPainter(on) {
  return (px, rng) => {
    rect(px, 7, 9, 8, 15, pick(rng, ['#6b4a2a', '#5d3f24']));
    for (let y = 3; y <= 8; y++) for (let x = 6; x <= 9; x++) {
      px(x, y, on ? pick(rng, REDS) : pick(rng, REDS_DIM));
    }
    if (on) { rect(px, 6, 2, 9, 3, pick(rng, ['#ffb347', '#ffe08a'])); }
  };
}
const drawRedstoneTorch = torchPainter(true);
const drawRedstoneTorchOff = torchPainter(false);

function repeaterPainter(on) {
  return (px, rng) => {
    // Smooth stone slab top (the torches themselves are 3D geometry).
    // Faint torch-base shadows at back/front post spots + front dust line.
    fillNoise(px, rng, ['#8f8f8f', '#868686', '#9a9a9a', '#7d7d7d']);
    rect(px, 0, 0, 15, 0, '#b5b5b5');
    rect(px, 0, 15, 15, 15, '#5f5f5f');
    rect(px, 7, 2, 8, 4, '#6a6a6a');                    // back torch base shadow
    rect(px, 7, 6, 8, 8, on ? '#7d3a2a' : '#6a6a6a');    // front torch base shadow
    rect(px, 3, 12, 12, 13, on ? pick(rng, REDS) : pick(rng, REDS_DIM));
    if (on) rect(px, 7, 12, 8, 13, '#ff5340');
  };
}
const drawRepeater = repeaterPainter(false);
const drawRepeaterOn = repeaterPainter(true);

function comparatorPainter(on) {
  return (px, rng) => {
    // Smooth stone slab top; torches/crystal are 3D geometry above it.
    fillNoise(px, rng, ['#8f8f8f', '#868686', '#9a9a9a', '#7d7d7d']);
    rect(px, 0, 0, 15, 0, '#b5b5b5');
    rect(px, 0, 15, 15, 15, '#5f5f5f');
    rect(px, 3, 10, 12, 10, on ? '#ff5340' : pick(rng, REDS_DIM)); // dust line
    rect(px, 7, 2, 8, 4, '#6a6a6a');   // back torch base shadow
    rect(px, 4, 11, 5, 13, '#6a6a6a'); // front torch base shadows
    rect(px, 7, 11, 8, 13, '#6a6a6a');
    rect(px, 12, 11, 13, 13, '#6a6a6a');
  };
}
const drawComparator = comparatorPainter(false);
const drawComparatorOn = comparatorPainter(true);

function drawPistonBottom(px, rng) {
  // Back of the piston: planks with a darker arrow pointing along +facing.
  fillNoise(px, rng, ['#b08a4f', '#a87f47', '#bb9257', '#a37b42']);
  for (const y of [3, 7, 11]) rect(px, 0, y, 15, y, '#76572f');
  rect(px, 7, 4, 8, 11, '#6e512b');            // arrow shaft
  rect(px, 5, 5, 10, 6, '#6e512b');            // arrow head bar
  rect(px, 0, 0, 15, 0, '#c49c63');
  rect(px, 0, 15, 15, 15, '#6e512b');
}
function drawObserverBack(px, rng) {
  // Observer output face: dark stone with a single red indicator centre.
  fillNoise(px, rng, ['#5a5a5a', '#4d4d4d', '#666666', '#555555']);
  rect(px, 7, 7, 8, 8, '#d90429');
  px(7, 7, '#ff5340');
}
function drawPistonSide(px, rng) {
  // Minecraft-style piston side: vertical wood boards framed by iron bands
  // top and bottom, darker side edges, corner rivets.
  const wood = ['#b08a4f', '#a87f47', '#bb9257', '#a37b42'];
  const colShade = [];
  for (let x = 0; x < SRC_PX; x++) colShade[x] = pick(rng, wood);
  for (let y = 2; y <= 13; y++) for (let x = 0; x < SRC_PX; x++) {
    let c = colShade[x];
    if (x === 3 || x === 7 || x === 11) c = '#76572f'; // board seams
    if (x === 0) c = '#8a6a3a';                        // left edge shade
    if (x === 15) c = '#6e512b';                       // right edge darker
    if (rng() < 0.06) c = '#8a6a3a';
    px(x, y, c);
  }
  // Iron bands (top lighter, bottom darker so the block reads as framed)
  rect(px, 0, 0, 15, 0, '#9a9a9a'); rect(px, 0, 1, 15, 1, '#6f6f6f');
  rect(px, 0, 14, 15, 14, '#5f5f5f'); rect(px, 0, 15, 15, 15, '#4d4d4d');
  for (const [rx, ry] of [[2, 1], [13, 1], [2, 14], [13, 14]]) px(rx, ry, '#2b2b2b');
}
function drawPistonFront(px, rng) {
  // Piston face: stone frame, inset wooden panel with a bevelled centre
  // square (light top-left, dark bottom-right) for a raised-face look.
  fillNoise(px, rng, ['#7d7d7d', '#6f6f6f', '#868686', '#767676']);
  rect(px, 2, 2, 13, 13, '#a9824a');
  for (let y = 2; y <= 13; y++) for (let x = 2; x <= 13; x++) {
    if (x >= 3 && x <= 12 && (y % 4 === 2)) px(x, y, '#8a6a3a'); // plank seams
  }
  rect(px, 4, 4, 11, 11, '#b08a4f');
  rect(px, 4, 4, 11, 4, '#c49c63');       // top bevel light
  rect(px, 4, 4, 4, 11, '#c49c63');       // left bevel light
  rect(px, 11, 4, 11, 11, '#76572f');     // right bevel shade
  rect(px, 4, 11, 11, 11, '#76572f');     // bottom bevel shade
  rect(px, 6, 6, 9, 9, '#8a6a3a');        // sunken centre
  rect(px, 6, 6, 9, 6, '#6e512b');
  for (const [rx, ry] of [[2, 2], [13, 2], [2, 13], [13, 13]]) px(rx, ry, '#3a3a3a');
}
function drawPistonHead(px, rng) {
  // Pushing face: horizontal wood boards with a bevelled outer edge.
  fillNoise(px, rng, ['#b08a4f', '#a87f47', '#bb9257', '#a37b42']);
  for (const y of [3, 7, 11]) rect(px, 0, y, 15, y, '#76572f');
  rect(px, 8, 0, 8, 15, '#8a6a3a');
  rect(px, 0, 0, 15, 0, '#c49c63');       // top light
  rect(px, 0, 15, 15, 15, '#6e512b');     // bottom shade
  rect(px, 0, 0, 0, 15, '#a87f47');       // left mid
  rect(px, 15, 0, 15, 15, '#76572f');     // right shade
}
function leverPainter(on) {
  return (px, rng) => {
    // Base plate (also the 3D model's footprint): light top, shaded front.
    rect(px, 5, 12, 10, 12, '#9a9a9a');
    rect(px, 4, 13, 11, 13, '#7d7d7d');
    rect(px, 4, 14, 11, 14, '#555555');
    rect(px, 7, 11, 8, 12, '#5d5d5d'); // pivot block
    // Stick: 2px-wide shaded rod leaning left (on) or right (off), red knob.
    const kx = on ? 3 : 12, ky = 5;
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const cx = Math.round(7.5 + (kx - 7.5) * t);
      const cy = Math.round(11 + (ky - 11) * t);
      px(cx, cy, '#a97e4f');       // lit edge
      px(cx + 1, cy, '#8a6a3f');   // body
      px(cx + 1, cy + 1, '#6b4a2a'); // shadow edge
    }
    if (on) { rect(px, 2, 3, 4, 5, '#d90429'); px(3, 3, '#ff7a66'); }
    else { rect(px, 11, 3, 13, 5, '#d90429'); px(12, 3, '#ff7a66'); }
  };
}
const drawLeverOff = leverPainter(false);
const drawLeverOn = leverPainter(true);

function buttonPainter(wood) {
  return (px, rng) => {
    const pal = wood ? ['#a9824a', '#b08a4f', '#9c7743'] : ['#8f8f8f', '#7d7d7d', '#9a9a9a'];
    for (let y = 6; y <= 10; y++) for (let x = 4; x <= 11; x++) px(x, y, pick(rng, pal));
    rect(px, 4, 6, 11, 6, wood ? '#c49c63' : '#b5b5b5');
    rect(px, 4, 10, 11, 10, wood ? '#6e512b' : '#555555');
  };
}
const drawButtonStone = buttonPainter(false);
const drawButtonWood = buttonPainter(true);

function platePainter(wood) {
  return (px, rng) => {
    const pal = wood ? ['#b08a4f', '#a87f47'] : ['#8f8f8f', '#7d7d7d'];
    for (let y = 9; y <= 12; y++) for (let x = 2; x <= 13; x++) px(x, y, pick(rng, pal));
    rect(px, 2, 9, 13, 9, wood ? '#c49c63' : '#b5b5b5');
    rect(px, 2, 12, 13, 12, wood ? '#6e512b' : '#555555');
  };
}
const drawPlateStone = platePainter(false);
const drawPlateWood = platePainter(true);

function lampPainter(on) {
  return (px, rng) => {
    fillNoise(px, rng, on ? ['#ffdf6b', '#ffcf4d', '#ffe58a', '#f7bd3a'] : ['#8a7a4a', '#77683e', '#97855a', '#6e6039']);
    const edge = on ? '#b57e1e' : '#54482a';
    rect(px, 0, 0, 15, 0, edge); rect(px, 0, 15, 15, 15, edge);
    rect(px, 0, 0, 0, 15, edge); rect(px, 15, 0, 15, 15, edge);
  };
}
const drawLampOff = lampPainter(false);
const drawLampOn = lampPainter(true);

function drawObserverFront(px, rng) {
  fillNoise(px, rng, ['#5a5a5a', '#4d4d4d', '#666666']);
  rect(px, 4, 4, 11, 11, '#9a9a9a');
  px(6, 7, '#2b2b2b'); px(9, 7, '#2b2b2b');
  rect(px, 6, 11, 9, 11, '#2b2b2b');
  px(8, 14, '#d90429'); px(7, 14, '#d90429');
}
function drawObserverSide(px, rng) {
  fillNoise(px, rng, ['#6f6f6f', '#7d7d7d', '#636363']);
  rect(px, 0, 7, 15, 8, '#4d4d4d');
  px(3, 7, '#d90429'); px(8, 7, '#d90429'); px(12, 7, '#d90429');
}
function drawDaylightTop(px, rng) {
  fillNoise(px, rng, ['#b9cdd6', '#a7bfc9', '#c7d8de', '#9fb8c4']);
  for (const i of [3, 7, 11]) { rect(px, i, 0, i, 15, '#7d9aa8'); rect(px, 0, i, 15, i, '#7d9aa8'); }
  rect(px, 6, 6, 9, 9, pick(rng, ['#ffe58a', '#fff3b0']));
}
function drawDaylightSide(px, rng) {
  fillNoise(px, rng, ['#a9824a', '#b08a4f', '#9c7743']);
  rect(px, 0, 5, 15, 8, pick(rng, ['#9fd8e8', '#7fc4d8']));
  for (const x of [3, 7, 11]) rect(px, x, 5, x, 8, '#4d8fa8');
}
function drawTntSide(px, rng) {
  fillNoise(px, rng, ['#d94f1e', '#c94515', '#e85d24', '#bf3d10']);
  rect(px, 0, 7, 15, 9, '#e8e0d0');
  // Crude "TNT" lettering in the white band.
  rect(px, 1, 7, 3, 7, '#26221e'); px(2, 8, '#26221e'); px(2, 9, '#26221e');
  px(6, 7, '#26221e'); px(6, 9, '#26221e'); px(8, 7, '#26221e'); px(8, 9, '#26221e'); px(7, 8, '#26221e'); px(9, 7, '#26221e'); px(9, 9, '#26221e');
  rect(px, 12, 7, 14, 7, '#26221e'); px(13, 8, '#26221e'); px(13, 9, '#26221e');
}
function drawTntTop(px, rng) {
  fillNoise(px, rng, ['#d94f1e', '#c94515', '#e85d24']);
  rect(px, 6, 6, 9, 9, '#3a2a20');
  rect(px, 7, 7, 8, 8, '#17120e');
}
function drawRedstoneBlock(px, rng) {
  fillNoise(px, rng, ['#e5101d', '#ff2a1a', '#d90429', '#ff5340']);
  rect(px, 0, 0, 15, 0, '#7a1208'); rect(px, 0, 15, 15, 15, '#7a1208');
  rect(px, 0, 0, 0, 15, '#7a1208'); rect(px, 15, 0, 15, 15, '#7a1208');
}
function drawSlime(px, rng) {
  fillNoise(px, rng, ['#8fd14f', '#7cc242', '#9edd66', '#6fb337']);
  for (let i = 0; i < 6; i++) {
    const x = Math.floor(rng() * 14), y = Math.floor(rng() * 14);
    rect(px, x, y, x + 1, y + 1, '#4e8a2a');
  }
}

function torchHeadPainter(on) {
  return (px, rng) => {
    fillNoise(px, rng, on ? ['#ff2a1a', '#e5101d', '#ff5340'] : ['#7a1f16', '#8f2418', '#6d1a12']);
    rect(px, 0, 0, 15, 0, on ? '#ffb347' : '#5d1a12');
  };
}
const drawTorchHead = torchHeadPainter(true);
const drawTorchHeadOff = torchHeadPainter(false);

// --- BedWars / The Bridge painters -----------------------------------------
function drawSandstone(px, rng) {
  // Pale sandy stone with brick-like horizontal lines + offset joints.
  fillNoise(px, rng, ['#dbd3a0', '#d6cb92', '#e2d9ab', '#cfc186', '#e6deb2', '#d9cf9c']);
  for (let y = 0; y < SRC_PX; y++) {
    const band = Math.floor(y / 4);
    const jointX = band % 2 === 1 ? 4 : 12;
    for (let x = 0; x < SRC_PX; x++) {
      if (y % 4 === 3 || x === jointX) {
        px(x, y, pick(rng, ['#b3a678', '#aa9e70', '#baae80']));
      }
    }
  }
  for (let i = 0; i < 14; i++) {
    px(Math.floor(rng() * SRC_PX), Math.floor(rng() * SRC_PX), pick(rng, ['#c6b982', '#efe6bb']));
  }
}
function drawObsidian(px, rng) {
  // Very dark purple noise with occasional violet flecks.
  fillNoise(px, rng, ['#17102a', '#1d1433', '#120c22', '#241740', '#1a122e', '#211537']);
  for (let i = 0; i < 20; i++) {
    px(Math.floor(rng() * SRC_PX), Math.floor(rng() * SRC_PX), pick(rng, ['#3a2563', '#2e1c52', '#452d75']));
  }
}
function woolPainter(palette, dark) {
  return (px, rng) => {
    // Noisy wool colour with horizontal banding every 4 rows.
    for (let y = 0; y < SRC_PX; y++) {
      for (let x = 0; x < SRC_PX; x++) {
        if (y % 4 === 3) px(x, y, pick(rng, dark));
        else px(x, y, pick(rng, palette));
      }
    }
    for (let i = 0; i < 12; i++) {
      px(Math.floor(rng() * SRC_PX), Math.floor(rng() * SRC_PX), pick(rng, palette));
    }
  };
}
// Plain wool: one flat colour, no noise/banding (used for Bridge red/purple).
function plainWoolPainter(color) {
  return (px) => {
    for (let y = 0; y < SRC_PX; y++) for (let x = 0; x < SRC_PX; x++) px(x, y, color);
  };
}
const drawWoolRed = plainWoolPainter('#be3326');
const drawWoolBlue = woolPainter(['#2f5fd0', '#2a55c0', '#3a72e8', '#274fae', '#3568dd'], ['#1d3a85', '#21408f']);
const drawWoolGreen = woolPainter(['#3c9a3c', '#348a34', '#48a848', '#2e7d2e', '#409e40'], ['#256b25', '#2a752a']);
const drawWoolYellow = woolPainter(['#e8c832', '#d9b828', '#f2d24d', '#cfa820', '#eccd3c'], ['#b08e18', '#be9c1e']);
const drawWoolWhite = woolPainter(['#ececec', '#e2e2e2', '#f4f4f4', '#dcdcdc', '#e8e8e8'], ['#c2c2c2', '#cbcbcb']);
const drawWoolPurple = plainWoolPainter('#8e44ad');
function bedPainter(palette, dark) {
  return (px, rng) => {
    // Coloured blanket with a white pillow stripe at the top.
    fillNoise(px, rng, palette);
    for (let y = 2; y <= 4; y++) {
      for (let x = 2; x <= 13; x++) px(x, y, pick(rng, ['#f2f2f2', '#e8e8e8', '#ffffff', '#e0e0e0']));
    }
    rect(px, 2, 5, 13, 5, pick(rng, dark)); // seam below pillow
    rect(px, 0, 14, 15, 15, pick(rng, dark)); // blanket foot shade
    rect(px, 0, 0, 15, 0, pick(rng, dark));
    for (let i = 0; i < 10; i++) {
      px(1 + Math.floor(rng() * 14), 7 + Math.floor(rng() * 6), pick(rng, palette));
    }
  };
}
const drawBedRed = bedPainter(['#c0392b', '#b03024', '#d14436', '#a92c21'], ['#8f241a', '#7d1f16']);
const drawBedBlue = bedPainter(['#2f5fd0', '#2a55c0', '#3a72e8', '#274fae'], ['#1d3a85', '#1a346f']);
const drawBedGreen = bedPainter(['#3c9a3c', '#348a34', '#48a848', '#2e7d2e'], ['#256b25', '#1f5c1f']);
const drawBedYellow = bedPainter(['#e8c832', '#d9b828', '#f2d24d', '#cfa820'], ['#b08e18', '#9c7c14']);
function drawPortal(px, rng) {
  // Purple swirl noise: brightness follows a sine swirl around the centre.
  for (let y = 0; y < SRC_PX; y++) {
    for (let x = 0; x < SRC_PX; x++) {
      const dx = x - 7.5, dy = y - 7.5;
      const swirl = Math.sin(Math.sqrt(dx * dx + dy * dy) * 1.4 - Math.atan2(dy, dx) * 2);
      const r = rng();
      if (r < 0.06) px(x, y, pick(rng, ['#e8b6ff', '#d9a0ff']));
      else if (swirl > 0.55) px(x, y, pick(rng, ['#9d4edd', '#a85ee8', '#8e44ce']));
      else if (swirl < -0.55) px(x, y, pick(rng, ['#3c096c', '#4a0e85', '#32085e']));
      else px(x, y, pick(rng, ['#6a1fb5', '#721fc2', '#5f1aa3', '#7b2cbf']));
    }
  }
}
function genPainter(gem, gemLight, gemDark) {
  return (px, rng) => {
    // Dark metal machine with a coloured gem/icon in the centre.
    fillNoise(px, rng, ['#3a3f44', '#2f343a', '#454b52', '#383e45', '#33383e']);
    rect(px, 0, 0, 15, 0, '#6a7078'); rect(px, 0, 15, 15, 15, '#1d2126');
    rect(px, 0, 0, 0, 15, '#565d64'); rect(px, 15, 0, 15, 15, '#23262b');
    rect(px, 3, 3, 12, 12, '#22262b');
    rect(px, 4, 4, 11, 11, '#2c3036');
    // Diamond/gem/ingot centre.
    for (let y = 4; y <= 11; y++) {
      for (let x = 4; x <= 11; x++) {
        if (Math.abs(x - 7.5) + Math.abs(y - 7.5) <= 4) {
          px(x, y, pick(rng, gem));
        }
      }
    }
    px(6, 5, gemLight); px(6, 6, gemLight); px(7, 5, gemLight);
    px(9, 10, gemDark); px(10, 9, gemDark); px(9, 9, gemDark);
    rect(px, 5, 7, 10, 7, gemDark);
    // Corner rivets.
    for (const [rx, ry] of [[1, 1], [14, 1], [1, 14], [14, 14]]) px(rx, ry, '#9aa0a8');
  };
}
const drawGenIron = genPainter(['#d8d8d8', '#c8c8c8', '#e6e6e6', '#bdbdbd'], '#ffffff', '#909090');
const drawGenGold = genPainter(['#f7d038', '#eec11f', '#ffe066', '#e0b010'], '#fff3b0', '#b8860b');
const drawGenDiamond = genPainter(['#4fe3e0', '#35cfd5', '#7df0ea', '#27b8bf'], '#c8fffc', '#178a94');
const drawGenEmerald = genPainter(['#2ecc71', '#24b263', '#4fe08f', '#1d9e57'], '#b8ffd2', '#147a42');
function drawShop(px, rng) {
  // Brown wooden counter with an emerald sign.
  fillNoise(px, rng, ['#8a5f3c', '#795232', '#96683f', '#6e4a2f', '#825a38']);
  for (const y of [3, 7, 11]) rect(px, 0, y, 15, y, '#5d3f28');
  rect(px, 0, 12, 15, 12, '#c49c63'); // counter top edge
  rect(px, 0, 13, 15, 15, '#4e3421');
  rect(px, 0, 15, 15, 15, '#3a2817');
  // Emerald sign hanging in the middle.
  rect(px, 4, 2, 11, 7, '#17663a');
  rect(px, 5, 3, 10, 6, '#2ecc71');
  rect(px, 5, 3, 10, 3, '#57d98d');
  px(7, 4, '#0e4d2a'); px(8, 5, '#0e4d2a'); px(7, 5, '#b8ffd2'); px(8, 4, '#b8ffd2');
  px(4, 2, '#3a2817'); px(11, 2, '#3a2817');
  for (let i = 0; i < 8; i++) {
    px(Math.floor(rng() * SRC_PX), 8 + Math.floor(rng() * 4), pick(rng, ['#a87e57', '#6e4a2f']));
  }
}

function drawDiamondSword(px, rng) {
  // Diagonal cyan blade (bottom-left handle to top-right tip), gold guard.
  for (let i = 0; i < 11; i++) {
    const x = 4 + i, y = 11 - i;
    const blade = i > 8 ? '#8ffcf2' : (i % 2 ? '#3fdcd6' : '#5ff2e0');
    px(x, y, blade); px(x + 1, y, blade); px(x, y - 1, blade); px(x + 1, y - 1, blade);
  }
  px(13, 1, '#d8fffb'); px(14, 2, '#8ffcf2'); // tip
  rect(px, 3, 10, 6, 12, '#6b4a2a');           // handle grip (under blade start)
  rect(px, 5, 9, 7, 11, '#c9a227');            // gold guard
  rect(px, 2, 12, 4, 14, '#7a5a32');           // pommel end
}

function drawBow(px, rng) {
  // Brown bow limb bulging left, pale string joining the tips, dark grip.
  const limb = [[4, 1], [3, 2], [2, 4], [1, 6], [1, 9], [2, 11], [3, 13], [4, 14]];
  for (const [x, y] of limb) { px(x, y, '#7a5230'); px(x + 1, y, '#96683c'); }
  for (let y = 1; y <= 14; y++) px(6, y, '#e8e8e8'); // string
  rect(px, 6, 1, 6, 1, '#cfcfcf'); rect(px, 6, 14, 6, 14, '#cfcfcf');
  rect(px, 1, 7, 2, 8, '#4a3220'); // grip
}

function drawGoldenApple(px, rng) {
  // Shiny gold apple: round body, highlight, brown stem, green leaf.
  const body = [
    [5, 6], [6, 5], [7, 5], [8, 5], [9, 5], [10, 6],
    [4, 7], [5, 6], [6, 6], [7, 6], [8, 6], [9, 6], [10, 6], [11, 7],
    [4, 8], [5, 7], [6, 7], [7, 7], [8, 7], [9, 7], [10, 7], [11, 8],
    [4, 9], [5, 8], [6, 8], [7, 8], [8, 8], [9, 8], [10, 8], [11, 9],
    [5, 10], [6, 9], [7, 9], [8, 9], [9, 9], [10, 10],
    [5, 11], [6, 10], [7, 10], [8, 10], [9, 10], [10, 11],
    [6, 12], [7, 11], [8, 11], [9, 12],
    [7, 13], [8, 13],
  ];
  for (const [x, y] of body) px(x, y, (x + y) % 3 === 0 ? '#e8b81e' : '#f5cd2e');
  px(6, 7, '#ffe98a'); px(6, 8, '#ffe98a'); px(7, 7, '#fff3b0'); // highlight
  px(8, 3, '#7a5a32'); px(8, 4, '#7a5a32'); px(8, 5, '#96683c'); // stem
  px(9, 2, '#3c9a3c'); px(10, 2, '#48a848'); px(10, 3, '#3c9a3c'); px(9, 3, '#2e7d2e'); // leaf
}

const PAINTERS = {
  grass_top: drawGrassTop,
  grass_side: drawGrassSide,
  dirt: drawDirt,
  stone: drawStone,
  cobblestone: drawCobblestone,
  planks: drawPlanks,
  log_side: drawLogSide,
  log_top: drawLogTop,
  leaves: drawLeaves,
  sand: drawSand,
  glass: drawGlass,
  brick: drawBrick,
  water: drawWater,
  snow: drawSnow,
  bedrock: drawBedrock,
  stone_brick: drawStoneBrick,
  gravel: drawGravel,
  redstone_wire: drawRedstoneWire,
  redstone_torch: drawRedstoneTorch,
  redstone_torch_off: drawRedstoneTorchOff,
  repeater: drawRepeater,
  repeater_on: drawRepeaterOn,
  comparator: drawComparator,
  comparator_on: drawComparatorOn,
  piston_bottom: drawPistonBottom,
  observer_back: drawObserverBack,
  diamond_sword: drawDiamondSword,
  piston_side: drawPistonSide,
  piston_front: drawPistonFront,
  piston_head: drawPistonHead,
  lever_off: drawLeverOff,
  lever_on: drawLeverOn,
  button_stone: drawButtonStone,
  button_wood: drawButtonWood,
  plate_stone: drawPlateStone,
  plate_wood: drawPlateWood,
  lamp_off: drawLampOff,
  lamp_on: drawLampOn,
  observer_front: drawObserverFront,
  observer_side: drawObserverSide,
  daylight_top: drawDaylightTop,
  daylight_side: drawDaylightSide,
  tnt_side: drawTntSide,
  tnt_top: drawTntTop,
  redstone_block: drawRedstoneBlock,
  slime: drawSlime,
  torch_head: drawTorchHead,
  torch_head_off: drawTorchHeadOff,
  sandstone: drawSandstone,
  obsidian: drawObsidian,
  wool_red: drawWoolRed,
  wool_blue: drawWoolBlue,
  wool_green: drawWoolGreen,
  wool_yellow: drawWoolYellow,
  wool_white: drawWoolWhite,
  wool_purple: drawWoolPurple,
  bow: drawBow,
  golden_apple: drawGoldenApple,
  bed_red: drawBedRed,
  bed_blue: drawBedBlue,
  bed_green: drawBedGreen,
  bed_yellow: drawBedYellow,
  portal: drawPortal,
  gen_iron: drawGenIron,
  gen_gold: drawGenGold,
  gen_diamond: drawGenDiamond,
  gen_emerald: drawGenEmerald,
  shop: drawShop,
};

// Paint one tile at its native 16x16 resolution onto a fresh transparent
// canvas. Deterministic: the rng is seeded from the tile name.
function createTileCanvas(name) {
  const painter = PAINTERS[name];
  if (!painter) {
    throw new Error(`createTileCanvas: unknown tile "${name}"`);
  }
  const rng = mulberry32(seedForTile(name));
  const canvas = document.createElement('canvas');
  canvas.width = SRC_PX;
  canvas.height = SRC_PX;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, SRC_PX, SRC_PX);
  const px = (x, y, color) => {
    if (x < 0 || y < 0 || x >= SRC_PX || y >= SRC_PX) return;
    ctx.fillStyle = color;
    ctx.fillRect(x, y, 1, 1);
  };
  painter(px, rng);
  return canvas;
}

/**
 * Compose all tiles into one atlas canvas (left-to-right, top-to-bottom in
 * TILE_NAMES order) and return it as a THREE.CanvasTexture.
 *
 * Filtering: NearestFilter for magnification (crisp pixels) and
 * NearestMipmapLinearFilter for minification, with a half-texel inset in
 * the UVs (see getTileUV) to avoid bleeding between tiles.
 */
export function createAtlasTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_COLS * TILE_PX;
  canvas.height = ATLAS_ROWS * TILE_PX;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = false;

  TILE_NAMES.forEach((name, i) => {
    const col = i % ATLAS_COLS;
    const row = Math.floor(i / ATLAS_COLS);
    const tile = createTileCanvas(name);
    ctx.drawImage(tile, col * TILE_PX, row * TILE_PX, TILE_PX, TILE_PX);
  });

  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = true; // default; getTileUV assumes this (see its docs)
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestMipmapLinearFilter;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Data URL (PNG) of a single tile at `size` x `size` pixels, for hotbar
 * icons. Drawn straight onto a fresh canvas, so the tile is upright
 * (not flipped by flipY or any UV mapping).
 *
 * @param {string} name tile name from TILE_NAMES
 * @param {number} [size=64] output size in pixels (square)
 * @returns {string} data URL
 */
export function getTileDataURL(name, size = 64) {
  if (!TILE_NAMES.includes(name)) {
    throw new Error(`getTileDataURL: unknown tile "${name}"`);
  }
  const tile = createTileCanvas(name);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tile, 0, 0, size, size);
  return canvas.toDataURL('image/png');
}
