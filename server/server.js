// Voxelcraft multiplayer relay — tiny WebSocket server.
// Holds: the shared world seed, player positions/names, and block edits
// (so late joiners catch up). Terrain itself is generated identically on
// every client from the seed, so the server stays feather-light — perfect
// for Render's free tier (512 MB RAM). Runs on plain Node + `ws`.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const MAX_PLAYERS = 20;
const MAX_EDITS = 20000;

const SEED = process.env.SEED && /^-?\d+$/.test(process.env.SEED)
  ? parseInt(process.env.SEED, 10)
  : (Math.random() * 0xffffffff) | 0;

// Room settings: whitelist + join PIN (whitelist.json beside server.js,
// or VOXELCRAFT_SETTINGS_FILE). The PIN code itself never leaves the server.
const SETTINGS_FILE = process.env.VOXELCRAFT_SETTINGS_FILE || path.join(__dirname, 'whitelist.json');
const DEFAULT_WHITELIST = ['getcookedlilboi', 'swiftguy2000', 'd.w.', 'badoopsssssssssssam', 'harryboi'];
let settings = { whitelistEnabled: false, whitelist: [...DEFAULT_WHITELIST], pinEnabled: false, pinCode: '0000' };
function normalizeName(n) { return String(n || '').trim().toLowerCase(); }
function loadSettings() {
  try {
    const data = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    const wl = Array.isArray(data.whitelist) ? data.whitelist.map(normalizeName).filter(Boolean) : [];
    settings = {
      whitelistEnabled: !!data.whitelistEnabled,
      whitelist: [...new Set(wl)],
      pinEnabled: !!data.pinEnabled,
      pinCode: String(data.pinCode || '0000').slice(0, 32) || '0000',
    };
  } catch { /* defaults */ }
}
function saveSettings() {
  try { fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2)); } catch {}
}
loadSettings();

let nextId = 1;
const players = new Map(); // ws -> {id, name, pos|null}
const edits = new Map();   // "x,y,z" -> {x,y,z,id} (insertion order = FIFO cap)
const chatHistory = [];    // last 50 chat messages for late joiners
const events = [];         // last 50 events [{type,data}]
const redstates = new Map(); // "compMode:x,y,z" -> {t,kind,x,y,z,mode}

const server = http.createServer((req, res) => {
  // The game page (different origin, esp. on Render) polls /status.json —
  // without CORS the browser blocks it and the PIN field/room panel never show.
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.url === '/status.json') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      whitelistEnabled: settings.whitelistEnabled,
      pinEnabled: settings.pinEnabled,
      playerCount: players.size,
      players: [...players.values()].map((p) => p.name),
    })); // booleans/names only — never the PIN code
    return;
  }
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Voxelcraft multiplayer relay. Connect via WebSocket at /ws\n');
});

const wss = new WebSocketServer({ server, path: '/ws' });

function send(ws, obj) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj));
}
function broadcast(obj, except = null) {
  for (const [ws] of players) if (ws !== except) send(ws, obj);
}
const finite = (v) => typeof v === 'number' && Number.isFinite(v);

// Slash commands are handled HERE and never broadcast as chat. Feedback is
// private to the sender and shown ONLY when the command worked — every
// failure (wrong password, not admin, bad usage, unknown) is total silence.
function syschat(ws, text) {
  send(ws, { t: 'chat', id: 0, name: 'SERVER', admin: false, text });
}
function handleCommand(ws, me, text) {
  const parts = text.slice(1).split(/\s+/).filter(Boolean);
  const cmd = (parts[0] || '').toLowerCase();
  const args = parts.slice(1);
  if (cmd === 'admin') {
    if (me._adminName && args[0] === '5038') {
      me.admin = true;
      syschat(ws, '🔑 Admin unlocked');
    }
    return; // silent on failure
  }
  if (cmd === 'help') {
    if (!me.admin) return; // silent
    syschat(ws, 'Admin commands:\n/admin 5038 — unlock admin (join name must be CHRISadmin)\n/whitelist — list members; on|off|add <name>|remove <name>\n/pin on|off|set <code> — room PIN gate\n/help — this list');
    return;
  }
  if (cmd === 'whitelist' && !args.length) {
    if (!me.admin) return; // silent
    const wl = settings.whitelist;
    syschat(ws, `📋 Whitelist ${settings.whitelistEnabled ? 'ON' : 'OFF'} — ${wl.length} player(s): ` + (wl.length ? wl.join(', ') : 'nobody yet (admin: /whitelist add <name>)'));
    return;
  }
  if (cmd === 'whitelist') {
    if (!me.admin) return; // silent
    const sub = args[0].toLowerCase();
    if (sub === 'on') {
      settings.whitelistEnabled = true; saveSettings();
      syschat(ws, '🔒 Whitelist ON (only listed players can join)');
    } else if (sub === 'off') {
      settings.whitelistEnabled = false; saveSettings();
      syschat(ws, '🔓 Whitelist OFF');
    } else if ((sub === 'add' || sub === 'remove') && args.length > 1) {
      const typed = args.slice(1).join(' ');
      const key = normalizeName(typed);
      const present = settings.whitelist.includes(key);
      if (sub === 'add' && !present) {
        settings.whitelist.push(key); saveSettings();
        syschat(ws, `✅ ${typed} added`);
      } else if (sub === 'remove' && present) {
        settings.whitelist = settings.whitelist.filter((w) => w !== key); saveSettings();
        syschat(ws, `✅ ${typed} removed`);
      } // duplicate add / remove-missing: silent (didn't work)
    } // bad usage: silent
    return;
  }
  if (cmd === 'pin') {
    if (!me.admin) return; // silent
    const sub = args[0] ? args[0].toLowerCase() : '';
    if (sub === 'on') {
      settings.pinEnabled = true; saveSettings();
      syschat(ws, '🔒 Room PIN ON');
    } else if (sub === 'off') {
      settings.pinEnabled = false; saveSettings();
      syschat(ws, '🔓 Room PIN OFF');
    } else if (sub === 'set') {
      const code = (args[1] || '').trim();
      if (code.length >= 1 && code.length <= 32) {
        settings.pinCode = code; saveSettings();
        syschat(ws, '✅ Room PIN updated'); // code itself never echoed
      } // bad code: silent
    } // bad usage: silent
    return;
  }
  // Unknown command: silent.
}

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data.toString()); } catch { return; }

    if (msg.t === 'join') {
      if (players.has(ws)) return;
      if (players.size >= MAX_PLAYERS) {
        send(ws, { t: 'error', message: 'Server is full' });
        ws.close();
        return;
      }
      const name = String(msg.name || '').trim().slice(0, 24) || `Player${nextId}`;
      // Join gates, denied BEFORE any player is created. The admin name
      // (CHRISadmin) bypasses both gates so you can never lock yourself out.
      const isAdminName = normalizeName(name) === 'chrisadmin';
      if (!isAdminName) {
        if (settings.pinEnabled && String(msg.pin || '') !== settings.pinCode) {
          send(ws, { t: 'denied', reason: '🔒 Wrong PIN — ask the host for the room PIN' });
          ws.close();
          return;
        }
        if (settings.whitelistEnabled && !settings.whitelist.includes(normalizeName(name))) {
          send(ws, { t: 'denied', reason: '🔒 Whitelist only' });
          ws.close();
          return;
        }
      }
      const id = nextId++;
      players.set(ws, { id, name, pos: null, admin: false, _adminName: isAdminName });
      send(ws, {
        t: 'welcome', id, seed: SEED,
        players: [...players.entries()]
          .filter(([other]) => other !== ws)
          .map(([, p]) => ({ id: p.id, name: p.name, pos: p.pos })),
        edits: [...edits.values()],
        chats: chatHistory,
        events: [...events],
        arenaShift: events.filter((ev) => ev.type === 'shift').length,
        redstates: [...redstates.values()],
      });
      broadcast({ t: 'join', id, name }, ws);
      console.log(`[join] #${id} ${name} (players online: ${players.size})`);
      return;
    }

    const me = players.get(ws);
    if (!me) return; // must join first

    if (msg.t === 'chat') {
      const text = String(msg.text || '').trim().slice(0, 256);
      if (!text) return;
      if (text.startsWith('/')) { handleCommand(ws, me, text); return; } // commands never broadcast
      const m = { t: 'chat', id: me.id, name: me.name, text };
      chatHistory.push(m);
      if (chatHistory.length > 50) chatHistory.shift();
      broadcast(m, ws); // sender echoes locally in its own client
    } else if (msg.t === 'redstate') {
      const { kind, x, y, z, mode } = msg;
      if (!['compMode', 'repDelay', 'dayInv'].includes(kind)) return;
      if (![x, y, z].every(Number.isInteger)) return;
      const modeOk = kind === 'repDelay' ? (mode >= 1 && mode <= 4) : (mode === 0 || mode === 1);
      if (!modeOk) return;
      if (x < 0 || x > 159 || z < 0 || z > 159 || y < 0 || y > 63) return;
      const rec = { t: 'redstate', kind, x, y, z, mode };
      redstates.set(`${kind}:${x},${y},${z}`, rec);
      broadcast(rec, ws);
    } else if (msg.t === 'event') {
      const { type, data } = msg;
      if (typeof type !== 'string' || type.length > 32) return;
      if (data && typeof data !== 'object') return;
      const ev = { t: 'event', type, data };
      events.push(ev);
      if (events.length > 200) events.shift();
      broadcast(ev, ws);
    } else if (msg.t === 'pos') {
      const { x, y, z, yaw, pitch } = msg;
      if (![x, y, z, yaw, pitch].every(finite)) return;
      if (Math.abs(x) > 200 || Math.abs(y) > 200 || Math.abs(z) > 200) return;
      me.pos = { x, y, z, yaw, pitch: pitch || 0, fly: !!msg.fly, crouch: !!msg.crouch };
      broadcast({ t: 'pos', id: me.id, ...me.pos }, ws);
    } else if (msg.t === 'edit') {
      const { x, y, z, id } = msg;
      if (![x, y, z, id].every(Number.isInteger)) return;
      if (id < 0 || id > 255 || x < 0 || x > 159 || z < 0 || z > 159 || y < 0 || y > 79) return; // world height 80
      const key = `${x},${y},${z}`;
      edits.delete(key); // re-insert to refresh FIFO order
      edits.set(key, { x, y, z, id });
      if (edits.size > MAX_EDITS) edits.delete(edits.keys().next().value);
      broadcast({ t: 'edit', x, y, z, id, from: me.id }, ws);
    }
  });

  ws.on('close', () => {
    const me = players.get(ws);
    if (!me) return;
    players.delete(ws);
    broadcast({ t: 'leave', id: me.id });
    console.log(`[leave] #${me.id} ${me.name} (players online: ${players.size})`);
  });
});

// Drop dead connections (also keeps the socket layer healthy behind proxies).
const pingTimer = setInterval(() => {
  for (const [ws] of players) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);

process.on('SIGTERM', () => { clearInterval(pingTimer); process.exit(0); });

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Voxelcraft relay listening on port ${PORT} (seed ${SEED})`);
});
