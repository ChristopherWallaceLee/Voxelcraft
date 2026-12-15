import * as THREE from 'three';
import { WORLD_X, WORLD_Z } from './world.js';

export const PLAYER_HALF = 0.3;
export const PLAYER_HEIGHT = 1.8;
export const EYE_HEIGHT = 1.62;

const PITCH_MAX = 1.55;
const GRAVITY = 20.16; // 20% less than 25.2 (which was 10% less than the original 28)
const MAX_FALL = -50;
const JUMP = 7.1; // peak = 7.1^2/(2*20.16) ≈ 1.25 blocks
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
  }

  // Minecraft-style knockback: horizontal impulse (blocks/sec) that decays
  // in _step on top of movement, plus a vertical pop.
  clearKnockback() {
    this.kbX = 0; this.kbZ = 0; this._lastKbX = 0; this._lastKbZ = 0;
  }

  applyKnockback(dx, dz, power = 9, vy = 5.9) {
    const len = Math.hypot(dx, dz) || 1;
    this.kbX = (dx / len) * power;
    this.kbZ = (dz / len) * power;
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
    // Sprint only while actually moving forward (MC rule); F toggles it.
    // Drawing a bow slows you to crouch speed and cancels sprint.
    this.sprinting = !!(this.sprintOn && this.keys.has('KeyW') && !shift && !this.fly && !this.bowSlow);

    let speed;
    if (this.fly && shift) speed = 22;
    else if (this.fly) speed = 14;
    else if (this.crouching) speed = 1.6; // sneak/crouch crawl
    else if (this.bowSlow) speed = 1.6; // drawing a bow = crouch speed
    else if (this.sprinting) speed = 7.6;
    else speed = 5.2;

    // Remove last substep's knockback from velocity before movement blending,
    // otherwise the acceleration lerp carries KB forward and it double-counts
    // (launches way too far). KB is re-added fresh below.
    this.vel.x -= (this._lastKbX || 0);
    this.vel.z -= (this._lastKbZ || 0);
    this._lastKbX = 0; this._lastKbZ = 0;

    if (this.onGround || this.fly) {
      // Ground (and fly): accelerate toward the target speed with the
      // previous exponential ramp/friction (reverted from the 1 block/s cap).
      const t = 1 - Math.exp(-(this.fly ? 14 : 9.5) * dt);
      this.vel.x += (wx * speed - this.vel.x) * t;
      this.vel.z += (wz * speed - this.vel.z) * t;
    } else {
      // Air control: you can only change velocity by 0.1 blocks/s per second.
      // Air friction: below 1 block/s speed is halved per second; at/above
      // 1 block/s it is reduced by 0.5 blocks/s per second (smooth slowdown).
      const hs = Math.hypot(this.vel.x, this.vel.z);
      if (hs > 1e-6) {
        const ns = hs < 1 ? hs * Math.pow(0.5, dt) : Math.max(0, hs - 0.5 * dt);
        const sc = ns / hs;
        this.vel.x *= sc;
        this.vel.z *= sc;
      }
      if (len > 1e-6) {
        this.vel.x += wx * 0.1 * dt;
        this.vel.z += wz * 0.1 * dt;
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
      this.vel.y = Math.max(MAX_FALL, this.vel.y - GRAVITY * dt);
      if (space && this.onGround) this.vel.y = JUMP;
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
      const y1 = Math.floor(this.pos.y + PLAYER_HEIGHT);
      const z0 = Math.floor(this.pos.z - PLAYER_HALF);
      const z1 = Math.floor(this.pos.z + PLAYER_HALF);

      let min = Infinity, max = -Infinity, hit = false;
      for (let bx = x0; bx <= x1 && !hit; bx++)
        for (let by = y0; by <= y1 && !hit; by++)
          for (let bz = z0; bz <= z1 && !hit; bz++)
            if (this.world.isSolid(bx, by, bz)) {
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
        const velAxis = this.vel[a];
        if (this.vel[a] > 0) {
          this.pos[a] = min - (a === 'y' ? PLAYER_HEIGHT : PLAYER_HALF) - 0.001;
        } else {
          if (a === 'y') { this.pos.y = max; this.onGround = true; }
          else this.pos[a] = max + PLAYER_HALF + 0.001;
        }
        this.vel[a] = 0;
        // No bouncing/sliding off blocks: hitting a wall (or ceiling)
        // loses ALL momentum — horizontal velocity and knockback cleared.
        // Landing on the ground only stops vertical velocity.
        const landed = a === 'y' && velAxis <= 0;
        if (!landed) {
          this.vel.x = 0;
          this.vel.z = 0;
          this.clearKnockback();
        }
      }
    }

    this.pos.x = Math.max(1, Math.min(WORLD_X - 1, this.pos.x));
    this.pos.z = Math.max(1, Math.min(WORLD_Z - 1, this.pos.z));
    // Allow falling below the world (void death in BedWars/Bridge);
    // only stop the fall far below so the position stays finite.
    this.pos.y = Math.max(-20, this.pos.y);

    const eyeH = (this.crouching && !this.fly) ? 1.27 : EYE_HEIGHT; // crouch lowers the camera
    this.camera.position.set(this.pos.x, this.pos.y + eyeH, this.pos.z);
    this.camera.rotation.set(this.pitch, this.yaw, 0);
  }

  getEyePosition(out) {
    const o = out || new THREE.Vector3();
    const eyeH = (this.crouching && !this.fly) ? 1.27 : EYE_HEIGHT;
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
      y < this.pos.y + PLAYER_HEIGHT && y + 1 > this.pos.y &&
      z < this.pos.z + PLAYER_HALF && z + 1 > this.pos.z - PLAYER_HALF
    );
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    document.removeEventListener('mousemove', this._onMouseMove);
  }
}