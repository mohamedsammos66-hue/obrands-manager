const path = require('path');
const express = require('express');
const { mcpAuthRouter, getOAuthProtectedResourceMetadataUrl } = require('@modelcontextprotocol/sdk/server/auth/router.js');
const { requireBearerAuth } = require('@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js');
const { migrate, db } = require('./db');
const api = require('./api');
const { provider, consentRouter } = require('./oauth');
const { handleMcp } = require('./mcp');

const PORT = Number(process.env.PORT || 3000);
// Public base URL: explicit PUBLIC_URL, or the URL the hosting platform provides.
const PUBLIC_URL = (process.env.PUBLIC_URL
  || process.env.RENDER_EXTERNAL_URL
  || (process.env.RAILWAY_PUBLIC_DOMAIN && `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`)
  || (process.env.FLY_APP_NAME && `https://${process.env.FLY_APP_NAME}.fly.dev`)
  || process.env.URL /* Netlify */
  || `http://localhost:${PORT}`).replace(/\/+$/, '');
const isProd = process.env.NODE_ENV === 'production';
const mcpUrl = new URL(`${PUBLIC_URL}/mcp`);

const app = express();
app.disable('x-powered-by');
if (isProd || process.env.TRUST_PROXY) app.set('trust proxy', 1);

// Real client IP for throttling. Netlify sets x-nf-client-connection-ip; in serverless
// functions there is no socket address, so Express's req.ip can otherwise be undefined.
app.use((req, res, next) => {
  const ip = req.headers['x-nf-client-connection-ip']
    || req.ip
    || String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
    || 'unknown';
  Object.defineProperty(req, 'ip', { value: ip, configurable: true });
  // serverless-http leaves rawHeaders empty; the MCP transport builds its Request from them.
  if (!req.rawHeaders || !req.rawHeaders.length) {
    req.rawHeaders = Object.entries(req.headers).flatMap(([k, v]) => (Array.isArray(v) ? v.flatMap(x => [k, x]) : [k, String(v)]));
  }
  next();
});

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'self' https: http://localhost:* http://127.0.0.1:*; base-uri 'none'");
  if (isProd) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});

if (process.env.LOCAL_NO_LOGIN === '1') {
  const allowed = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
  app.use((req, res, next) => (allowed.has(String(req.headers.host || '').toLowerCase()) ? next() : res.status(403).send('Forbidden')));
}

app.get('/healthz', async (req, res) => {
  try { await db.get('SELECT 1 AS ok'); res.json({ ok: true, db: 'connected' }); } catch { res.status(503).json({ ok: false, db: 'unreachable' }); }
});

// OAuth 2.1 authorization server (metadata, /authorize, /token, /register, /revoke) for the MCP connector.
app.use(mcpAuthRouter({
  provider,
  issuerUrl: new URL(PUBLIC_URL),
  resourceServerUrl: mcpUrl,
  scopesSupported: ['obrands'],
  resourceName: 'O Brands',
}));
app.use('/oauth', consentRouter);

// Remote MCP endpoint (Streamable HTTP, stateless JSON responses).
const bearer = requireBearerAuth({ verifier: provider, resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(mcpUrl) });
app.post('/mcp', bearer, express.json({ limit: '1mb' }), (req, res, next) => handleMcp(req, res).catch(next));
app.all('/mcp', (req, res) => res.status(405).set('Allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' }, id: null }));

app.use('/api', express.json({ limit: '1mb' }), api);

const chartJs = path.join(__dirname, '..', 'node_modules', 'chart.js', 'dist', 'chart.umd.min.js');
app.get('/vendor/chart.umd.js', (req, res) => res.sendFile(chartJs));
app.use(express.static(path.join(__dirname, '..', 'public'), { index: false, maxAge: isProd ? '1h' : 0 }));
app.get(/^\/(?!api|mcp|oauth|\.well-known).*/, (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return;
  res.status(err.status || 500).json({ error: 'Internal server error' });
});

// Runs migrations once per process (or serverless instance) and validates production config.
let readyPromise;
function ready() {
  if (!readyPromise) {
    if (isProd && !PUBLIC_URL.startsWith('https://')) {
      return Promise.reject(new Error('PUBLIC_URL must be an https:// address in production (needed for OAuth / Claude connector).'));
    }
    if (isProd && (process.env.DATABASE_URL || 'file:').startsWith('file:') && !process.env.ALLOW_FILE_DB) {
      console.warn('[warn] Using a local SQLite file in production. Make sure it lives on a persistent volume, or set DATABASE_URL to a Turso database.');
    }
    readyPromise = migrate().catch(e => { readyPromise = null; throw e; });
  }
  return readyPromise;
}

module.exports = { app, ready, PUBLIC_URL, PORT, mcpUrl };
