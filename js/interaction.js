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

export class Interaction {
  constructor(world, camera, scene, opts = {}) {
    this.world = world;
    this.camera = camera;
    this.scene = scene;
    this.opts = opts ?? {};
    this.player = this.opts.player ?? null;
    this.maxDist = this.opts.maxDist ?? 6;
    this.current = null;

    this.highlight = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1.002, 1.002, 1.002)), new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.6 }));
    this.highlight.visible = false;
    if (scene && typeof scene.add === 'function') scene.add(this.highlight);

    this._tmpDir = new THREE.Vector3();

    this._onMouseDown = (event) => {
      if (typeof document === 'undefined' || document.pointerLockElement == null) return;
      if (!event) return;
      if (event.button === 0) {
        this.breakBlock();
      } else if (event.button === 2) {
        // Right-clicking a usable block (lever, button, comparator) uses it
        // instead of placing — Minecraft-style.
        if (this.current && BLOCK_DEFS[this.current.id]?.usable && typeof this.opts?.onUseBlock === 'function') {
          this.opts.onUseBlock(this.current.x, this.current.y, this.current.z, this.current.id);
        } else {
          const getSelectedBlock = this.opts?.getSelectedBlock;
          const id = typeof getSelectedBlock === 'function' ? getSelectedBlock() : (this.opts?.selectedBlock ?? null);
          this.placeBlock(id);
        }
      } else if (event.button === 1) {
        if (this.current && typeof this.opts?.onPick === 'function') {
          this.opts.onPick(this.current.id);
        }
        if (typeof event.preventDefault === 'function') event.preventDefault();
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
      document.addEventListener('contextmenu', this._onContextMenu);
    }
  }

  _getBlock(x, y, z) {
    try {
      return this.world?.getBlock(x, y, z);
    } catch {
      return BLOCK.AIR;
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

    // Distance to the first voxel boundary on each axis. When the origin
    // lies exactly on a boundary and the ray heads negative, this is 0,
    // so the neighbouring voxel is correctly entered at dist 0 on the
    // first step instead of being skipped.
    let tMaxX = stepX > 0 ? (x + 1 - ox) * tDeltaX : stepX < 0 ? (ox - x) * tDeltaX : Infinity;
    let tMaxY = stepY > 0 ? (y + 1 - oy) * tDeltaY : stepY < 0 ? (oy - y) * tDeltaY : Infinity;
    let tMaxZ = stepZ > 0 ? (z + 1 - oz) * tDeltaZ : stepZ < 0 ? (oz - z) * tDeltaZ : Infinity;

    // Starting inside a solid block: report that voxel at dist 0, with
    // the face normal taken from the dominant ray axis (pointing back
    // toward the ray origin side).
    const startId = this._getBlock(x, y, z);
    if (isTargetable(startId)) {
      let nx = 0;
      let ny = 0;
      let nz = 0;
      const adx = Math.abs(dx);
      const ady = Math.abs(dy);
      const adz = Math.abs(dz);
      if (adx >= ady && adx >= adz) nx = -stepX;
      else if (ady >= adz) ny = -stepY;
      else nz = -stepZ;
      return { x, y, z, nx, ny, nz, id: startId, dist: 0 };
    }

    let nx = 0;
    let ny = 0;
    let nz = 0;
    let t = 0;

    // With a normalised direction, the number of voxel entries up to
    // `limit` is bounded by limit*(|dx|+|dy|+|dz|)+3 <= limit*sqrt(3)+3,
    // so limit*3+16 is a safe cap that also prevents an unbounded loop
    // for a non-finite limit.
    const maxSteps = Number.isFinite(limit) ? Math.max(16, Math.ceil(limit * 3) + 16) : 10000;

    for (let i = 0; i < maxSteps; i++) {
      if (tMaxX <= tMaxY && tMaxX <= tMaxZ) {
        x += stepX;
        t = tMaxX;
        tMaxX += tDeltaX;
        nx = -stepX;
        ny = 0;
        nz = 0;
      } else if (tMaxY <= tMaxZ) {
        y += stepY;
        t = tMaxY;
        tMaxY += tDeltaY;
        nx = 0;
        ny = -stepY;
        nz = 0;
      } else {
        z += stepZ;
        t = tMaxZ;
        tMaxZ += tDeltaZ;
        nx = 0;
        ny = 0;
        nz = -stepZ;
      }

      if (t > limit) return null;

      const id = this._getBlock(x, y, z);
      if (isTargetable(id)) {
        return { x, y, z, nx, ny, nz, id, dist: t === 0 ? 0 : t };
      }
    }
    return null;
  }

  update() {
    if (!this.camera) {
      this.current = null;
      if (this.highlight) this.highlight.visible = false;
      return null;
    }

    const player = this.opts?.player ?? this.player ?? null;
    const origin = this.camera.position ?? (typeof player?.getEyePosition === 'function' ? player.getEyePosition() : null);

    let dir = null;
    if (typeof this.camera.getWorldDirection === 'function') {
      dir = this.camera.getWorldDirection(this._tmpDir);
    }
    // Some cameras/mocks write into the target and return nothing (or
    // return it); fall back to the temp vector in that case.
    if (dir == null || (!Array.isArray(dir) && (typeof dir.x !== 'number' && typeof dir[0] !== 'number'))) {
      dir = this._tmpDir;
    }
    // Fall back to the player direction only if the camera gave no
    // usable direction at all.
    const dirLenSq = Math.hypot(component(dir, 'x', 0) || 0, component(dir, 'y', 1) || 0, component(dir, 'z', 2) || 0);
    if (!(dirLenSq > 0) && typeof player?.getDirection === 'function') {
      dir = player.getDirection();
    }

    if (!origin) {
      this.current = null;
      if (this.highlight) this.highlight.visible = false;
      return null;
    }

    const maxDist = this.opts?.maxDist ?? this.maxDist ?? 6;
    this.current = this.raycast(origin, dir, maxDist);

    if (this.current && this.highlight) {
      this.highlight.position.set(this.current.x + 0.5, this.current.y + 0.5, this.current.z + 0.5);
      this.highlight.visible = true;
    } else if (this.highlight) {
      this.highlight.visible = false;
    }
    return this.current;
  }

  breakBlock() {
    if (!this.current) return false;
    if (this.current.id === BLOCK.BEDROCK) return false;
    this.world.setBlock(this.current.x, this.current.y, this.current.z, BLOCK.AIR);
    if (typeof this.opts?.onEdit === 'function') this.opts.onEdit();
    return true;
  }

  placeBlock(id) {
    if (!this.current || !id) return false;
    // Directional blocks (piston, repeater, ...) face the way you look.
    let placedId = id;
    const def = BLOCK_DEFS[id];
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

    const player = this.opts?.player ?? this.player ?? null;
    if (typeof player?.intersectsBlock === 'function' && player.intersectsBlock(tx, ty, tz)) return false;

    this.world.setBlock(tx, ty, tz, placedId);
    if (typeof this.opts?.onEdit === 'function') this.opts.onEdit();
    return true;
  }

  dispose() {
    if (typeof document !== 'undefined') {
      document.removeEventListener('mousedown', this._onMouseDown);
      document.removeEventListener('contextmenu', this._onContextMenu);
    }
    if (this.scene && typeof this.scene.remove === 'function') {
      this.scene.remove(this.highlight);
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
    this.current = null;
  }
}
