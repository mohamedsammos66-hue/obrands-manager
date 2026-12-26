// Single-owner authentication: scrypt password hash, DB-backed sessions,
// HttpOnly cookies and a per-session CSRF token for state-changing requests.
const crypto = require('crypto');
const { db } = require('./db');

const SESSION_COOKIE = 'ob_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days
const isProd = process.env.NODE_ENV === 'production';

const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

function verifyPassword(password, stored) {
  const [alg, saltB64, hashB64] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(expected, actual);
}

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function setSessionCookie(res, token, maxAgeMs) {
  const parts = [`${SESSION_COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${Math.floor(maxAgeMs / 1000)}`];
  if (isProd) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

async function ownerExists() {
  return !!(await db.get('SELECT id FROM owner WHERE id = 1'));
}

async function createSession(res) {
  const token = randomToken();
  const csrf = randomToken(24);
  await db.run('INSERT INTO sessions (token_hash, csrf, expires_at) VALUES (?, ?, ?)', [sha256(token), csrf, Date.now() + SESSION_TTL_MS]);
  await db.run('DELETE FROM sessions WHERE expires_at < ?', [Date.now()]);
  setSessionCookie(res, token, SESSION_TTL_MS);
  return csrf;
}

async function getSession(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token) return null;
  const s = await db.get('SELECT token_hash, csrf, expires_at FROM sessions WHERE token_hash = ?', [sha256(token)]);
  if (!s || s.expires_at < Date.now()) return null;
  return s;
}

async function destroySession(req, res) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (token) await db.run('DELETE FROM sessions WHERE token_hash = ?', [sha256(token)]);
  setSessionCookie(res, '', 0);
}

// Login throttle stored in the database so it holds across serverless instances:
// 10 failed attempts per IP per 15 minutes.
const WINDOW_MS = 15 * 60 * 1000;
async function loginThrottled(ip) {
  const f = await db.get('SELECT first_at, count FROM login_failures WHERE ip = ?', [ip]);
  if (!f) return false;
  if (Date.now() - f.first_at > WINDOW_MS) { await db.run('DELETE FROM login_failures WHERE ip = ?', [ip]); return false; }
  return f.count >= 10;
}
async function recordFailure(ip) {
  const now = Date.now();
  await db.run(`INSERT INTO login_failures (ip, first_at, count) VALUES (?, ?, 1)
    ON CONFLICT(ip) DO UPDATE SET count = CASE WHEN ? - first_at > ? THEN 1 ELSE count + 1 END,
      first_at = CASE WHEN ? - first_at > ? THEN ? ELSE first_at END`, [ip, now, now, WINDOW_MS, now, WINDOW_MS, now]);
  await db.run('DELETE FROM login_failures WHERE first_at < ?', [now - WINDOW_MS]);
}
async function clearFailures(ip) { await db.run('DELETE FROM login_failures WHERE ip = ?', [ip]); }

// Local no-login mode (LOCAL_NO_LOGIN=1): for a single owner on their own computer.
// The server then listens on 127.0.0.1 only and rejects foreign Host headers (see app.js);
// a per-process CSRF token still blocks cross-site requests from other web pages.
const LOCAL_MODE = process.env.LOCAL_NO_LOGIN === '1';
const LOCAL_SESSION = LOCAL_MODE ? { csrf: randomToken(24), local: true } : null;

function requireAuth(req, res, next) {
  (LOCAL_MODE ? Promise.resolve(LOCAL_SESSION) : getSession(req)).then(s => {
    if (!s) return res.status(401).json({ error: 'Not signed in' });
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const header = req.get('x-csrf-token') || '';
      const a = Buffer.from(header), b = Buffer.from(s.csrf);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(403).json({ error: 'Invalid CSRF token' });
    }
    req.session = s;
    next();
  }).catch(next);
}

module.exports = {
  LOCAL_MODE, LOCAL_SESSION,
  sha256, randomToken, hashPassword, verifyPassword, ownerExists, createSession, getSession, destroySession,
  requireAuth, loginThrottled, recordFailure, clearFailures,
};
