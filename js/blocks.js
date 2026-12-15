// Block registry — shared contract for meshing, physics, and the hotbar.

// Numeric block ids. AIR is empty space and has no entry in BLOCK_DEFS.
export const BLOCK = {
  AIR: 0,
  GRASS: 1,
  DIRT: 2,
  STONE: 3,
  COBBLESTONE: 4,
  PLANKS: 5,
  LOG: 6,
  LEAVES: 7,
  SAND: 8,
  GLASS: 9,
  BRICK: 10,
  WATER: 11,
  SNOW: 12,
  BEDROCK: 13,
  STONE_BRICK: 14,
  GRAVEL: 15,
  // --- Redstone (ids 16+) ---
  REDSTONE_WIRE: 16,
  REDSTONE_TORCH: 17,
  REDSTONE_TORCH_OFF: 18,
  // Directional variants: N(0,-z) E(1,+x) S(2,+z) W(3,-x) — facing index 0..3
  REPEATER_N: 19, REPEATER_E: 20, REPEATER_S: 21, REPEATER_W: 22,
  COMPARATOR_N: 23, COMPARATOR_E: 24, COMPARATOR_S: 25, COMPARATOR_W: 26,
  REPEATER_ON_N: 27, REPEATER_ON_E: 28, REPEATER_ON_S: 29, REPEATER_ON_W: 30,
  PISTON_N: 31, PISTON_E: 32, PISTON_S: 33, PISTON_W: 34,
  STICKY_PISTON_N: 35, STICKY_PISTON_E: 36, STICKY_PISTON_S: 37, STICKY_PISTON_W: 38,
  PISTON_HEAD_N: 39, PISTON_HEAD_E: 40, PISTON_HEAD_S: 41, PISTON_HEAD_W: 42,
  LEVER_OFF: 43,
  LEVER_ON: 44,
  BUTTON_STONE: 45,
  BUTTON_STONE_PRESSED: 46,
  BUTTON_WOOD: 47,
  BUTTON_WOOD_PRESSED: 48,
  PRESSURE_PLATE_STONE: 49,
  PRESSURE_PLATE_STONE_PRESSED: 50,
  PRESSURE_PLATE_WOOD: 51,
  PRESSURE_PLATE_WOOD_PRESSED: 52,
  REDSTONE_LAMP: 53,
  REDSTONE_LAMP_ON: 54,
  OBSERVER_N: 55, OBSERVER_E: 56, OBSERVER_S: 57, OBSERVER_W: 58,
  DAYLIGHT_SENSOR: 59,
  TNT: 60,
  TNT_PRIMED: 61,
  REDSTONE_BLOCK: 62,
  SLIME_BLOCK: 63,
  // Vertical piston facing (Minecraft: aim up/down when placing)
  PISTON_UP: 64,
  PISTON_DOWN: 65,
  STICKY_PISTON_UP: 66,
  STICKY_PISTON_DOWN: 67,
  PISTON_HEAD_UP: 68,
  PISTON_HEAD_DOWN: 69,
  COMPARATOR_ON_N: 70,
  COMPARATOR_ON_E: 71,
  COMPARATOR_ON_S: 72,
  COMPARATOR_ON_W: 73,
  // --- BedWars / The Bridge / larger structures (ids 74+) ---
  SANDSTONE: 74,
  OBSIDIAN: 75,
  WOOL_RED: 76,
  WOOL_BLUE: 77,
  WOOL_GREEN: 78,
  WOOL_YELLOW: 79,
  WOOL_WHITE: 80,
  BED_RED: 81,
  BED_BLUE: 82,
  BED_GREEN: 83,
  BED_YELLOW: 84,
  PORTAL: 85,
  GEN_IRON: 86,
  GEN_GOLD: 87,
  GEN_DIAMOND: 88,
  GEN_EMERALD: 89,
  SHOP: 90,
  SWORD: 91,
  WOOL_PURPLE: 92,
  BOW: 93,
  GOLDEN_APPLE: 94,
};

// Per-block metadata. `tiles` names refer to TILE_NAMES in textures.js.
//
// - solid: whether the block collides / occludes movement. WATER is the
//   only non-solid non-air block.
// - transparent: whether neighbouring faces are NOT culled against this
//   block. True only for GLASS and WATER. (LEAVES pixels have holes in the
//   texture, but per the contract leaves are opaque for face culling.)
export const BLOCK_DEFS = {
  [BLOCK.GRASS]: {
    name: 'Grass',
    tiles: { top: 'grass_top', bottom: 'dirt', side: 'grass_side' },
    solid: true,
    transparent: false,
    hardness: 0.45,
  },
  [BLOCK.DIRT]: {
    name: 'Dirt',
    tiles: { top: 'dirt', bottom: 'dirt', side: 'dirt' },
    solid: true,
    transparent: false,
    hardness: 0.45,
  },
  [BLOCK.STONE]: {
    name: 'Stone',
    tiles: { top: 'stone', bottom: 'stone', side: 'stone' },
    solid: true,
    transparent: false,
    hardness: 1.4,
  },
  [BLOCK.COBBLESTONE]: {
    name: 'Cobblestone',
    tiles: { top: 'cobblestone', bottom: 'cobblestone', side: 'cobblestone' },
    solid: true,
    transparent: false,
    hardness: 1.4,
  },
  [BLOCK.PLANKS]: {
    name: 'Planks',
    tiles: { top: 'planks', bottom: 'planks', side: 'planks' },
    solid: true,
    transparent: false,
    hardness: 0.8,
  },
  [BLOCK.LOG]: {
    name: 'Log',
    tiles: { top: 'log_top', bottom: 'log_top', side: 'log_side' },
    solid: true,
    transparent: false,
    hardness: 0.8,
  },
  [BLOCK.LEAVES]: {
    name: 'Leaves',
    tiles: { top: 'leaves', bottom: 'leaves', side: 'leaves' },
    solid: true,
    transparent: false,
    hardness: 0.15,
  },
  [BLOCK.SAND]: {
    name: 'Sand',
    tiles: { top: 'sand', bottom: 'sand', side: 'sand' },
    solid: true,
    transparent: false,
    hardness: 0.4,
  },
  [BLOCK.GLASS]: {
    name: 'Glass',
    tiles: { top: 'glass', bottom: 'glass', side: 'glass' },
    solid: true,
    transparent: true,
    hardness: 0.3,
  },
  [BLOCK.BRICK]: {
    name: 'Brick',
    tiles: { top: 'brick', bottom: 'brick', side: 'brick' },
    solid: true,
    transparent: false,
    hardness: 1.8,
  },
  [BLOCK.WATER]: {
    name: 'Water',
    tiles: { top: 'water', bottom: 'water', side: 'water' },
    solid: false,
    transparent: true,
  },
  [BLOCK.SNOW]: {
    name: 'Snow',
    tiles: { top: 'snow', bottom: 'snow', side: 'snow' },
    solid: true,
    transparent: false,
    hardness: 0.3,
  },
  [BLOCK.BEDROCK]: {
    name: 'Bedrock',
    tiles: { top: 'bedrock', bottom: 'bedrock', side: 'bedrock' },
    solid: true,
    transparent: false,
    hardness: Infinity,
    unbreakable: true,
  },
  [BLOCK.STONE_BRICK]: {
    name: 'Stone Brick',
    tiles: { top: 'stone_brick', bottom: 'stone_brick', side: 'stone_brick' },
    solid: true,
    transparent: false,
    hardness: 1.6,
  },
  [BLOCK.GRAVEL]: {
    name: 'Gravel',
    tiles: { top: 'gravel', bottom: 'gravel', side: 'gravel' },
    solid: true,
    transparent: false,
    hardness: 0.4,
  },
  // --- BedWars / The Bridge / larger structures (ids 74+) ---
  [BLOCK.SANDSTONE]: {
    name: 'Sandstone',
    tiles: { top: 'sandstone', bottom: 'sandstone', side: 'sandstone' },
    solid: true,
    transparent: false,
    hardness: 1.2,
  },
  [BLOCK.OBSIDIAN]: {
    name: 'Obsidian',
    tiles: { top: 'obsidian', bottom: 'obsidian', side: 'obsidian' },
    solid: true,
    transparent: false,
    hardness: 4.0,
  },
  [BLOCK.WOOL_RED]: {
    name: 'Red Wool',
    tiles: { top: 'wool_red', bottom: 'wool_red', side: 'wool_red' },
    solid: true,
    transparent: false,
    hardness: 0.3,
  },
  [BLOCK.WOOL_BLUE]: {
    name: 'Blue Wool',
    tiles: { top: 'wool_blue', bottom: 'wool_blue', side: 'wool_blue' },
    solid: true,
    transparent: false,
    hardness: 0.3,
  },
  [BLOCK.WOOL_GREEN]: {
    name: 'Green Wool',
    tiles: { top: 'wool_green', bottom: 'wool_green', side: 'wool_green' },
    solid: true,
    transparent: false,
    hardness: 0.3,
  },
  [BLOCK.WOOL_YELLOW]: {
    name: 'Yellow Wool',
    tiles: { top: 'wool_yellow', bottom: 'wool_yellow', side: 'wool_yellow' },
    solid: true,
    transparent: false,
    hardness: 0.3,
  },
  [BLOCK.WOOL_WHITE]: {
    name: 'White Wool',
    tiles: { top: 'wool_white', bottom: 'wool_white', side: 'wool_white' },
    solid: true,
    transparent: false,
    hardness: 0.3,
  },
  [BLOCK.BED_RED]: {
    name: 'Red Bed',
    tiles: { top: 'bed_red', bottom: 'bed_red', side: 'bed_red' },
    solid: true,
    transparent: false,
    hardness: 0.8,
  },
  [BLOCK.BED_BLUE]: {
    name: 'Blue Bed',
    tiles: { top: 'bed_blue', bottom: 'bed_blue', side: 'bed_blue' },
    solid: true,
    transparent: false,
    hardness: 0.8,
  },
  [BLOCK.BED_GREEN]: {
    name: 'Green Bed',
    tiles: { top: 'bed_green', bottom: 'bed_green', side: 'bed_green' },
    solid: true,
    transparent: false,
    hardness: 0.8,
  },
  [BLOCK.BED_YELLOW]: {
    name: 'Yellow Bed',
    tiles: { top: 'bed_yellow', bottom: 'bed_yellow', side: 'bed_yellow' },
    solid: true,
    transparent: false,
    hardness: 0.8,
  },
  [BLOCK.PORTAL]: {
    name: 'Portal',
    tiles: { top: 'portal', bottom: 'portal', side: 'portal' },
    solid: false,
    transparent: true,
    hardness: Infinity,
    unbreakable: true,
  },
  [BLOCK.GEN_IRON]: {
    name: 'Iron Generator',
    tiles: { top: 'gen_iron', bottom: 'gen_iron', side: 'gen_iron' },
    solid: true,
    transparent: false,
    hardness: Infinity,
    unbreakable: true,
  },
  [BLOCK.GEN_GOLD]: {
    name: 'Gold Generator',
    tiles: { top: 'gen_gold', bottom: 'gen_gold', side: 'gen_gold' },
    solid: true,
    transparent: false,
    hardness: Infinity,
    unbreakable: true,
  },
  [BLOCK.GEN_DIAMOND]: {
    name: 'Diamond Generator',
    tiles: { top: 'gen_diamond', bottom: 'gen_diamond', side: 'gen_diamond' },
    solid: true,
    transparent: false,
    hardness: Infinity,
    unbreakable: true,
  },
  [BLOCK.GEN_EMERALD]: {
    name: 'Emerald Generator',
    tiles: { top: 'gen_emerald', bottom: 'gen_emerald', side: 'gen_emerald' },
    solid: true,
    transparent: false,
    hardness: Infinity,
    unbreakable: true,
  },
  [BLOCK.SHOP]: {
    name: 'Shop',
    tiles: { top: 'shop', bottom: 'shop', side: 'shop' },
    solid: true,
    transparent: false,
    hardness: Infinity,
    unbreakable: true,
  },
};

// ---------------------------------------------------------------------------
// Redstone blocks (ids 16+). Directional blocks (repeater, comparator,
// piston, observer, piston head) use facing: [N,E,S,W] id arrays plus a
// per-id facingIndex, consumed by world meshing (front tile + top UV
// rotation) and by placement (see dirFromYaw in interaction/main).
// Extra flags: usable = right-click activates (lever/button/comparator);
// replaceable = a placed block may overwrite this cell (wire, small parts).
// ---------------------------------------------------------------------------

export const DIRS = [[0, 0, -1], [1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 1, 0], [0, -1, 0]]; // N E S W Up Down

export function dirFromYaw(yaw) {
  const dx = -Math.sin(yaw);
  const dz = -Math.cos(yaw);
  if (Math.abs(dx) > Math.abs(dz)) return dx > 0 ? 1 : 3;
  return dz > 0 ? 2 : 0;
}

// Dominant-axis facing including up (4) / down (5) — for pistons, which in
// Minecraft face wherever you are looking when you place them.
export function dirFromLook(dx, dy, dz) {
  const ax = Math.abs(dx), ay = Math.abs(dy), az = Math.abs(dz);
  if (ay >= ax && ay >= az) return dy > 0 ? 4 : 5;
  if (ax > az) return dx > 0 ? 1 : 3;
  return dz > 0 ? 2 : 0;
}

function rsDef(id, name, tiles, { solid = true, transparent = false, usable = false, replaceable = false, hardness = 0.8, unbreakable = false, item = false } = {}) {
  BLOCK_DEFS[id] = { name, tiles, solid, transparent, usable, replaceable, hardness, item: !!item, ...(unbreakable ? { unbreakable: true } : {}) };
}
function directional(ids, name, tiles, opts = {}) {
  ids.forEach((id, i) => {
    BLOCK_DEFS[id] = {
      name, tiles,
      solid: opts.solid ?? true,
      transparent: opts.transparent ?? false,
      usable: !!opts.usable,
      replaceable: !!opts.replaceable,
      hardness: opts.hardness ?? 0.8,
      ...(opts.unbreakable ? { unbreakable: true } : {}),
      facing: ids,
      facingIndex: i,
    };
  });
}
const all = (tile) => ({ top: tile, bottom: tile, side: tile });

rsDef(BLOCK.REDSTONE_WIRE, 'Redstone Wire', all('redstone_wire'), { solid: false, transparent: true, replaceable: true });
rsDef(BLOCK.REDSTONE_TORCH, 'Redstone Torch', all('redstone_torch'), { solid: false, transparent: true, replaceable: true });
rsDef(BLOCK.REDSTONE_TORCH_OFF, 'Redstone Torch (off)', all('redstone_torch_off'), { solid: false, transparent: true, replaceable: true });
directional([BLOCK.REPEATER_N, BLOCK.REPEATER_E, BLOCK.REPEATER_S, BLOCK.REPEATER_W], 'Redstone Repeater',
  { top: 'repeater', bottom: 'stone', side: 'stone' }, { solid: false, transparent: true, replaceable: true, usable: true });
directional([BLOCK.REPEATER_ON_N, BLOCK.REPEATER_ON_E, BLOCK.REPEATER_ON_S, BLOCK.REPEATER_ON_W], 'Redstone Repeater (on)',
  { top: 'repeater_on', bottom: 'stone', side: 'stone' }, { solid: false, transparent: true, replaceable: true, usable: true });
directional([BLOCK.COMPARATOR_N, BLOCK.COMPARATOR_E, BLOCK.COMPARATOR_S, BLOCK.COMPARATOR_W], 'Redstone Comparator',
  { top: 'comparator', bottom: 'stone', side: 'stone' }, { solid: false, transparent: true, replaceable: true, usable: true });
directional([BLOCK.COMPARATOR_ON_N, BLOCK.COMPARATOR_ON_E, BLOCK.COMPARATOR_ON_S, BLOCK.COMPARATOR_ON_W], 'Redstone Comparator (on)',
  { top: 'comparator_on', bottom: 'stone', side: 'stone' }, { solid: false, transparent: true, replaceable: true, usable: true });
const pistonTiles = { top: 'piston_side', bottom: 'piston_side', side: 'piston_side', front: 'piston_front', back: 'piston_bottom' };
directional([BLOCK.PISTON_N, BLOCK.PISTON_E, BLOCK.PISTON_S, BLOCK.PISTON_W, BLOCK.PISTON_UP, BLOCK.PISTON_DOWN], 'Piston', pistonTiles);
directional([BLOCK.STICKY_PISTON_N, BLOCK.STICKY_PISTON_E, BLOCK.STICKY_PISTON_S, BLOCK.STICKY_PISTON_W, BLOCK.STICKY_PISTON_UP, BLOCK.STICKY_PISTON_DOWN], 'Sticky Piston', pistonTiles);
directional([BLOCK.PISTON_HEAD_N, BLOCK.PISTON_HEAD_E, BLOCK.PISTON_HEAD_S, BLOCK.PISTON_HEAD_W, BLOCK.PISTON_HEAD_UP, BLOCK.PISTON_HEAD_DOWN], 'Piston Head',
  { top: 'piston_head', bottom: 'piston_head', side: 'piston_head', front: 'piston_head' });
rsDef(BLOCK.LEVER_OFF, 'Lever', all('lever_off'), { solid: false, transparent: true, usable: true, replaceable: true });
rsDef(BLOCK.LEVER_ON, 'Lever (on)', all('lever_on'), { solid: false, transparent: true, usable: true, replaceable: true });
rsDef(BLOCK.BUTTON_STONE, 'Stone Button', all('button_stone'), { solid: false, transparent: true, usable: true, replaceable: true });
rsDef(BLOCK.BUTTON_STONE_PRESSED, 'Stone Button (pressed)', all('button_stone'), { solid: false, transparent: true, usable: true, replaceable: true });
rsDef(BLOCK.BUTTON_WOOD, 'Wooden Button', all('button_wood'), { solid: false, transparent: true, usable: true, replaceable: true });
rsDef(BLOCK.BUTTON_WOOD_PRESSED, 'Wooden Button (pressed)', all('button_wood'), { solid: false, transparent: true, usable: true, replaceable: true });
rsDef(BLOCK.PRESSURE_PLATE_STONE, 'Stone Pressure Plate', all('plate_stone'), { solid: false, transparent: true, replaceable: true });
rsDef(BLOCK.PRESSURE_PLATE_STONE_PRESSED, 'Stone Pressure Plate (pressed)', all('plate_stone'), { solid: false, transparent: true, replaceable: true });
rsDef(BLOCK.PRESSURE_PLATE_WOOD, 'Wooden Pressure Plate', all('plate_wood'), { solid: false, transparent: true, replaceable: true });
rsDef(BLOCK.PRESSURE_PLATE_WOOD_PRESSED, 'Wooden Pressure Plate (pressed)', all('plate_wood'), { solid: false, transparent: true, replaceable: true });
rsDef(BLOCK.REDSTONE_LAMP, 'Redstone Lamp', all('lamp_off'));
rsDef(BLOCK.REDSTONE_LAMP_ON, 'Redstone Lamp (on)', all('lamp_on'));
directional([BLOCK.OBSERVER_N, BLOCK.OBSERVER_E, BLOCK.OBSERVER_S, BLOCK.OBSERVER_W], 'Observer',
  { top: 'observer_side', bottom: 'observer_side', side: 'observer_side', front: 'observer_front', back: 'observer_back' });
rsDef(BLOCK.DAYLIGHT_SENSOR, 'Daylight Sensor',
  { top: 'daylight_top', bottom: 'planks', side: 'daylight_side' }, { solid: false, transparent: true, replaceable: true, usable: true });
rsDef(BLOCK.TNT, 'TNT', { top: 'tnt_top', bottom: 'tnt_top', side: 'tnt_side' });
rsDef(BLOCK.TNT_PRIMED, 'TNT (primed)', { top: 'tnt_top', bottom: 'tnt_top', side: 'tnt_side' });
rsDef(BLOCK.REDSTONE_BLOCK, 'Block of Redstone', all('redstone_block'));
rsDef(BLOCK.SLIME_BLOCK, 'Slime Block', all('slime'));
rsDef(BLOCK.SWORD, 'Diamond Sword', all('diamond_sword'), { solid: false, transparent: true, item: true });
rsDef(BLOCK.WOOL_PURPLE, 'Purple Wool', all('wool_purple'));
rsDef(BLOCK.BOW, 'Bow', all('bow'), { solid: false, transparent: true, item: true });
rsDef(BLOCK.GOLDEN_APPLE, 'Golden Apple', all('golden_apple'), { solid: false, transparent: true, item: true });

// Blocks offered in the hotbar, in slot order (left to right).
// Number keys select slots 1–9; the wheel cycles through all of them.
export const HOTBAR_BLOCKS = [
  BLOCK.GRASS,
  BLOCK.DIRT,
  BLOCK.STONE,
  BLOCK.COBBLESTONE,
  BLOCK.PLANKS,
  BLOCK.LOG,
  BLOCK.LEAVES,
  BLOCK.SAND,
  BLOCK.GLASS,
  BLOCK.BRICK,
  // Redstone kit (placement picks facing variants automatically):
  BLOCK.REDSTONE_WIRE,
  BLOCK.LEVER_OFF,
  BLOCK.BUTTON_STONE,
  BLOCK.PRESSURE_PLATE_STONE,
  BLOCK.REDSTONE_TORCH,
  BLOCK.REPEATER_N,
  BLOCK.COMPARATOR_N,
  BLOCK.PISTON_N,
  BLOCK.STICKY_PISTON_N,
  BLOCK.REDSTONE_LAMP,
  BLOCK.REDSTONE_BLOCK,
  BLOCK.OBSERVER_N,
  BLOCK.DAYLIGHT_SENSOR,
  BLOCK.TNT,
  BLOCK.SLIME_BLOCK,
];

/**
 * Look up a block definition by id.
 * Returns undefined for AIR (0) and for unknown ids.
 */
export function getBlockDef(id) {
  return BLOCK_DEFS[id];
}
