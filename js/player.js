import * as THREE from 'three';
import { WORLD_X, WORLD_Z } from './world.js';

export const PLAYER_HALF = 0.3;
export const PLAYER_HEIGHT = 1.8;
export const EYE_HEIGHT = 1.62;

const PITCH_MAX = 1.55;
// Minecraft 1.8.9 vertical physics, converted to per-second units, with
// gravity bumped slightly up (32 -> 36 b/s^2):
// per tick Vy = (Vy - 0.08) * 0.98  =>  drag k=0.404/s, terminal fall -89 b/s.
const GRAVITY = 36;
const MAX_FALL = -89;
const JUMP = 6.6; // slower jump (with reduced gravity while rising, see below)
const ACCEL = 8;

export class Player {
  constructor(camera, world) {
    this.camera = camera;
    this.world = world;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.kbX = 0; // knockback velocity (decays in _step)
    this.kbZ = 0;
    this.yaw = Math.PI;
    this.pitch = -0.1;
    this.fly = false;
    this.sprintOn = false; // toggled with F
    this.bowSlow = false; // set by GameModes while drawing the bow
    this.sprinting = false; // effective sprint this step (forward + toggle)
    this.crouching = false; // Shift held
    this.onGround = false;
    this.keys = new Set();

    camera.rotation.order = 'YXZ';

    this._onKeyDown = (e) => {
      // Typing in the chat box must not move the player.
      if (typeof document !== 'undefined' && document.activeElement?.id === 'chat-input') return;
      // Nor should keys pressed while the inventory screen is open.
      if (typeof document !== 'undefined' && !document.getElementById('inventory')?.classList.contains('hidden')) return;
      this.keys.add(e.code);
      if (e.code === 'KeyF' && !e.repeat) this.sprintOn = !this.sprintOn; // F toggles sprint
      // After a sprint hit consumes sprint, releasing and pressing W again
      // re-arms sprint for another sprint-knockback hit.
      if (e.code === 'KeyW' && !e.repeat && this._sprintConsumedByHit) {
        this._sprintConsumedByHit = false;
        this.sprintOn = true;
      }
    };
    this._onKeyUp = (e) => this.keys.delete(e.code);
    this._onMouseMove = (e) => {
      if (document.pointerLockElement == null) return;
      this.yaw -= e.movementX * 0.0022;
      this.pitch = Math.max(-PITCH_MAX, Math.min(PITCH_MAX, this.pitch - e.movementY * 0.0022));
    };

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    document.addEventListener('mousemove', this._onMouseMove);

    this.spawn();
  }

  spawn() {
    const cx = this.world.spawn?.x ?? Math.floor(WORLD_X / 2);
    const cz = this.world.spawn?.z ?? Math.floor(WORLD_Z / 2);
    const ix = Math.max(0, Math.min(WORLD_X - 1, Math.floor(cx)));
    const iz = Math.max(0, Math.min(WORLD_Z - 1, Math.floor(cz)));
    this.pos.set(ix + 0.5, this.world.heightAt(ix, iz) + 1.01, iz + 0.5);
    this.vel.set(0, 0, 0);
    this.kbX = 0; this.kbZ = 0; this._lastKbX = 0; this._lastKbZ = 0;
    this._phaseBlock = null;
    this._height = PLAYER_HEIGHT;
    this._eyeH = EYE_HEIGHT;
  }

  // Minecraft-style knockback: horizontal impulse (blocks/sec) that decays
  // in _step on top of movement, plus a vertical pop.
  clearKnockback() {
    this.kbX = 0; this.kbZ = 0; this._lastKbX = 0; this._lastKbZ = 0;
  }

  // Crouching shrinks the hitbox to 1.5 high (standing: 1.8). Standing back
  // up is refused while the headroom strip is blocked.
  _effHeight() {
    const want = (this.crouching && !this.fly) ? 1.5 : PLAYER_HEIGHT;
    if (want <= 1.5) return want;
    try {
      const hy = Math.floor(this.pos.y + 1.55);
      const pts = [
        [this.pos.x, this.pos.z], [this.pos.x - 0.3, this.pos.z - 0.3],
        [this.pos.x + 0.3, this.pos.z - 0.3], [this.pos.x - 0.3, this.pos.z + 0.3],
        [this.pos.x + 0.3, this.pos.z + 0.3],
      ];
      for (const [px, pz] of pts) {
        if (this.world.isSolid(Math.floor(px), hy, Math.floor(pz))) return 1.5;
      }
    } catch {}
    return want;
  }

  // Jump-placed block below the player: passed through while rising, solid
  // once losing elevation (vel.y <= 0) so you land/jump on it on the way down.
  setPhaseBlock(x, y, z) { this._phaseBlock = { x, y, z }; }
  _isSolidForMove(bx, by, bz) {
    const pb = this._phaseBlock;
    if (pb && pb.x === bx && pb.y === by && pb.z === bz && this.vel.y > 0) return false;
    return this.world.isSolid(bx, by, bz);
  }

  applyKnockback(dx, dz, power = 11, vy = 7.5) {
    const len = Math.hypot(dx, dz) || 1;
    // Stackable: each hit ADDS to any knockback already in flight.
    this.kbX += (dx / len) * power;
    this.kbZ += (dz / len) * power;
    if (vy) this.vel.y = Math.max(this.vel.y, vy);
  }

  // Is there solid ground under the player's footprint at (x, z)?
  // Used for crouch ledge-grabbing: while sneaking on the ground you stop
  // at edges instead of walking off into the void.
  _hasSupportAt(x, z) {
    const by = Math.floor(this.pos.y - 0.001);
    const h = PLAYER_HALF - 0.01;
    const pts = [
      [x, z], [x - h, z - h], [x + h, z - h], [x - h, z + h], [x + h, z + h],
      [x - h, z], [x + h, z], [x, z - h], [x, z + h],
    ];
    for (const [px, pz] of pts) {
      try { if (this.world.isSolid(Math.floor(px), by, Math.floor(pz))) return true; } catch {}
    }
    return false;
  }

  update(dt) {
    dt = Math.min(dt, 0.05);
    if (dt > 1 / 60) {
      const n = Math.min(8, Math.ceil(dt / (1 / 120)));
      const sub = dt / n;
      for (let i = 0; i < n; i++) this._step(sub);
    } else {
      this._step(dt);
    }
  }

  _step(dt) {
    // wish direction from yaw
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    let wx = 0, wz = 0;
    if (this.keys.has('KeyW')) { wx += -sy; wz += -cy; }
    if (this.keys.has('KeyS')) { wx += sy; wz += cy; }
    if (this.keys.has('KeyD')) { wx += cy; wz += -sy; }
    if (this.keys.has('KeyA')) { wx += -cy; wz += sy; }
    const len = Math.hypot(wx, wz);
    if (len > 1e-6) { wx /= len; wz /= len; }

    const shift = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const space = this.keys.has('Space');
    const grounded = this.onGround;
    this.crouching = shift && !this.fly;
    // Smooth crouch: hitbox height + eye height ease toward their targets
    // (~0.15s) instead of snapping instantly.
    {
      const targetH = this._effHeight();
      const k = 1 - Math.exp(-14 * dt);
      const curH = this._height || PLAYER_HEIGHT;
      this._height = curH + (targetH - curH) * k;
      const targetEye = (this.crouching && !this.fly) ? 1.27 : EYE_HEIGHT;
      const curEye = this._eyeH || EYE_HEIGHT;
      this._eyeH = curEye + (targetEye - curEye) * k;
    }
    // Sprint only while actually moving forward (MC rule); F toggles it.
    // Drawing a bow slows you to crouch speed and cancels sprint.
    this.sprinting = !!(this.sprintOn && this.keys.has('KeyW') && !shift && !this.fly && !this.bowSlow);

    // Fly speeds only; ground/air speeds come from the 1.8.9 formulas below.
    let speed;
    if (this.fly && shift) speed = 22;
    else if (this.fly) speed = 14;
    else speed = 0;
    const diagonal = (this.keys.has('KeyW') || this.keys.has('KeyS')) && (this.keys.has('KeyA') || this.keys.has('KeyD'));
    const mStrafe = diagonal ? 1.0 : 0.98;

    // Remove last substep's knockback from velocity before movement blending,
    // otherwise the acceleration lerp carries KB forward and it double-counts
    // (launches way too far). KB is re-added fresh below.
    this.vel.x -= (this._lastKbX || 0);
    this.vel.z -= (this._lastKbZ || 0);
    this._lastKbX = 0; this._lastKbZ = 0;

    // Phase block (jump-placed below): forget it once we're no longer inside it.
    if (this._phaseBlock && !this.intersectsBlock(this._phaseBlock.x, this._phaseBlock.y, this._phaseBlock.z)) {
      this._phaseBlock = null;
    }

    // Momentum cutoff (1.8.9: <0.005 blocks/tick = 0.1 b/s -> axis = 0)
    if (Math.abs(this.vel.x) < 0.1) this.vel.x = 0;
    if (Math.abs(this.vel.z) < 0.1) this.vel.z = 0;

    if (this.fly) {
      const t = 1 - Math.exp(-14 * dt);
      this.vel.x += (wx * speed - this.vel.x) * t;
      this.vel.z += (wz * speed - this.vel.z) * t;
    } else if (this.onGround) {
      // 1.8.9 ground movement: slipperiness 0.6 => drag 0.546/tick
      // (0.91 air * 0.6). Terminal speeds from the spec table; the
      // exponential approach rate k=-ln(0.546)*20 converges to them.
      // Bow draw keeps the crouch/sneak speed (per earlier instruction).
      let targetSpeed = (this.crouching || this.bowSlow) ? 1.29 : this.sprinting ? 5.612 : 4.317;
      if (diagonal) targetSpeed /= 0.98; // diagonal bonus
      const t = 1 - Math.exp(-12.09 * dt);
      this.vel.x += (wx * targetSpeed - this.vel.x) * t;
      this.vel.z += (wz * targetSpeed - this.vel.z) * t;
    } else {
      // 1.8.9 air: drag 0.91/tick (k=1.887/s) plus air acceleration
      // A = 0.02 * Mstate * Mstrafe per tick (= *400 for b/s^2).
      const fr = Math.exp(-1.887 * dt);
      this.vel.x *= fr;
      this.vel.z *= fr;
      if (len > 1e-6) {
        const mState = this.crouching ? 0.3 : this.bowSlow ? 0.2 : this.sprinting ? 1.3 : 1.0;
        const accel = 0.02 * mState * mStrafe * 400;
        this.vel.x += wx * accel * dt;
        this.vel.z += wz * accel * dt;
      }
    }

    // Knockback: separate decaying velocity added on top of movement (so it
    // survives the ground input overwrite above), stronger friction grounded.
    if (this.kbX || this.kbZ) {
      this.vel.x += this.kbX;
      this.vel.z += this.kbZ;
      this._lastKbX = this.kbX;
      this._lastKbZ = this.kbZ;
      const decay = Math.exp(-(this.onGround ? 9 : 4.0) * dt); // air friction on KB
      this.kbX *= decay;
      this.kbZ *= decay;
    }

    if (this.fly) {
      let tvy = (space ? speed : 0) - (shift ? speed : 0);
      this.vel.y += (tvy - this.vel.y) * Math.min(1, ACCEL * dt);
    } else {
      // 1.8.9 vertical: Vy_next = (Vy - 0.08) * 0.98 per tick, converted:
      // gravity 32 b/s^2 with drag k=0.404/s, terminal -78.4 b/s. While
      // rising from a jump gravity is reduced (slower, floatier arc);
      // knockback rises use full gravity so KB heights are unchanged.
      if (Math.abs(this.vel.y) < 0.1) this.vel.y = 0; // momentum cutoff
      const gEff = (this._jumpRising && this.vel.y > 0) ? GRAVITY * 0.5 : GRAVITY; // slower rise
      this.vel.y += (-gEff - 0.404 * this.vel.y) * dt;
      this.vel.y = Math.max(MAX_FALL, this.vel.y);
      if (this.vel.y <= 0) this._jumpRising = false;
      if (space && this.onGround) {
        this.vel.y = JUMP;
        this._jumpRising = true;
        if (this.sprinting) {
          // Slight sprint-jump boost only: +0.05 blocks/tick (1 b/s) along
          // facing — a quarter of the full 1.8.9 +0.2 boost.
          this.vel.x += -sy * 1.0;
          this.vel.z += -cy * 1.0;
        }
      }
      this.onGround = false;
    }

    const axes = ['x', 'z', 'y'];
    for (const a of axes) {
      if (this.vel[a] === 0) continue;
      const prevPos = this.pos[a];
      this.pos[a] += this.vel[a] * dt;

      // Crouch ledge-grab (MC sneak): grounded + Shift means horizontal
      // movement that would leave no ground under the footprint is cancelled,
      // so you can hug an edge/bridge without falling into the void.
      if (a !== 'y' && this.crouching && grounded && !this.fly &&
          !this._hasSupportAt(this.pos.x, this.pos.z)) {
        this.pos[a] = prevPos;
        this.vel[a] = 0;
        continue;
      }

      const x0 = Math.floor(this.pos.x - PLAYER_HALF);
      const x1 = Math.floor(this.pos.x + PLAYER_HALF);
      const y0 = Math.floor(this.pos.y);
      const y1 = Math.floor(this.pos.y + (this._height || PLAYER_HEIGHT));
      const z0 = Math.floor(this.pos.z - PLAYER_HALF);
      const z1 = Math.floor(this.pos.z + PLAYER_HALF);

      let min = Infinity, max = -Infinity, hit = false;
      for (let bx = x0; bx <= x1 && !hit; bx++)
        for (let by = y0; by <= y1 && !hit; by++)
          for (let bz = z0; bz <= z1 && !hit; bz++)
            if (this._isSolidForMove(bx, by, bz)) {
              hit = true;
              if (a === 'x') {
                if (this.vel.x > 0) { min = Math.min(min, bx); max = Math.max(max, bx); }
                else { min = Math.min(min, bx + 1); max = Math.max(max, bx + 1); }
              } else if (a === 'z') {
                if (this.vel.z > 0) { min = Math.min(min, bz); max = Math.max(max, bz); }
                else { min = Math.min(min, bz + 1); max = Math.max(max, bz + 1); }
              } else {
                if (this.vel.y > 0) { min = Math.min(min, by); max = Math.max(max, by); }
                else { min = Math.min(min, by + 1); max = Math.max(max, by + 1); }
              }
            }

      if (hit) {
        if (this.vel[a] > 0) {
          this.pos[a] = min - (a === 'y' ? (this._height || PLAYER_HEIGHT) : PLAYER_HALF) - 0.001;
        } else {
          if (a === 'y') { this.pos.y = max; this.onGround = true; this._jumpRising = false; }
          else this.pos[a] = max + PLAYER_HALF + 0.001;
        }
        // Only the contact axis stops (no bounce, no grip): the other axes
        // keep their velocity so you slide freely along walls. Knockback
        // along the contact axis is also cancelled so KB into a wall can't
        // rebound you back off it next step.
        this.vel[a] = 0;
        if (a === 'x') { this.kbX = 0; this._lastKbX = 0; }
        else if (a === 'z') { this.kbZ = 0; this._lastKbZ = 0; }
      }
    }

    this.pos.x = Math.max(1, Math.min(WORLD_X - 1, this.pos.x));
    this.pos.z = Math.max(1, Math.min(WORLD_Z - 1, this.pos.z));
    // Allow falling below the world (void death in BedWars/Bridge);
    // only stop the fall far below so the position stays finite.
    this.pos.y = Math.max(-20, this.pos.y);

    const eyeH = this._eyeH || EYE_HEIGHT; // smoothed crouch eye height
    this.camera.position.set(this.pos.x, this.pos.y + eyeH, this.pos.z);
    this.camera.rotation.set(this.pitch, this.yaw, 0);
  }

  getEyePosition(out) {
    const o = out || new THREE.Vector3();
    const eyeH = this._eyeH || EYE_HEIGHT;
    return o.set(this.pos.x, this.pos.y + eyeH, this.pos.z);
  }

  getDirection(out) {
    const o = out || new THREE.Vector3();
    const cp = Math.cos(this.pitch);
    return o.set(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
  }

  intersectsBlock(x, y, z) {
    return (
      x < this.pos.x + PLAYER_HALF && x + 1 > this.pos.x - PLAYER_HALF &&
      y < this.pos.y + (this._height || PLAYER_HEIGHT) && y + 1 > this.pos.y &&
      z < this.pos.z + PLAYER_HALF && z + 1 > this.pos.z - PLAYER_HALF
    );
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    document.removeEventListener('mousemove', this._onMouseMove);
  }
}