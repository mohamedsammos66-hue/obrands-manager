// OAuth 2.1 authorization server for the remote MCP endpoint (used by Claude custom connectors).
// Supports dynamic client registration, PKCE (S256), refresh-token rotation and revocation.
// Approval always requires the owner's email + password on the consent page.
const express = require('express');
const crypto = require('crypto');
const { db } = require('./db');
const auth = require('./auth');

const ACCESS_TTL = 60 * 60;            // 1 hour
const REFRESH_TTL = 60 * 60 * 24 * 30; // 30 days
const CODE_TTL = 5 * 60;               // 5 minutes
const PENDING_TTL = 10 * 60;           // 10 minutes
const now = () => Math.floor(Date.now() / 1000);

const clientsStore = {
  async getClient(clientId) {
    const row = await db.get('SELECT data FROM oauth_clients WHERE client_id = ?', [clientId]);
    return row ? JSON.parse(row.data) : undefined;
  },
  async registerClient(client) {
    const full = { ...client, client_id: crypto.randomUUID(), client_id_issued_at: now() };
    await db.run('INSERT INTO oauth_clients (client_id, data) VALUES (?, ?)', [full.client_id, JSON.stringify(full)]);
    return full;
  },
};

async function issueTokens(clientId, scopes, resource) {
  const access = auth.randomToken(32), refresh = auth.randomToken(32);
  const scopeStr = (scopes || []).join(' ');
  await db.run('INSERT INTO oauth_tokens (token_hash, kind, client_id, scopes, resource, expires_at) VALUES (?, ?, ?, ?, ?, ?)', [auth.sha256(access), 'access', clientId, scopeStr, resource || null, now() + ACCESS_TTL]);
  await db.run('INSERT INTO oauth_tokens (token_hash, kind, client_id, scopes, resource, expires_at) VALUES (?, ?, ?, ?, ?, ?)', [auth.sha256(refresh), 'refresh', clientId, scopeStr, resource || null, now() + REFRESH_TTL]);
  await db.run('DELETE FROM oauth_tokens WHERE expires_at < ?', [now()]);
  return { access_token: access, token_type: 'bearer', expires_in: ACCESS_TTL, refresh_token: refresh, scope: scopeStr || undefined };
}

const { InvalidGrantError: InvalidGrant, InvalidTokenError } = require('@modelcontextprotocol/sdk/server/auth/errors.js');

const provider = {
  clientsStore,

  async authorize(client, params, res) {
    const id = auth.randomToken(18);
    await db.run('DELETE FROM oauth_pending WHERE expires_at < ?', [now()]);
    await db.run('INSERT INTO oauth_pending (id, client_id, params, expires_at) VALUES (?, ?, ?, ?)', [
      id, client.client_id,
      JSON.stringify({ state: params.state, scopes: params.scopes || [], codeChallenge: params.codeChallenge, redirectUri: params.redirectUri, resource: params.resource ? params.resource.href : null }),
      now() + PENDING_TTL,
    ]);
    res.redirect(302, `/oauth/consent?request=${encodeURIComponent(id)}`);
  },

  async challengeForAuthorizationCode(client, code) {
    const row = await db.get('SELECT code_challenge, client_id FROM oauth_codes WHERE code_hash = ?', [auth.sha256(code)]);
    if (!row || row.client_id !== client.client_id) throw new InvalidGrant('Invalid authorization code');
    return row.code_challenge;
  },

  async exchangeAuthorizationCode(client, code, _verifier, redirectUri) {
    const hash = auth.sha256(code);
    const row = await db.get('SELECT * FROM oauth_codes WHERE code_hash = ?', [hash]);
    await db.run('DELETE FROM oauth_codes WHERE code_hash = ?', [hash]); // single use
    if (!row || row.client_id !== client.client_id) throw new InvalidGrant('Invalid authorization code');
    if (row.expires_at < now()) throw new InvalidGrant('Authorization code expired');
    if (redirectUri && redirectUri !== row.redirect_uri) throw new InvalidGrant('redirect_uri mismatch');
    return issueTokens(client.client_id, row.scopes ? row.scopes.split(' ').filter(Boolean) : [], row.resource);
  },

  async exchangeRefreshToken(client, refreshToken) {
    const hash = auth.sha256(refreshToken);
    const row = await db.get("SELECT * FROM oauth_tokens WHERE token_hash = ? AND kind = 'refresh'", [hash]);
    if (!row || row.client_id !== client.client_id || row.expires_at < now()) throw new InvalidGrant('Invalid refresh token');
    await db.run('DELETE FROM oauth_tokens WHERE token_hash = ?', [hash]); // rotation
    return issueTokens(client.client_id, row.scopes ? row.scopes.split(' ').filter(Boolean) : [], row.resource);
  },

  async verifyAccessToken(token) {
    const row = await db.get("SELECT * FROM oauth_tokens WHERE token_hash = ? AND kind = 'access'", [auth.sha256(token)]);
    if (!row || row.expires_at < now()) {
      throw new InvalidTokenError('Invalid or expired access token');
    }
    return {
      token, clientId: row.client_id, scopes: row.scopes ? row.scopes.split(' ').filter(Boolean) : [],
      expiresAt: row.expires_at, resource: row.resource ? new URL(row.resource) : undefined,
    };
  },

  async revokeToken(client, request) {
    await db.run('DELETE FROM oauth_tokens WHERE token_hash = ? AND client_id = ?', [auth.sha256(request.token), client.client_id]);
  },
};

// ---------- consent page ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function page(body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Authorize access · O Brands</title><link rel="stylesheet" href="/styles.css"></head>
<body class="auth-body"><main class="auth-card">${body}</main></body></html>`;
}

const consentRouter = express.Router();
consentRouter.use(express.urlencoded({ extended: false, limit: '10kb' }));

async function loadPending(id) {
  const row = id && await db.get('SELECT * FROM oauth_pending WHERE id = ?', [String(id)]);
  if (!row || row.expires_at < now()) return null;
  const client = await clientsStore.getClient(row.client_id);
  return client ? { row, client, params: JSON.parse(row.params) } : null;
}

function consentForm(p, requestId, error) {
  const host = (() => { try { return new URL(p.params.redirectUri).host; } catch { return p.params.redirectUri; } })();
  return page(`
    <div class="brand-mark">O</div>
    <h1>Connect to O Brands</h1>
    <p class="muted"><strong>${esc(p.client.client_name || 'An application')}</strong> wants full access to your O Brands business data
      (read reports and record products, sales, purchases, expenses and events). After approving you'll be sent to <strong>${esc(host)}</strong>.</p>
    ${error ? `<div class="alert error">${esc(error)}</div>` : ''}
    <form method="post" action="/oauth/consent" class="stack">
      <input type="hidden" name="request" value="${esc(requestId)}">
      <label>Owner email<input name="email" type="email" autocomplete="username" required></label>
      <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
      <div class="row gap">
        <button class="btn primary" name="decision" value="approve" type="submit">Approve</button>
        <button class="btn" name="decision" value="deny" type="submit" formnovalidate>Deny</button>
      </div>
    </form>
    <p class="muted small">You can revoke this connection any time under Settings → Claude connection.</p>`);
}

consentRouter.get('/consent', async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    if (!(await auth.ownerExists())) return res.status(400).send(page('<h1>Setup required</h1><p>Create the owner account in the O Brands app first.</p>'));
    const p = await loadPending(req.query.request);
    if (!p) return res.status(400).send(page('<h1>Request expired</h1><p>Start the connection again from Claude.</p>'));
    res.send(consentForm(p, req.query.request));
  } catch (e) { next(e); }
});

function redirectWith(uri, params) {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) u.searchParams.set(k, v);
  return u.href;
}

consentRouter.post('/consent', async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const p = await loadPending(req.body.request);
    if (!p) return res.status(400).send(page('<h1>Request expired</h1><p>Start the connection again from Claude.</p>'));
    if (req.body.decision !== 'approve') {
      await db.run('DELETE FROM oauth_pending WHERE id = ?', [p.row.id]);
      return res.redirect(302, redirectWith(p.params.redirectUri, { error: 'access_denied', state: p.params.state }));
    }
    const ip = req.ip;
    if (await auth.loginThrottled(ip)) return res.status(429).send(consentForm(p, p.row.id, 'Too many failed attempts. Try again in 15 minutes.'));
    const owner = await db.get('SELECT email, password_hash FROM owner WHERE id = 1');
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!owner || owner.email !== email || !auth.verifyPassword(String(req.body.password || ''), owner.password_hash)) {
      await auth.recordFailure(ip);
      return res.status(401).send(consentForm(p, p.row.id, 'Incorrect email or password.'));
    }
    await auth.clearFailures(ip);
    const code = auth.randomToken(32);
    await db.run('INSERT INTO oauth_codes (code_hash, client_id, code_challenge, redirect_uri, scopes, resource, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [auth.sha256(code), p.client.client_id, p.params.codeChallenge, p.params.redirectUri, p.params.scopes.join(' '), p.params.resource, now() + CODE_TTL]);
    await db.run('DELETE FROM oauth_pending WHERE id = ?', [p.row.id]);
    res.redirect(302, redirectWith(p.params.redirectUri, { code, state: p.params.state }));
  } catch (e) { next(e); }
});

module.exports = { provider, consentRouter };
