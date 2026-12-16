// Multiplayer client: WebSocket connection to the relay server, remote
// player avatars (box-body characters with name tags), and sync of player
// positions + block edits. The world itself is generated locally from the
// seed the server assigns, so clients always see identical terrain.
//
// Connecting: main.js passes a URL — either the ?mp= query param override
// or the DEFAULT_WS_URL below (set this to your Render web-service URL,
// e.g. wss://voxelcraft-mp.onrender.com/ws, after deploying the relay).
import * as THREE from 'three';

export const DEFAULT_WS_URL = ''; // e.g. 'wss://your-service.onrender.com/ws'

export function colorForId(id) {
  const c = new THREE.Color();
  c.setHSL(((id * 0.618034) % 1 + 1) % 1, 0.65, 0.55);
  return c;
}

function makeNameSprite(name) {
  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.font = 'bold 30px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 6;
  ctx.strokeStyle = 'rgba(0,0,0,0.85)';
  ctx.strokeText(name, 128, 34);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(name, 128, 34);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.0, 0.5, 1);
  sprite.position.y = 2.3;
  sprite.renderOrder = 10;
  return sprite;
}

function makeAvatar(id, name) {
  const group = new THREE.Group();
  const color = colorForId(id);
  const dark = color.clone().multiplyScalar(0.55);

  const legs = new THREE.Mesh(
    new THREE.BoxGeometry(0.55, 0.75, 0.32),
    new THREE.MeshLambertMaterial({ color: dark })
  );
  legs.position.y = 0.375;

  const torso = new THREE.Mesh(
    new THREE.BoxGeometry(0.62, 0.7, 0.36),
    new THREE.MeshLambertMaterial({ color })
  );
  torso.position.y = 1.1;

  const head = new THREE.Mesh(
    new THREE.BoxGeometry(0.5, 0.5, 0.5),
    new THREE.MeshLambertMaterial({ color: 0xd9a066 })
  );
  head.position.y = 1.7;

  // Visible hitbox: exactly the 0.6 x 1.8 box used for hit detection.
  const hitbox = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(0.6, 1.8, 0.6)),
    new THREE.LineBasicMaterial({ color: 0xff4444, transparent: true, opacity: 0.75 })
  );
  hitbox.position.y = 0.9;

  group.add(legs, torso, head, hitbox, makeNameSprite(name));
  group.position.set(48.5, 30, 48.5);
  return group;
}

export class Multiplayer {
  constructor(scene) {
    this.scene = scene;
    this.ws = null;
    this.id = null;
    this.name = '';
    this.connected = false;
    this.players = new Map(); // id -> {group, target:Vector3|null, yaw}
    this.onRemoteEdit = null; // (x,y,z,id) => void, set by main.js
    this.onDisconnect = null; // () => void
    this.onChat = null;       // (name, text) => void
    this.onRedstate = null;   // (msg) => void, comparator mode sync
    this.onEvent = null;      // (type,data) => void
    this.events = [];         // last 50 events [{type,data}]
  }

  // Connect (with retries while a sleeping free host spins up) and resolve
  // with the server's welcome message: {id, seed, players, edits}.
  async connect(url, name, timeoutMs = 150000, pin = '') {
    this.name = name;
    const deadline = Date.now() + timeoutMs;
    let lastErr = null;
    while (Date.now() < deadline) {
      try {
        // Generous per-attempt window: a sleeping free host holds the
        // connection while it spins up (~1 min), so don't abort early.
        return await this._attempt(url, name, Math.min(45000, deadline - Date.now()), pin);
      } catch (e) {
        if (e && e.denied) throw e; // whitelist/PIN denial: show it, don't retry
        lastErr = e;
        await new Promise((r) => setTimeout(r, 2000)); // server may be waking up
      }
    }
    throw lastErr || new Error('connect timeout');
  }

  _attempt(url, name, timeoutMs, pin = '') {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      this.ws = ws;
      const timer = setTimeout(() => { cleanup(); try { ws.close(); } catch {} reject(new Error('timeout')); }, timeoutMs);
      const cleanup = () => {
        clearTimeout(timer);
        ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
      };
      ws.onerror = () => { cleanup(); reject(new Error('ws error')); };
      ws.onclose = () => { cleanup(); reject(new Error('ws closed')); };
      ws.onopen = () => {
        ws.send(JSON.stringify({ t: 'join', name, pin: pin || '' }));
      };
      ws.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.t === 'welcome') {
          cleanup();
          this.id = msg.id;
          this.connected = true;
          this._attachLiveHandlers(ws);
          resolve(msg);
        } else if (msg.t === 'denied') {
          cleanup();
          const deniedErr = new Error(msg.reason || 'Join denied');
          deniedErr.denied = true;
          reject(deniedErr);
        } else if (msg.t === 'error') {
          cleanup();
          reject(new Error(msg.message || 'server error'));
        }
      };
    });
  }

  _attachLiveHandlers(ws) {
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.t === 'join') {
        this._addPlayer(msg.id, msg.name, null);
      } else if (msg.t === 'pos') {
        const p = this.players.get(msg.id);
        if (p) {
          // Estimate sender velocity (smoothed) for hitbox extrapolation.
          const now = performance.now() / 1000;
          if (p._lastPosT && p.vel && p.target) {
            const dt = now - p._lastPosT;
            if (dt > 0.001 && dt < 1) {
              const ivx = (msg.x - p.target.x) / dt, ivy = (msg.y - p.target.y) / dt, ivz = (msg.z - p.target.z) / dt;
              if (Math.hypot(ivx, ivy, ivz) < 40) {
                p.vel.x += (ivx - p.vel.x) * 0.5;
                p.vel.y += (ivy - p.vel.y) * 0.5;
                p.vel.z += (ivz - p.vel.z) * 0.5;
              }
            }
          }
          p._lastPosT = now;
          p.target.set(msg.x, msg.y, msg.z);
          p.yaw = msg.yaw || 0;
          p.crouch = !!msg.crouch;
        }
      } else if (msg.t === 'edit') {
        this.onRemoteEdit?.(msg.x, msg.y, msg.z, msg.id);
      } else if (msg.t === 'leave') {
        this._removePlayer(msg.id);
      } else if (msg.t === 'chat') {
        this.onChat?.(msg.name, msg.text);
      } else if (msg.t === 'redstate') {
        this.onRedstate?.(msg);
      } else if (msg.t === 'event') {
        this.onEvent?.(msg.type, msg.data);
      }
    };
    ws.onclose = () => {
      const wasConnected = this.connected;
      this.connected = false;
      this.ws = null;
      if (wasConnected) this.onDisconnect?.();
    };
    ws.onerror = () => { try { ws.close(); } catch {} };
  }

  _addPlayer(id, name, pos) {
    if (this.players.has(id)) return;
    const group = makeAvatar(id, name);
    if (pos) group.position.set(pos.x, pos.y, pos.z);
    this.scene.add(group);
    const target = group.position.clone();
    this.players.set(id, { group, target, vel: target.clone().multiplyScalar(0), yaw: pos?.yaw || 0, name: name || `Player${id}` });
  }

  _removePlayer(id) {
    const p = this.players.get(id);
    if (!p) return;
    this.scene.remove(p.group);
    p.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        if (o.material.map) o.material.map.dispose();
        o.material.dispose();
      }
    });
    this.players.delete(id);
  }

  // Existing players from the welcome snapshot (call right after connect).
  adoptPlayers(list) {
    for (const p of list || []) this._addPlayer(p.id, p.name, p.pos);
  }

  sendPos(pos, yaw, pitch, fly, crouch) {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ t: 'pos', x: pos.x, y: pos.y, z: pos.z, yaw, pitch, fly: !!fly, crouch: !!crouch }));
  }

  sendChat(text) {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ t: 'chat', text }));
  }

  sendRedstate(x, y, z, mode) {
    this.sendRedstateKind('compMode', x, y, z, mode);
  }

  sendRedstateKind(kind, x, y, z, mode) {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ t: 'redstate', kind, x, y, z, mode }));
  }

  sendEvent(type, data) {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const msg = { t: 'event', type, data };
    this.ws.send(JSON.stringify(msg));
    // store locally for catch-up
    this.events.push(msg);
    if (this.events.length > 200) this.events.shift();
  }

  sendEdit(x, y, z, id) {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ t: 'edit', x, y, z, id }));
  }

  update(dt) {
    const k = 1 - Math.exp(-18 * dt); // tighter tracking = less perceived hit lag
    for (const p of this.players.values()) {
      p.group.position.lerp(p.target, k);
      p.group.rotation.y = p.yaw;
    }
  }

  close() {
    this.connected = false;
    try { this.ws?.close(); } catch {}
    this.ws = null;
    for (const id of [...this.players.keys()]) this._removePlayer(id);
  }
}
