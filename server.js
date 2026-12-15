/*
 * Сервер «Манускрипта»: локальное хранилище + облачная синхронизация (VPS / LAN).
 *
 * Запуск:
 *   node server.js                       — сервер на 0.0.0.0:4123, данные в ./data
 *   MASHINKA_HOST=127.0.0.1 ...          — только локально (для ПК-приложения)
 *   PORT=8080 MASHINKA_TOKEN=XXXX-XXXX MASHINKA_DATA_DIR=/data node server.js
 *
 * Несколько пользователей:
 *   MASHINKA_ADMIN_TOKEN=<секрет администратора> — включает /api/admin/users
 *   MASHINKA_TOKEN=<код основного пользователя>  — по-прежнему работает (его данные в data/projects.json)
 *   новые пользователи создаются через админ-API, у каждого свой код
 *   и своя папка data/users/<id>/projects.json
 *
 * Открыть в браузере: http://127.0.0.1:4123/
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const ROOT = __dirname;
const DATA_DIR = process.env.MASHINKA_DATA_DIR ? path.resolve(process.env.MASHINKA_DATA_DIR) : path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'projects.json');
const TOKEN_FILE = path.join(DATA_DIR, 'sync-token.txt');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const USERS_DIR = path.join(DATA_DIR, 'users');
const ADMIN_TOKEN = String(process.env.MASHINKA_ADMIN_TOKEN || '').trim();
const PORT = Number(process.env.PORT || process.env.MASHINKA_PORT) || 4123;
const HOST = process.env.MASHINKA_HOST || '0.0.0.0';
const MAX_BODY = 40 * 1024 * 1024;
const SERVER_STARTED_AT = Date.now();
const syncActivity = new Map(); // id пользователя (или 'legacy') -> время последней синхронизации

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wav': 'audio/wav',
};

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Mashinka-Token, X-Mashinka-Admin',
    'Access-Control-Max-Age': '86400',
  };
}

function send(res, status, body, headers) {
  const h = Object.assign(corsHeaders(), { 'Cache-Control': 'no-store' }, headers || {});
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
  h['Content-Length'] = buf.length;
  res.writeHead(status, h);
  res.end(buf);
}

function sendJson(res, status, obj) {
  send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8' });
}

function ensureDataDir() {
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (e) {}
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''), 'utf8');
  const y = Buffer.from(String(b || ''), 'utf8');
  if (x.length !== y.length) return false;
  try { return crypto.timingSafeEqual(x, y); } catch (e) { return false; }
}

function getToken() {
  if (process.env.MASHINKA_TOKEN && process.env.MASHINKA_TOKEN.trim()) return process.env.MASHINKA_TOKEN.trim();
  try {
    const t = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
    if (t) return t;
  } catch (e) {}
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let raw = '';
  const bytes = crypto.randomBytes(8);
  for (let i = 0; i < 8; i++) raw += alphabet[bytes[i] % alphabet.length];
  const token = raw.slice(0, 4) + '-' + raw.slice(4);
  ensureDataDir();
  try { fs.writeFileSync(TOKEN_FILE, token, 'utf8'); } catch (e) {}
  return token;
}

function existingLegacyToken() {
  if (process.env.MASHINKA_TOKEN && process.env.MASHINKA_TOKEN.trim()) return process.env.MASHINKA_TOKEN.trim();
  try {
    const t = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
    if (t) return t;
  } catch (e) {}
  return '';
}

/* ============================================================
   ПОЛЬЗОВАТЕЛИ (мультипользовательский режим)
   ============================================================ */

function readUsers() {
  try {
    const txt = fs.readFileSync(USERS_FILE, 'utf8');
    if (!txt.trim()) return [];
    const parsed = JSON.parse(txt);
    if (Array.isArray(parsed)) return parsed.filter((u) => u && typeof u.id === 'string' && typeof u.token === 'string');
    if (parsed && Array.isArray(parsed.users)) {
      return parsed.users.filter((u) => u && typeof u.id === 'string' && typeof u.token === 'string');
    }
  } catch (e) {}
  return [];
}

function writeUsers(users) {
  ensureDataDir();
  const tmp = USERS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, users: users || [] }), 'utf8');
  fs.renameSync(tmp, USERS_FILE);
}

function userDataFile(id) {
  return path.join(USERS_DIR, id, 'projects.json');
}

function settingsFileFor(target) {
  return path.join(path.dirname(target.file), 'settings.json');
}

function readAppSettings(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (e) {
    return {};
  }
}

function writeAppSettings(file, data) {
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); } catch (e) {}
  const out = {};
  if (typeof data.theme === 'string') out.theme = data.theme.slice(0, 40);
  if (data.lang === 'ru' || data.lang === 'en') out.lang = data.lang;
  if (data.light && typeof data.light === 'object') {
    out.light = {
      mode: ['off', 'day', 'lamp', 'night'].includes(data.light.mode) ? data.light.mode : 'off',
      intensity: Math.max(0.1, Math.min(1, Number(data.light.intensity) || 0.7)),
    };
  }
  if (typeof data.sound === 'boolean') out.sound = data.sound;
  if (typeof data.railCollapsed === 'boolean') out.railCollapsed = data.railCollapsed;
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(out), 'utf8');
  fs.renameSync(tmp, file);
}

function generateUniqueCode(users) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const taken = new Set(users.map((u) => u.token));
  const legacy = existingLegacyToken();
  if (legacy) taken.add(legacy);
  for (let attempt = 0; attempt < 50; attempt++) {
    let raw = '';
    const bytes = crypto.randomBytes(8);
    for (let i = 0; i < 8; i++) raw += alphabet[bytes[i] % alphabet.length];
    const code = raw.slice(0, 4) + '-' + raw.slice(4);
    if (!taken.has(code)) return code;
  }
  throw new Error('cannot generate unique code');
}

function createUser(info) {
  const data = info && typeof info === 'object' ? info : {};
  const users = readUsers();
  let id;
  do {
    id = 'u' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
  } while (users.some((u) => u.id === id));
  const user = {
    id,
    token: generateUniqueCode(users),
    name: String(data.name || '').trim().slice(0, 100),
    createdAt: Date.now(),
  };
  users.push(user);
  writeUsers(users);
  try { fs.mkdirSync(path.dirname(userDataFile(id)), { recursive: true }); } catch (e) {}
  return { user, created: true };
}

function publicUser(u) {
  return { id: u.id, token: u.token, name: u.name || '', createdAt: u.createdAt || 0 };
}

function deleteUser(id) {
  const users = readUsers();
  const idx = users.findIndex((u) => u.id === id);
  if (idx === -1) return false;
  const user = users[idx];
  users.splice(idx, 1);
  writeUsers(users);
  try { fs.rmSync(path.join(USERS_DIR, user.id), { recursive: true, force: true }); } catch (e) {}
  syncActivity.delete(user.id);
  return true;
}

function stateSummary(file, key) {
  const st = readState(file);
  let lastModifiedAt = 0;
  try { lastModifiedAt = Math.round(fs.statSync(file).mtimeMs); } catch (e) {}
  return {
    projects: st.projects.length,
    deleted: Object.keys(st.deleted).length,
    lastModifiedAt,
    lastSyncAt: syncActivity.get(key) || 0,
  };
}

function syncStatusReport() {
  const users = readUsers().map((u) => {
    const s = stateSummary(userDataFile(u.id), u.id);
    return {
      id: u.id,
      name: u.name || '',
      createdAt: u.createdAt || 0,
      projects: s.projects,
      deleted: s.deleted,
      lastModifiedAt: s.lastModifiedAt,
      lastSyncAt: s.lastSyncAt,
    };
  });
  const legacy = stateSummary(DATA_FILE, 'legacy');
  const totalProjects = legacy.projects + users.reduce((n, u) => n + u.projects, 0);
  const totalDeleted = legacy.deleted + users.reduce((n, u) => n + u.deleted, 0);
  return {
    ok: true,
    serverTime: Date.now(),
    legacy: legacy,
    users: users,
    totals: {
      // основной пользователь (владелец, MASHINKA_TOKEN) тоже считается пользователем
      users: users.length + 1,
      addedUsers: users.length,
      projects: totalProjects,
      deleted: totalDeleted,
    },
  };
}

/* ============================================================
   СОСТОЯНИЕ ПРОЕКТОВ (у каждого пользователя свой файл)
   ============================================================ */

function sanitizeDeleted(raw) {
  const out = {};
  if (raw && typeof raw === 'object') {
    for (const k of Object.keys(raw)) {
      const v = Number(raw[k]);
      if (typeof k === 'string' && k && isFinite(v) && v > 0) out[k] = v;
    }
  }
  return out;
}

function readState(file) {
  const dataFile = file || DATA_FILE;
  try {
    const txt = fs.readFileSync(dataFile, 'utf8');
    if (!txt.trim()) return { projects: [], deleted: {} };
    const parsed = JSON.parse(txt);
    if (Array.isArray(parsed)) return { projects: parsed, deleted: {} };
    if (parsed && typeof parsed === 'object') {
      return {
        projects: Array.isArray(parsed.projects) ? parsed.projects : [],
        deleted: sanitizeDeleted(parsed.deleted),
      };
    }
  } catch (e) {}
  return { projects: [], deleted: {} };
}

function writeState(state, file) {
  const dataFile = file || DATA_FILE;
  try { fs.mkdirSync(path.dirname(dataFile), { recursive: true }); } catch (e) {}
  const tmp = dataFile + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ version: 2, projects: state.projects || [], deleted: state.deleted || {} }), 'utf8');
  fs.renameSync(tmp, dataFile);
}

function mergeStates(a, b) {
  const map = new Map();
  const deleted = {};
  const addTomb = (id, ts) => {
    ts = Number(ts) || 0;
    if (ts > 0 && (!deleted[id] || ts > deleted[id])) deleted[id] = ts;
  };
  const put = (p) => {
    if (!p || typeof p.id !== 'string') return;
    const cur = map.get(p.id);
    if (!cur || (Number(p.updatedAt) || 0) > (Number(cur.updatedAt) || 0)) map.set(p.id, p);
  };
  for (const p of ((a && a.projects) || [])) put(p);
  for (const p of ((b && b.projects) || [])) put(p);
  for (const k of Object.keys((a && a.deleted) || {})) addTomb(k, a.deleted[k]);
  for (const k of Object.keys((b && b.deleted) || {})) addTomb(k, b.deleted[k]);
  const projects = [];
  for (const [id, p] of map) {
    const u = Number(p.updatedAt) || 0;
    if (deleted[id] && deleted[id] >= u) continue;
    if (deleted[id] && u > deleted[id]) delete deleted[id];
    projects.push(p);
  }
  return { projects, deleted };
}

function clientIp(req) {
  // за обратным прокси (nginx/Caddy) реальный клиент приходит в X-Forwarded-For
  const xff = req.headers['x-forwarded-for'];
  if (xff) return String(xff).split(',')[0].trim();
  return req.socket.remoteAddress || '';
}

function isLoopback(req) {
  const a = clientIp(req);
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

function requestToken(req, u) {
  const h = req.headers['x-mashinka-token'];
  if (h && String(h).trim()) return String(h).trim();
  const t = u.searchParams.get('token');
  return t && String(t).trim() ? String(t).trim() : '';
}

// Возвращает файл данных пользователя по коду доступа (или null, если код неверный).
function resolveSyncTarget(req, u) {
  const token = requestToken(req, u);
  if (token) {
    const legacy = existingLegacyToken();
    if (legacy && safeEqual(token, legacy)) return { kind: 'legacy', file: DATA_FILE };
    const user = readUsers().find((x) => safeEqual(x.token, token));
    if (user) return { kind: 'user', user, file: userDataFile(user.id) };
    return null;
  }
  // локальный запуск ПК-приложения без кода — основной пользователь (как раньше)
  if (isLoopback(req)) return { kind: 'legacy', file: DATA_FILE };
  return null;
}

function isAdmin(req) {
  if (!ADMIN_TOKEN) return false;
  const h = req.headers['x-mashinka-admin'];
  return !!(h && safeEqual(h, ADMIN_TOKEN));
}

function lanIps() {
  const out = [];
  try {
    const ifaces = os.networkInterfaces();
    for (const name of Object.keys(ifaces)) {
      for (const info of ifaces[name] || []) {
        if (info && info.family === 'IPv4' && !info.internal) out.push(info.address);
      }
    }
  } catch (e) {}
  return out;
}

function readBody(req, res, onBody) {
  const chunks = [];
  let size = 0;
  let done = false;
  req.on('data', (chunk) => {
    if (done) return;
    size += chunk.length;
    if (size > MAX_BODY) {
      done = true;
      sendJson(res, 413, { ok: false, error: 'too big' });
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });
  req.on('end', () => {
    if (done) return;
    try {
      const json = JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null');
      onBody(json);
    } catch (e) {
      sendJson(res, 400, { ok: false, error: 'bad json' });
    }
  });
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');

  if (req.method === 'OPTIONS') {
    res.writeHead(204, Object.assign(corsHeaders(), { 'Content-Length': '0' }));
    res.end();
    return;
  }

  if (u.pathname === '/api/health') {
    sendJson(res, 200, { ok: true, service: 'typewriter' });
    return;
  }

  if (u.pathname === '/api/sync-info') {
    if (!isLoopback(req)) { sendJson(res, 403, { ok: false, error: 'loopback only' }); return; }
    sendJson(res, 200, { ok: true, port: PORT, ips: lanIps(), token: existingLegacyToken() || getToken() });
    return;
  }

  /* ---------- админ-API для выдачи кодов новым пользователям ---------- */

  if (u.pathname === '/api/admin/status') {
    if (!isAdmin(req)) { sendJson(res, 401, { ok: false, error: 'admin unauthorized' }); return; }
    if (req.method !== 'GET') { sendJson(res, 405, { ok: false, error: 'method not allowed' }); return; }
    const report = syncStatusReport();
    sendJson(res, 200, {
      ok: true,
      service: 'typewriter',
      version: '1.2',
      startedAt: SERVER_STARTED_AT,
      serverTime: Date.now(),
      uptimeSec: Math.round(process.uptime()),
      multiUser: !!ADMIN_TOKEN,
      node: process.version,
      users: report.totals.users,
      projects: report.totals.projects,
      deleted: report.totals.deleted,
      memoryMB: Math.round(process.memoryUsage().rss / 1048576),
    });
    return;
  }

  if (u.pathname === '/api/admin/sync-status') {
    if (!isAdmin(req)) { sendJson(res, 401, { ok: false, error: 'admin unauthorized' }); return; }
    if (req.method !== 'GET') { sendJson(res, 405, { ok: false, error: 'method not allowed' }); return; }
    sendJson(res, 200, syncStatusReport());
    return;
  }

  if (u.pathname === '/api/admin/users') {
    if (!isAdmin(req)) { sendJson(res, 401, { ok: false, error: 'admin unauthorized' }); return; }
    if (req.method === 'GET') {
      const users = readUsers().map((x) => ({
        id: x.id,
        name: x.name || '',
        createdAt: x.createdAt || 0,
      }));
      sendJson(res, 200, { ok: true, users });
      return;
    }
    if (req.method === 'POST') {
      readBody(req, res, (body) => {
        try {
          if (!body || typeof body !== 'object') { sendJson(res, 400, { ok: false, error: 'bad request' }); return; }
          const result = createUser({ name: body.name });
          sendJson(res, 200, { ok: true, created: result.created, user: publicUser(result.user) });
        } catch (e) {
          sendJson(res, 500, { ok: false, error: String(e.message || e) });
        }
      });
      return;
    }
    sendJson(res, 405, { ok: false, error: 'method not allowed' });
    return;
  }

  if (u.pathname.startsWith('/api/admin/users/')) {
    if (!isAdmin(req)) { sendJson(res, 401, { ok: false, error: 'admin unauthorized' }); return; }
    if (req.method !== 'DELETE') { sendJson(res, 405, { ok: false, error: 'method not allowed' }); return; }
    if (u.searchParams.get('confirm') !== '1') {
      sendJson(res, 400, { ok: false, error: 'confirmation required (?confirm=1)' });
      return;
    }
    const id = decodeURIComponent(u.pathname.slice('/api/admin/users/'.length));
    if (!id) { sendJson(res, 400, { ok: false, error: 'user id required' }); return; }
    if (!deleteUser(id)) { sendJson(res, 404, { ok: false, error: 'user not found' }); return; }
    sendJson(res, 200, { ok: true, deleted: id });
    return;
  }

  if (u.pathname === '/api/settings') {
    const target = resolveSyncTarget(req, u);
    if (!target) { sendJson(res, 401, { ok: false, error: 'unauthorized' }); return; }
    const file = settingsFileFor(target);
    if (req.method === 'GET') {
      sendJson(res, 200, readAppSettings(file));
      return;
    }
    if (req.method === 'POST' || req.method === 'PUT') {
      readBody(req, res, (body) => {
        try {
          if (!body || typeof body !== 'object' || Array.isArray(body)) {
            sendJson(res, 400, { ok: false, error: 'bad settings' });
            return;
          }
          writeAppSettings(file, body);
          sendJson(res, 200, { ok: true });
        } catch (e) {
          sendJson(res, 500, { ok: false, error: String(e.message || e) });
        }
      });
      return;
    }
    sendJson(res, 405, { ok: false, error: 'method not allowed' });
    return;
  }

  if (u.pathname === '/api/sync') {
    const target = resolveSyncTarget(req, u);
    if (!target) { sendJson(res, 401, { ok: false, error: 'unauthorized' }); return; }
    if (req.method === 'GET') {
      sendJson(res, 200, readState(target.file));
      return;
    }
    if (req.method === 'POST') {
      readBody(req, res, (incoming) => {
        try {
          if (!incoming || typeof incoming !== 'object') { sendJson(res, 400, { ok: false, error: 'bad state' }); return; }
          const incomingState = {
            projects: Array.isArray(incoming.projects) ? incoming.projects : [],
            deleted: sanitizeDeleted(incoming.deleted),
          };
          const current = readState(target.file);
          const merged = mergeStates(current, incomingState);
          // не перезаписываем файл, если ничего не изменилось
          const before = JSON.stringify(current);
          const after = JSON.stringify(merged);
          if (before !== after) writeState(merged, target.file);
          syncActivity.set(target.kind === 'user' ? target.user.id : 'legacy', Date.now());
          sendJson(res, 200, merged);
        } catch (e) {
          sendJson(res, 500, { ok: false, error: String(e.message || e) });
        }
      });
      return;
    }
    sendJson(res, 405, { ok: false, error: 'method not allowed' });
    return;
  }

  if (u.pathname === '/api/projects') {
    const target = resolveSyncTarget(req, u);
    if (!target) { sendJson(res, 401, { ok: false, error: 'unauthorized' }); return; }
    if (req.method === 'GET') {
      sendJson(res, 200, readState(target.file).projects);
      return;
    }
    if (req.method === 'PUT' || req.method === 'POST') {
      readBody(req, res, (arr) => {
        if (!Array.isArray(arr)) { sendJson(res, 400, { ok: false, error: 'projects must be an array' }); return; }
        const state = readState(target.file);
        state.projects = arr;
        writeState(state, target.file);
        sendJson(res, 200, { ok: true, count: arr.length });
      });
      return;
    }
    sendJson(res, 405, { ok: false, error: 'method not allowed' });
    return;
  }

  // статика прототипа
  if (req.method === 'GET' || req.method === 'HEAD') {
    let rel = decodeURIComponent(u.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    if (rel === '/data' || rel.startsWith('/data/') ||
        rel.startsWith('/.git') || rel === '/server.js') {
      send(res, 403, 'Forbidden');
      return;
    }
    const file = path.normalize(path.join(ROOT, rel));
    if (!file.startsWith(ROOT + path.sep) && file !== ROOT) {
      send(res, 403, 'Forbidden');
      return;
    }
    fs.readFile(file, (err, data) => {
      if (err) { send(res, 404, 'Not found'); return; }
      const ext = path.extname(file).toLowerCase();
      send(res, 200, data, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    });
    return;
  }

  send(res, 404, 'Not found');
});

server.on('error', (e) => {
  if (e && e.code === 'EADDRINUSE') {
    console.error('Порт ' + PORT + ' уже занят — сервер уже запущен?');
  } else {
    console.error('Ошибка сервера:', e);
  }
  if (require.main === module) process.exitCode = 1;
});

server.listen(PORT, HOST, () => {
  console.log('Манускрипт: http://127.0.0.1:' + PORT + '/  (bind ' + HOST + ':' + PORT + ')');
  console.log('Данные: ' + DATA_DIR);
  const ips = lanIps();
  if (ips.length) console.log('Адрес в сети для планшета: ' + ips.map((ip) => ip + ':' + PORT).join(', '));
  if (!process.env.MASHINKA_TOKEN) console.log('Код синхронизации: ' + getToken());
  if (ADMIN_TOKEN) console.log('Мультипользовательский режим: новые пользователи в ' + USERS_DIR);
});

module.exports = { server, mergeStates, readState, writeState, createUser, deleteUser, readUsers, syncStatusReport };
