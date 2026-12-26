// REST API for the web dashboard. Every route except /auth/* requires the owner session.
const express = require('express');
const crypto = require('crypto');
const S = require('./services');
const auth = require('./auth');
const { db } = require('./db');

const router = express.Router();
const isProd = process.env.NODE_ENV === 'production';

// Reject non-JSON bodies on writes: blocks cross-site HTML form posts.
router.use((req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && req.headers['content-length'] !== '0' && req.body !== undefined && !req.is('application/json')) {
    return res.status(415).json({ error: 'Content-Type must be application/json' });
  }
  next();
});

const h = fn => (req, res, next) => Promise.resolve(fn(req, res)).then(out => { if (!res.headersSent) res.json(out); }).catch(next);

// ---------- auth ----------
router.get('/auth/status', h(async req => {
  if (auth.LOCAL_MODE) {
    return { setup_needed: false, setup_token_required: false, authenticated: true, local_mode: true, csrf: auth.LOCAL_SESSION.csrf, business_name: (await S.getSettings()).business_name };
  }
  const s = await auth.getSession(req);
  return {
    setup_needed: !(await auth.ownerExists()),
    setup_token_required: !!process.env.SETUP_TOKEN || isProd,
    authenticated: !!s,
    csrf: s ? s.csrf : null,
    business_name: (await S.getSettings()).business_name,
  };
}));

function validCredentials(email, password) {
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new S.AppError('Enter a valid email address');
  if (!password || password.length < 10) throw new S.AppError('Password must be at least 10 characters');
}

router.post('/auth/setup', h(async (req, res) => {
  if (await auth.ownerExists()) throw new S.AppError('Owner account already exists', 409);
  // In production the first-run setup must be unlocked with SETUP_TOKEN so a stranger can't claim the system.
  const expected = process.env.SETUP_TOKEN;
  if (isProd && !expected) throw new S.AppError('Setup is locked. Set the SETUP_TOKEN environment variable on the server, then retry.', 403);
  if (expected) {
    const a = Buffer.from(String(req.body.setup_token || '')), b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new S.AppError('Invalid setup token', 403);
  }
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  validCredentials(email, password);
  try {
    await db.run('INSERT INTO owner (id, email, password_hash) VALUES (1, ?, ?)', [email, auth.hashPassword(password)]);
  } catch {
    throw new S.AppError('Owner account already exists', 409);
  }
  if (req.body.business_name) await S.updateSettings({ business_name: req.body.business_name });
  return { ok: true, csrf: await auth.createSession(res) };
}));

router.post('/auth/login', h(async (req, res) => {
  const ip = req.ip;
  if (await auth.loginThrottled(ip)) throw new S.AppError('Too many failed attempts. Try again in 15 minutes.', 429);
  const owner = await db.get('SELECT email, password_hash FROM owner WHERE id = 1');
  const email = String(req.body.email || '').trim().toLowerCase();
  const ok = owner && owner.email === email && auth.verifyPassword(String(req.body.password || ''), owner.password_hash);
  if (!ok) { await auth.recordFailure(ip); throw new S.AppError('Incorrect email or password', 401); }
  await auth.clearFailures(ip);
  return { ok: true, csrf: await auth.createSession(res) };
}));

router.post('/auth/logout', h(async (req, res) => { await auth.destroySession(req, res); return { ok: true }; }));

// Everything below requires the owner.
router.use(auth.requireAuth);

router.post('/auth/password', h(async (req, res) => {
  const owner = await db.get('SELECT password_hash FROM owner WHERE id = 1');
  if (!auth.verifyPassword(String(req.body.current_password || ''), owner.password_hash)) throw new S.AppError('Current password is incorrect', 403);
  const next = String(req.body.new_password || '');
  if (next.length < 10) throw new S.AppError('New password must be at least 10 characters');
  await db.run('UPDATE owner SET password_hash = ? WHERE id = 1', [auth.hashPassword(next)]);
  await db.run('DELETE FROM sessions');
  // Revoke Claude/MCP tokens too so a password change fully resets access.
  await db.run('DELETE FROM oauth_tokens');
  return { ok: true, csrf: await auth.createSession(res) };
}));

router.get('/me', h(async () => db.get('SELECT email, created_at FROM owner WHERE id = 1')));

// ---------- settings ----------
router.get('/settings', h(async () => ({ ...(await S.getSettings()), expense_categories: S.EXPENSE_CATEGORIES })));
router.put('/settings', h(async req => S.updateSettings(req.body)));
router.get('/currencies', h(async () => S.listCurrencies()));
router.post('/currencies', h(async req => S.upsertCurrency(req.body)));
router.delete('/currencies/:code', h(async req => S.deleteCurrency(req.params.code)));

// MCP connections (OAuth clients that hold live tokens)
router.get('/connections', h(async () => db.all(`SELECT c.client_id, json_extract(c.data, '$.client_name') AS client_name, c.created_at,
    (SELECT COUNT(*) FROM oauth_tokens t WHERE t.client_id = c.client_id AND t.expires_at > ?) AS active_tokens
  FROM oauth_clients c ORDER BY c.created_at DESC`, [Math.floor(Date.now() / 1000)])));
router.delete('/connections/:id', h(async req => {
  await db.run('DELETE FROM oauth_tokens WHERE client_id = ?', [req.params.id]);
  await db.run('DELETE FROM oauth_codes WHERE client_id = ?', [req.params.id]);
  await db.run('DELETE FROM oauth_clients WHERE client_id = ?', [req.params.id]);
  return { revoked: req.params.id };
}));

// ---------- lookups ----------
for (const table of ['brands', 'sizes', 'colors']) {
  router.get(`/${table}`, h(async () => S.listLookup(table)));
  router.post(`/${table}`, h(async req => S.createLookup(table, req.body)));
  router.put(`/${table}/:id`, h(async req => S.updateLookup(table, Number(req.params.id), req.body)));
  router.delete(`/${table}/:id`, h(async req => S.deleteLookup(table, Number(req.params.id))));
}

// ---------- suppliers ----------
router.get('/suppliers', h(async () => S.listSuppliers()));
router.post('/suppliers', h(async req => S.createSupplier(req.body)));
router.put('/suppliers/:id', h(async req => S.updateSupplier(Number(req.params.id), req.body)));
router.delete('/suppliers/:id', h(async req => S.deleteSupplier(Number(req.params.id))));

// ---------- products ----------
router.get('/products', h(async req => S.listProducts(req.query)));
router.get('/products/:id', h(async req => S.getProduct(Number(req.params.id))));
router.post('/products', h(async req => S.createProduct(req.body)));
router.put('/products/:id', h(async req => S.updateProduct(Number(req.params.id), req.body)));
router.delete('/products/:id', h(async req => S.deleteProduct(Number(req.params.id))));
router.post('/products/:id/variants', h(async req => S.addVariant(Number(req.params.id), req.body)));
router.put('/variants/:id', h(async req => S.updateVariant(Number(req.params.id), req.body)));
router.delete('/variants/:id', h(async req => S.deleteVariant(Number(req.params.id))));

// ---------- inventory ----------
router.get('/inventory', h(async req => S.listInventory({ ...req.query, low_only: req.query.low_only === '1' })));
router.get('/inventory/summary', h(async () => S.inventorySummary()));
router.post('/inventory/adjust', h(async req => S.adjustStock(req.body)));
router.get('/inventory/movements', h(async req => S.stockMovements(req.query)));

// ---------- purchases / sales / expenses / events ----------
router.get('/purchases', h(async req => S.listPurchases(req.query)));
router.get('/purchases/:id', h(async req => S.getPurchase(Number(req.params.id))));
router.post('/purchases', h(async req => S.createPurchase(req.body)));
router.delete('/purchases/:id', h(async req => S.deletePurchase(Number(req.params.id))));

router.get('/sales', h(async req => S.listSales(req.query)));
router.get('/sales/:id', h(async req => S.getSale(Number(req.params.id))));
router.post('/sales', h(async req => S.createSale(req.body)));
router.delete('/sales/:id', h(async req => S.deleteSale(Number(req.params.id))));

router.get('/expenses', h(async req => S.listExpenses(req.query)));
router.post('/expenses', h(async req => S.createExpense(req.body)));
router.put('/expenses/:id', h(async req => S.updateExpense(Number(req.params.id), req.body)));
router.delete('/expenses/:id', h(async req => S.deleteExpense(Number(req.params.id))));

router.get('/events', h(async () => S.listEvents()));
router.get('/events/:id', h(async req => S.getEvent(Number(req.params.id))));
router.post('/events', h(async req => S.createEvent(req.body)));
router.put('/events/:id', h(async req => S.updateEvent(Number(req.params.id), req.body)));
router.delete('/events/:id', h(async req => S.deleteEvent(Number(req.params.id))));

// ---------- reports ----------
router.get('/dashboard', h(async () => S.dashboard()));
router.get('/reports/pnl', h(async req => S.profitAndLoss(req.query)));
router.get('/reports/breakdown', h(async req => S.breakdown(req.query)));
router.get('/export', h(async (req, res) => {
  const data = await S.exportAll();
  res.setHeader('Content-Disposition', `attachment; filename="obrands-backup-${S.today()}.json"`);
  res.json(data);
}));

router.use((req, res) => res.status(404).json({ error: 'Not found' }));
router.use((err, req, res, next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Internal server error' : err.message });
});

module.exports = router;
