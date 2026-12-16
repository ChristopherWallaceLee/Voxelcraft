import * as THREE from 'three';
import { BLOCK, BLOCK_DEFS } from './blocks.js';

// BLOCK_DEFS is part of the shared import contract for this module family.
// It is intentionally re-aligned here even though targeting only needs BLOCK.
void BLOCK_DEFS;

function isTargetable(id) {
  return id !== null && id !== undefined && id !== BLOCK.AIR && id !== BLOCK.WATER;
}

function component(v, axis, index) {
  if (v == null) return NaN;
  if (Array.isArray(v)) return v[index];
  return v[axis];
}

// Generate 10 procedural crack textures (16x16) for breaking stages 0-9
function generateCrackTextures() {
  const textures = [];
  const size = 16;

  for (let stage = 0; stage < 10; stage++) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    // Clear transparent
    ctx.clearRect(0, 0, size, size);

    // Seed based on stage for deterministic but varied cracks
    let seed = stage * 97 + 12345;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };

    // Number of crack lines increases with stage
    const numCracks = Math.max(1, Math.floor((stage + 1) * 1.5));
    const darkness = 0.3 + (stage / 9) * 0.6; // 0.3 to 0.9 alpha

    for (let c = 0; c < numCracks; c++) {
      ctx.beginPath();
      // Start from a random edge
      const startEdge = Math.floor(rand() * 4);
      let x, y;
      switch (startEdge) {
        case 0: x = rand() * size; y = 0; break;
        case 1: x = size; y = rand() * size; break;
        case 2: x = rand() * size; y = size; break;
        default: x = 0; y = rand() * size;
      }
      ctx.moveTo(x, y);

      // Random walk for crack
      const steps = 3 + Math.floor(rand() * 4 + stage * 0.5);
      for (let s = 0; s < steps; s++) {
        const angle = rand() * Math.PI * 2;
        const length = 2 + rand() * 4;
        x += Math.cos(angle) * length;
        y += Math.sin(angle) * length;
        // Clamp to canvas with slight overflow for tiling
        x = Math.max(-2, Math.min(size + 2, x));
        y = Math.max(-2, Math.min(size + 2, y));
        ctx.lineTo(x, y);

        // Occasional branch
        if (rand() < 0.15 + stage * 0.03) {
          const bx = x + (rand() - 0.5) * 3;
          const by = y + (rand() - 0.5) * 3;
          ctx.moveTo(bx, by);
          ctx.lineTo(x, y);
          ctx.moveTo(x, y);
        }
      }

      ctx.strokeStyle = `rgba(0, 0, 0, ${darkness})`;
      ctx.lineWidth = 1 + Math.floor(stage / 3);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
    }

    // Add some noise speckles at higher stages
    if (stage >= 5) {
      const speckles = (stage - 4) * 3;
      for (let s = 0; s < speckles; s++) {
        const sx = rand() * size;
        const sy = rand() * size;
        const r = 0.5 + rand() * 1.5;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(0, 0, 0, ${darkness * 0.6})`;
        ctx.fill();
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    textures.push(tex);
  }

  return textures;
}

// Fallback colors for block IDs when no tile texture callback provided
const BLOCK_COLORS = {
  [BLOCK.STONE]: 0x808080,
  [BLOCK.DIRT]: 0x5D4037,
  [BLOCK.GRASS_BLOCK]: 0x6B8E23,
  [BLOCK.COBBLESTONE]: 0x6E6E6E,
  [BLOCK.PLANKS]: 0xDEB887,
  [BLOCK.SAND]: 0xF4E4BC,
  [BLOCK.GRAVEL]: 0x7D7D7D,
  [BLOCK.LOG]: 0x8B4513,
  [BLOCK.LEAVES]: 0x228B22,
  [BLOCK.GLASS]: 0x87CEEB,
  [BLOCK.BEDROCK]: 0x1a1a1a,
};

export class Interaction {
  constructor(world, camera, scene, opts = {}) {
    this.world = world;
    this.camera = camera;
    this.scene = scene;
    this.opts = opts ?? {};
    this.player = this.opts.player ?? null;
    this.maxDist = this.opts.maxDist ?? 6;
    this.current = null;

    this.highlight = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1.002, 1.002, 1.002)),
      new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.6 })
    );
    this.highlight.visible = false;
    if (scene && typeof scene.add === 'function') scene.add(this.highlight);

    this._tmpDir = new THREE.Vector3();

    // Breaking state
    this._breaking = {
      target: null,        // {x,y,z,id}
      progress: 0,         // 0..1
      breakTime: 0,        // total seconds needed
      crackMesh: null,     // THREE.Mesh for crack overlay
      active: false,
    };

    // Crack textures (generated once)
    this._crackTextures = generateCrackTextures();
    this._crackMaterial = new THREE.MeshBasicMaterial({
      map: this._crackTextures[0],
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this._crackGeometry = new THREE.BoxGeometry(1.002, 1.002, 1.002);

    // Particles
    this._particles = [];
    this._maxParticles = 200;

    // Mouse state
    this._mouseDown = false;
    this._bowCharging = false;
    this._eatCharging = false;
    this._eatStart = 0;
    this._bowStart = 0;

    this._onMouseDown = (event) => {
      if (typeof document === 'undefined' || document.pointerLockElement == null) return;
      if (!event) return;
      if (event.button === 0) {
        this._leftPress();
      } else if (event.button === 2) {
        this._rightPress();
      } else if (event.button === 1) {
        if (this.current && typeof this.opts?.onPick === 'function') {
          this.opts.onPick(this.current.id);
        }
        if (typeof event.preventDefault === 'function') event.preventDefault();
      }
    };

    this._onMouseUp = (event) => {
      if (!event) return;
      if (event.button === 0) {
        this._mouseDown = false;
        this._cancelBreaking();
      } else if (event.button === 2) {
        this._rightRelease();
      }
    };

    // Keyboard clicking (in addition to the mouse): ',' = left click
    // (break/attack, hold to keep swinging), '.' = right click
    // (place/use, hold to draw the bow). Mouse controls keep working.
    this._onKeyDownClick = (event) => {
      if (!event || event.repeat) return;
      if (typeof document !== 'undefined' && document.activeElement?.id === 'chat-input') return;
      if (typeof document === 'undefined' || document.pointerLockElement == null) return;
      if (event.code === 'Comma') this._leftPress();
      else if (event.code === 'Period') this._rightPress();
    };
    this._onKeyUpClick = (event) => {
      if (!event) return;
      if (event.code === 'Comma') {
        this._mouseDown = false;
        this._cancelBreaking();
      } else if (event.code === 'Period') {
        this._rightRelease();
      }
    };

    this._onContextMenu = (event) => {
      if (typeof document === 'undefined') return;
      if (document.pointerLockElement != null && event && typeof event.preventDefault === 'function') {
        event.preventDefault();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('mousedown', this._onMouseDown);
      document.addEventListener('mouseup', this._onMouseUp);
      document.addEventListener('contextmenu', this._onContextMenu);
      document.addEventListener('keydown', this._onKeyDownClick);
      document.addEventListener('keyup', this._onKeyUpClick);
    }
  }

  _leftPress() {
    this._refreshTarget(); // act on the crosshair block NOW, not last frame's
    this._mouseDown = true;
    this._startBreaking();
  }

  _rightPress() {
    this._refreshTarget();
    // Bow draw takes priority over placing/using: hold RMB (or '.') to pull back.
    if (typeof this.opts?.onBowDown === 'function' && this.opts.onBowDown() === true) {
      this._bowCharging = true;
      this._bowStart = performance.now() / 1000;
      return;
    }
    // Consumable held item (golden apple): hold right-click to eat (1.6s in
    // modes); releasing finishes or cancels. Takes priority over placing.
    {
      const getSelectedBlock = this.opts?.getSelectedBlock;
      const heldId = typeof getSelectedBlock === 'function' ? getSelectedBlock() : (this.opts?.selectedBlock ?? null);
      if (heldId && typeof this.opts?.onConsumeItem === 'function' && this.opts.onConsumeItem(heldId) === true) {
        this._eatCharging = true;
        this._eatStart = performance.now() / 1000;
        return;
      }
    }
    if (this.current && BLOCK_DEFS[this.current.id]?.usable && typeof this.opts?.onUseBlock === 'function') {
      this.opts.onUseBlock(this.current.x, this.current.y, this.current.z, this.current.id);
    } else {
      const getSelectedBlock = this.opts?.getSelectedBlock;
      const id = typeof getSelectedBlock === 'function' ? getSelectedBlock() : (this.opts?.selectedBlock ?? null);
      this.placeBlock(id);
    }
  }

  _rightRelease() {
    if (this._eatCharging) {
      this._eatCharging = false;
      const chargeSec = Math.max(0, performance.now() / 1000 - (this._eatStart || 0));
      try { this.opts?.onEatRelease?.(chargeSec); } catch {}
      return;
    }
    if (!this._bowCharging) return;
    this._bowCharging = false;
    const chargeSec = Math.max(0, performance.now() / 1000 - (this._bowStart || 0));
    try { this.opts?.onBowRelease?.(chargeSec); } catch {}
  }

  _getBlock(x, y, z) {
    try {
      return this.world?.getBlock(x, y, z);
    } catch {
      return BLOCK.AIR;
    }
  }

  _getHardness(id) {
    const def = BLOCK_DEFS[id];
    if (!def) return 0.75;
    if (def.unbreakable || def.hardness === Infinity) return Infinity;
    return def.hardness ?? 0.75;
  }

  _getBreakSpeed() {
    if (typeof this.opts.getBreakSpeed === 'function') {
      return this.opts.getBreakSpeed();
    }
    return this.opts.breakSpeedMul ?? 1;
  }

  _startBreaking() {
    // Melee first: swinging at a player over the void has no block behind
    // them, so checking `current` first made hits over gaps never register.
    if (typeof this.opts.onAttack === 'function' && this.opts.onAttack() === true) {
      return;
    }
    if (!this.current) return;

    const id = this.current.id;
    const hardness = this._getHardness(id);

    if (hardness === Infinity) {
      // Unbreakable (bedrock) - visual feedback but no progress
      this._breaking.active = false;
      return;
    }

    const breakSpeed = this._getBreakSpeed();
    const breakTime = hardness / breakSpeed;

    // Create crack overlay mesh if needed
    if (!this._breaking.crackMesh) {
      this._breaking.crackMesh = new THREE.Mesh(this._crackGeometry, this._crackMaterial);
      this._breaking.crackMesh.visible = false;
      if (this.scene && typeof this.scene.add === 'function') {
        this.scene.add(this._breaking.crackMesh);
      }
    }

    this._breaking.target = { x: this.current.x, y: this.current.y, z: this.current.z, id };
    this._breaking.progress = 0;
    this._breaking.breakTime = breakTime;
    this._breaking.active = true;

    // Position crack mesh
    this._breaking.crackMesh.position.set(
      this.current.x + 0.5,
      this.current.y + 0.5,
      this.current.z + 0.5
    );
    this._breaking.crackMesh.visible = true;
    this._updateCrackStage(0);
  }

  _cancelBreaking() {
    this._breaking.active = false;
    this._breaking.target = null;
    this._breaking.progress = 0;
    if (this._breaking.crackMesh) {
      this._breaking.crackMesh.visible = false;
    }
  }

  _updateCrackStage(progress) {
    if (!this._breaking.crackMesh) return;
    const stage = Math.min(9, Math.floor(progress * 10));
    this._breaking.crackMesh.material.map = this._crackTextures[stage];
    this._breaking.crackMesh.material.needsUpdate = true;

    // Slight jitter at high progress
    if (progress > 0.7) {
      const jitter = (progress - 0.7) * 0.02;
      this._breaking.crackMesh.position.x += (Math.random() - 0.5) * jitter;
      this._breaking.crackMesh.position.y += (Math.random() - 0.5) * jitter;
      this._breaking.crackMesh.position.z += (Math.random() - 0.5) * jitter;
    }
  }

  _spawnBreakParticles(x, y, z, id) {
    const count = 24;
    const centerX = x + 0.5;
    const centerY = y + 0.5;
    const centerZ = z + 0.5;

    // Get tile texture if callback provided
    let particleTexture = null;
    let particleColor = BLOCK_COLORS[id] ?? 0xffffff;
    if (typeof this.opts.getTileTexture === 'function') {
      particleTexture = this.opts.getTileTexture(id);
    }

    for (let i = 0; i < count; i++) {
      if (this._particles.length >= this._maxParticles) break;

      const size = 0.07 + Math.random() * 0.05;
      const geometry = new THREE.BoxGeometry(size, size, size);

      let material;
      if (particleTexture) {
        material = new THREE.MeshBasicMaterial({
          map: particleTexture,
          transparent: true,
          depthWrite: false,
        });
      } else {
        material = new THREE.MeshBasicMaterial({
          color: particleColor,
          transparent: true,
          opacity: 0.9,
        });
      }

      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(centerX, centerY, centerZ);

      // Random velocity
      const speed = 2 + Math.random() * 4;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      mesh.userData.velocity = new THREE.Vector3(
        speed * Math.sin(phi) * Math.cos(theta),
        speed * Math.sin(phi) * Math.sin(theta) + 1, // upward bias
        speed * Math.cos(phi)
      );
      mesh.userData.life = 0.5 + Math.random() * 0.3; // 0.5-0.8s
      mesh.userData.maxLife = mesh.userData.life;

      this.scene.add(mesh);
      this._particles.push(mesh);
    }
  }

  _updateParticles(dt) {
    const gravity = -9.8;
    for (let i = this._particles.length - 1; i >= 0; i--) {
      const p = this._particles[i];
      p.userData.life -= dt;
      if (p.userData.life <= 0) {
        this.scene.remove(p);
        p.geometry.dispose();
        if (Array.isArray(p.material)) {
          p.material.forEach(m => m.dispose());
        } else {
          p.material.dispose();
        }
        this._particles.splice(i, 1);
        continue;
      }

      // Physics
      p.userData.velocity.y += gravity * dt;
      p.position.addScaledVector(p.userData.velocity, dt);

      // Fade out
      const lifeRatio = p.userData.life / p.userData.maxLife;
      if (p.material.map) {
        p.material.opacity = lifeRatio;
      } else {
        p.material.opacity = 0.9 * lifeRatio;
      }
      p.material.transparent = true;
    }
  }

  raycast(origin, dir, maxDist) {
    if (!origin || !dir || !this.world || typeof this.world.getBlock !== 'function') return null;

    const limit = maxDist ?? this.opts?.maxDist ?? this.maxDist ?? 6;
    if (!(limit >= 0)) return null;

    const ox = component(origin, 'x', 0);
    const oy = component(origin, 'y', 1);
    const oz = component(origin, 'z', 2);
    let dx = component(dir, 'x', 0);
    let dy = component(dir, 'y', 1);
    let dz = component(dir, 'z', 2);

    if (!Number.isFinite(ox) || !Number.isFinite(oy) || !Number.isFinite(oz)) return null;
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(dz)) return null;

    const len = Math.hypot(dx, dy, dz);
    if (!(len > 0) || !Number.isFinite(len)) return null;
    dx /= len;
    dy /= len;
    dz /= len;

    let x = Math.floor(ox);
    let y = Math.floor(oy);
    let z = Math.floor(oz);

    const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
    const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;

    const tDeltaX = stepX !== 0 ? Math.abs(1 / dx) : Infinity;
    const tDeltaY = stepY !== 0 ? Math.abs(1 / dy) : Infinity;
    const tDeltaZ = stepZ !== 0 ? Math.abs(1 / dz) : Infinity;

    let tMaxX = stepX > 0 ? (x + 1 - ox) * tDeltaX : stepX < 0 ? (ox - x) * tDeltaX : Infinity;
    let tMaxY = stepY > 0 ? (y + 1 - oy) * tDeltaY : stepY < 0 ? (oy - y) * tDeltaY : Infinity;
    let tMaxZ = stepZ > 0 ? (z + 1 - oz) * tDeltaZ : stepZ < 0 ? (oz - z) * tDeltaZ : Infinity;

    const startId = this._getBlock(x, y, z);
    if (isTargetable(startId)) {
      let nx = 0, ny = 0, nz = 0;
      const adx = Math.abs(dx), ady = Math.abs(dy), adz = Math.abs(dz);
      if (adx >= ady && adx >= adz) nx = -stepX;
      else if (ady >= adz) ny = -stepY;
      else nz = -stepZ;
      return { x, y, z, nx, ny, nz, id: startId, dist: 0 };
    }

    let nx = 0, ny = 0, nz = 0;
    let t = 0;

    const maxSteps = Number.isFinite(limit) ? Math.max(16, Math.ceil(limit * 3) + 16) : 10000;

    for (let i = 0; i < maxSteps; i++) {
      if (tMaxX <= tMaxY && tMaxX <= tMaxZ) {
        x += stepX;
        t = tMaxX;
        tMaxX += tDeltaX;
        nx = -stepX; ny = 0; nz = 0;
      } else if (tMaxY <= tMaxZ) {
        y += stepY;
        t = tMaxY;
        tMaxY += tDeltaY;
        nx = 0; ny = -stepY; nz = 0;
      } else {
        z += stepZ;
        t = tMaxZ;
        tMaxZ += tDeltaZ;
        nx = 0; ny = 0; nz = -stepZ;
      }

      if (t > limit) return null;

      const id = this._getBlock(x, y, z);
      if (isTargetable(id)) {
        return { x, y, z, nx, ny, nz, id, dist: t === 0 ? 0 : t };
      }
    }
    return null;
  }

  // Refresh the raycast target from the live camera. Called every frame by
  // update(), and synchronously on click press so clicks act on the block
  // under the crosshair NOW instead of last frame's target (faster clicks).
  _refreshTarget() {
    if (!this.camera) {
      this.current = null;
      if (this.highlight) this.highlight.visible = false;
      this._cancelBreaking();
      return false;
    }

    const player = this.opts?.player ?? this.player ?? null;
    const origin = this.camera.position ?? (typeof player?.getEyePosition === 'function' ? player.getEyePosition() : null);

    let dir = null;
    if (typeof this.camera.getWorldDirection === 'function') {
      dir = this.camera.getWorldDirection(this._tmpDir);
    }
    if (dir == null || (!Array.isArray(dir) && (typeof dir.x !== 'number' && typeof dir[0] !== 'number'))) {
      dir = this._tmpDir;
    }
    const dirLenSq = Math.hypot(component(dir, 'x', 0) || 0, component(dir, 'y', 1) || 0, component(dir, 'z', 2) || 0);
    if (!(dirLenSq > 0) && typeof player?.getDirection === 'function') {
      dir = player.getDirection();
    }

    if (!origin) {
      this.current = null;
      if (this.highlight) this.highlight.visible = false;
      this._cancelBreaking();
      return false;
    }

    const maxDist = this.opts?.maxDist ?? this.maxDist ?? 6;
    this.current = this.raycast(origin, dir, maxDist);

    if (this.current && this.highlight) {
      this.highlight.position.set(this.current.x + 0.5, this.current.y + 0.5, this.current.z + 0.5);
      this.highlight.visible = true;
    } else if (this.highlight) {
      this.highlight.visible = false;
    }
    return true;
  }

  update(dt = 1/60) {
    if (!this._refreshTarget()) {
      this._updateParticles(dt);
      return null;
    }

    // Hold-to-swing/break: while LMB is held and no block break is in
    // progress, retry the melee hook each frame (attack cooldown in modes
    // paces hits), otherwise start breaking the targeted block.
    if (this._mouseDown && !this._breaking.active) this._startBreaking();

    // Handle breaking progress
    if (this._breaking.active && this._mouseDown) {
      // Check if target block changed or lost
      if (!this.current ||
          this.current.x !== this._breaking.target.x ||
          this.current.y !== this._breaking.target.y ||
          this.current.z !== this._breaking.target.z ||
          this.current.id !== this._breaking.target.id) {
        this._cancelBreaking();
      } else {
        this._breaking.progress += dt / this._breaking.breakTime;
        if (this._breaking.progress >= 1) {
          // Break complete
          const { x, y, z, id } = this._breaking.target;
          this.world.setBlock(x, y, z, BLOCK.AIR);
          this._spawnBreakParticles(x, y, z, id);
          if (typeof this.opts?.onEdit === 'function') this.opts.onEdit();
          this._cancelBreaking();
        } else {
          this._updateCrackStage(this._breaking.progress);
        }
      }
    } else if (this._breaking.active && !this._mouseDown) {
      this._cancelBreaking();
    }

    this._updateParticles(dt);
    return this.current;
  }

  breakBlock() {
    if (!this.current) return false;
    if (this.current.id === BLOCK.BEDROCK) return false;

    const { x, y, z, id } = this.current;
    this.world.setBlock(x, y, z, BLOCK.AIR);
    this._spawnBreakParticles(x, y, z, id);
    if (typeof this.opts?.onEdit === 'function') this.opts.onEdit();
    return true;
  }

  placeBlock(id) {
    if (!this.current || !id) return false;
    let placedId = id;
    const def = BLOCK_DEFS[id];
    if (def?.item) return false; // swords etc. are held, never placed
    if (def?.facing) {
      let dirIdx = null;
      if (typeof this.opts?.getFacingDir6 === 'function') {
        const d6 = this.opts.getFacingDir6();
        if (Number.isInteger(d6) && def.facing[d6] != null) dirIdx = d6;
      }
      if (dirIdx == null && typeof this.opts?.getFacingDir === 'function') {
        const d4 = this.opts.getFacingDir();
        if (Number.isInteger(d4) && def.facing[d4] != null) dirIdx = d4;
      }
      if (dirIdx != null) placedId = def.facing[dirIdx];
    }
    const tx = this.current.x + this.current.nx;
    const ty = this.current.y + this.current.ny;
    const tz = this.current.z + this.current.nz;

    const existing = this._getBlock(tx, ty, tz);
    const existingDef = existing != null ? BLOCK_DEFS[existing] : undefined;
    if (existing != null && existing !== BLOCK.AIR && existing !== BLOCK.WATER && !existingDef?.replaceable) return false;
    // Protected cells (hill doorways): can't place blocks in the entrances.
    if (typeof this.opts?.canPlaceAt === 'function' && this.opts.canPlaceAt(tx, ty, tz) === false) return false;

    // Never place a block inside another player's hitbox.
    if (typeof this.opts?.cellOccupiedByPlayer === 'function' && this.opts.cellOccupiedByPlayer(tx, ty, tz)) return false;

    const player = this.opts?.player ?? this.player ?? null;
    let phasePlace = false;
    if (typeof player?.intersectsBlock === 'function' && player.intersectsBlock(tx, ty, tz)) {
      // Jump-placing below you: allowed only for a below-feet cell while
      // RISING, and only when its top is within 0.25 below your feet (so
      // becoming solid on the way down can never pop you out of the block).
      // Registered as a phase block: passed through while rising, solid
      // once losing elevation, so you only land/jump on it on the way down.
      const rising = player.vel && player.vel.y > 0;
      if (rising && ty < player.pos.y && (ty + 1) - player.pos.y <= 0.25) phasePlace = true;
      else return false;
    }

    this.world.setBlock(tx, ty, tz, placedId);
    if (phasePlace) { try { player.setPhaseBlock?.(tx, ty, tz); } catch {} }
    if (typeof this.opts?.onEdit === 'function') this.opts.onEdit();
    return true;
  }

  dispose() {
    if (typeof document !== 'undefined') {
      document.removeEventListener('mousedown', this._onMouseDown);
      document.removeEventListener('mouseup', this._onMouseUp);
      document.removeEventListener('contextmenu', this._onContextMenu);
      document.removeEventListener('keydown', this._onKeyDownClick);
      document.removeEventListener('keyup', this._onKeyUpClick);
    }
    if (this.scene && typeof this.scene.remove === 'function') {
      this.scene.remove(this.highlight);
      if (this._breaking.crackMesh) {
        this.scene.remove(this._breaking.crackMesh);
      }
      // Clean up particles
      for (const p of this._particles) {
        this.scene.remove(p);
        p.geometry.dispose();
        if (Array.isArray(p.material)) {
          p.material.forEach(m => m.dispose());
        } else {
          p.material.dispose();
        }
      }
    }
    if (this.highlight) {
      this.highlight.visible = false;
      if (this.highlight.geometry && typeof this.highlight.geometry.dispose === 'function') {
        this.highlight.geometry.dispose();
      }
      const material = this.highlight.material;
      if (Array.isArray(material)) {
        for (const m of material) {
          if (m && typeof m.dispose === 'function') m.dispose();
        }
      } else if (material && typeof material.dispose === 'function') {
        material.dispose();
      }
    }
    if (this._breaking.crackMesh) {
      this._breaking.crackMesh.geometry.dispose();
    }
    this._crackGeometry.dispose();
    this._crackMaterial.dispose();
    for (const tex of this._crackTextures) {
      tex.dispose();
    }
    this._particles = [];
    this.current = null;
  }
}