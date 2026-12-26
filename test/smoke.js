// End-to-end smoke test. Starts the server on a throwaway database file, exercises the
// web API, the OAuth flow and the MCP endpoint, then deletes the temp database.
// Usage: npm test
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert/strict');

// SMOKE_BASE targets an already-running server (e.g. `netlify dev`) instead of spawning one.
// SMOKE_DATABASE_URL runs the spawned server against another database (e.g. a throwaway Turso DB).
const PORT = 3900 + Math.floor(Math.random() * 90);
const EXTERNAL = process.env.SMOKE_BASE;
const BASE = EXTERNAL || `http://localhost:${PORT}`;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'obrands-test-'));
const dbFile = path.join(tmpDir, 'test.db');
const EMAIL = 'owner@test.local';
const PASSWORD = crypto.randomBytes(12).toString('base64url');

let cookie = '', csrf = '';
const results = [];
async function step(name, fn) {
  try { await fn(); results.push(['PASS', name]); console.log('PASS', name); }
  catch (e) { results.push(['FAIL', name, e.message]); console.log('FAIL', name, '-', e.message); }
}
async function call(method, p, body, { auth = true } = {}) {
  const headers = { cookie };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (auth && csrf && method !== 'GET') headers['x-csrf-token'] = csrf;
  const res = await fetch(BASE + '/api' + p, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}
const ok = async (method, p, body) => {
  const r = await call(method, p, body);
  if (r.status >= 400) throw new Error(`${method} ${p} → ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
};
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.011, `${msg}: expected ${b}, got ${a}`);

async function main() {
  let log = '';
  const server = EXTERNAL ? { kill() {} } : spawn(process.execPath, ['src/server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATABASE_URL: process.env.SMOKE_DATABASE_URL || `file:${dbFile}`, DATABASE_AUTH_TOKEN: process.env.SMOKE_DATABASE_AUTH_TOKEN || '', NODE_ENV: 'test', PUBLIC_URL: BASE },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (!EXTERNAL) {
    server.stdout.on('data', d => (log += d));
    server.stderr.on('data', d => (log += d));
  }
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(BASE + '/healthz')).ok) break; } catch {}
    await new Promise(r => setTimeout(r, 200));
  }

  try {
    await step('health check reports database connected', async () => {
      const r = await (await fetch(BASE + '/healthz')).json();
      assert.equal(r.db, 'connected');
    });
    await step('API rejects unauthenticated access', async () => {
      assert.equal((await call('GET', '/dashboard')).status, 401);
    });
    await step('first-run setup creates owner', async () => {
      const s = await ok('GET', '/auth/status');
      assert.equal(s.setup_needed, true);
      const r = await ok('POST', '/auth/setup', { email: EMAIL, password: PASSWORD, business_name: 'O Brands' });
      csrf = r.csrf;
      assert.equal((await call('POST', '/auth/setup', { email: 'x@y.z', password: 'abcdefghijk' })).status, 409);
    });
    await step('writes without CSRF token are rejected', async () => {
      const saved = csrf; csrf = '';
      assert.equal((await call('POST', '/brands', { name: 'X' })).status, 403);
      csrf = saved;
    });
    await step('logout and login', async () => {
      await ok('POST', '/auth/logout');
      assert.equal((await call('GET', '/dashboard')).status, 401);
      assert.equal((await call('POST', '/auth/login', { email: EMAIL, password: 'wrong-password' })).status, 401);
      csrf = (await ok('POST', '/auth/login', { email: EMAIL, password: PASSWORD })).csrf;
    });

    let product, purchase, sale, event, supplier;
    await step('catalog: brands, sizes, colors, supplier, currency', async () => {
      await ok('POST', '/brands', { name: 'Test Brand' });
      for (const [i, n] of ['S', 'M'].entries()) await ok('POST', '/sizes', { name: n, sort_order: i });
      await ok('POST', '/colors', { name: 'Black', hex: '#000000' });
      supplier = await ok('POST', '/suppliers', { name: 'Test Supplier', currency: 'USD' });
      await ok('POST', '/currencies', { code: 'USD', name: 'US Dollar', rate_to_base: 50 });
      assert.equal((await ok('GET', '/currencies')).length, 2);
    });
    await step('product with size × color variants', async () => {
      product = await ok('POST', '/products', { name: 'Test Tee', brand_name: 'Test Brand', default_price: 1000, reorder_level: 2, sizes: ['S', 'M'], colors: ['Black', 'White'] });
      assert.equal(product.variants.length, 4);
    });
    await step('purchase in USD with extra costs sets landed average cost', async () => {
      const [v1, v2] = product.variants;
      purchase = await ok('POST', '/purchases', { supplier_id: supplier.id, currency: 'USD', extra_costs: 20, items: [{ variant_id: v1.id, quantity: 10, unit_cost: 8 }, { variant_id: v2.id, quantity: 10, unit_cost: 12 }] });
      near(purchase.total_base, 220 * 50, 'purchase total EGP');
      const inv = await ok('GET', '/inventory');
      const a = inv.find(v => v.id === v1.id);
      assert.equal(a.stock, 10);
      near(a.avg_cost, (8 + 8 / 200 * 20) * 50, 'landed cost'); // 440
    });
    await step('opening-stock adjustment', async () => {
      const v3 = product.variants[2];
      const r = await ok('POST', '/inventory/adjust', { variant_id: v3.id, change: 5, reason: 'opening stock', unit_cost: 300 });
      assert.equal(r.stock, 5); near(r.avg_cost, 300, 'opening cost');
    });
    await step('event creation', async () => {
      event = await ok('POST', '/events', { name: 'Test Bazaar', start_date: '2026-10-01', budget: 2000 });
      assert.ok(event.id);
    });
    await step('sale reduces stock and records profit', async () => {
      const v1 = product.variants[0];
      sale = await ok('POST', '/sales', { event_id: event.id, channel: 'Event', discount: 100, items: [{ variant_id: v1.id, quantity: 2 }] });
      near(sale.total_base, 1900, 'sale total');
      near(sale.cogs_base, 880, 'cogs');
      const inv = await ok('GET', '/inventory');
      assert.equal(inv.find(v => v.id === v1.id).stock, 8);
    });
    await step('overselling is blocked', async () => {
      const r = await call('POST', '/sales', { items: [{ variant_id: product.variants[3].id, quantity: 1 }] });
      assert.equal(r.status, 400);
    });
    await step('expense in USD converts to EGP', async () => {
      const x = await ok('POST', '/expenses', { category: 'Event fees', amount: 10, currency: 'USD', event_id: event.id });
      near(x.amount_base, 500, 'expense EGP');
    });
    await step('event P&L', async () => {
      const e = await ok('GET', `/events/${event.id}`);
      near(e.profit_base, 1900 - 880 - 500, 'event profit');
    });
    await step('reports: P&L, breakdowns, dashboard', async () => {
      const pl = await ok('GET', '/reports/pnl');
      near(pl.revenue, 1900, 'revenue'); near(pl.net_profit, 520, 'net profit');
      for (const g of ['month', 'brand', 'product', 'category', 'channel', 'event']) await ok('GET', `/reports/breakdown?group_by=${g}`);
      const byBrand = await ok('GET', '/reports/breakdown?group_by=brand');
      near(byBrand[0].revenue, 1900, 'brand revenue (discount allocated)');
      const d = await ok('GET', '/dashboard');
      assert.equal(d.series.length, 12);
    });
    await step('deleting a sale restores stock', async () => {
      await ok('DELETE', `/sales/${sale.id}`);
      const inv = await ok('GET', '/inventory');
      assert.equal(inv.find(v => v.id === product.variants[0].id).stock, 10);
    });
    await step('backup export', async () => {
      const b = await ok('GET', '/export');
      assert.ok(Array.isArray(b.products) && b.products.length === 1);
    });

    // ---------------- OAuth + MCP ----------------
    let tokens, client;
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const redirect = 'https://claude.ai/api/mcp/auth_callback';
    await step('MCP endpoint demands OAuth (401 + resource metadata)', async () => {
      const r = await fetch(BASE + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: '{}' });
      assert.equal(r.status, 401);
      assert.match(r.headers.get('www-authenticate') || '', /resource_metadata=/);
      const prm = await (await fetch(BASE + '/.well-known/oauth-protected-resource/mcp')).json();
      assert.equal(prm.resource, BASE + '/mcp');
      const asm = await (await fetch(BASE + '/.well-known/oauth-authorization-server')).json();
      assert.ok(asm.registration_endpoint && asm.code_challenge_methods_supported.includes('S256'));
    });
    await step('dynamic client registration', async () => {
      const r = await fetch(BASE + '/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Smoke Test', redirect_uris: [redirect], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }) });
      client = await r.json();
      assert.equal(r.status, 201, JSON.stringify(client));
    });
    await step('authorize → consent with owner password → code → tokens', async () => {
      const q = new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz', scope: 'obrands', resource: BASE + '/mcp' });
      const a = await fetch(`${BASE}/authorize?${q}`, { redirect: 'manual' });
      assert.equal(a.status, 302);
      const consentUrl = new URL(a.headers.get('location'), BASE);
      const requestId = consentUrl.searchParams.get('request');
      const page = await (await fetch(consentUrl)).text();
      assert.match(page, /Smoke Test/);
      const bad = await fetch(BASE + '/oauth/consent', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ request: requestId, email: EMAIL, password: 'nope', decision: 'approve' }) });
      assert.equal(bad.status, 401);
      const c = await fetch(BASE + '/oauth/consent', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ request: requestId, email: EMAIL, password: PASSWORD, decision: 'approve' }) });
      assert.equal(c.status, 302);
      const back = new URL(c.headers.get('location'));
      assert.equal(back.searchParams.get('state'), 'xyz');
      const t = await fetch(BASE + '/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: back.searchParams.get('code'), code_verifier: verifier, client_id: client.client_id, redirect_uri: redirect, resource: BASE + '/mcp' }) });
      tokens = await t.json();
      assert.equal(t.status, 200, JSON.stringify(tokens));
      assert.ok(tokens.access_token && tokens.refresh_token);
      const replay = await fetch(BASE + '/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: back.searchParams.get('code'), code_verifier: verifier, client_id: client.client_id, redirect_uri: redirect }) });
      assert.equal(replay.status, 400, 'authorization codes must be single-use');
    });

    const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
    const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
    const mcpClient = () => {
      const c = new Client({ name: 'smoke', version: '1.0.0' });
      return c.connect(new StreamableHTTPClientTransport(new URL(BASE + '/mcp'), { requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } } })).then(() => c);
    };
    const parse = r => { if (r.isError) throw new Error(r.content[0].text); return JSON.parse(r.content[0].text); };
    await step('MCP: list tools and read business overview', async () => {
      const c = await mcpClient();
      const { tools } = await c.listTools();
      assert.ok(tools.length >= 20, `only ${tools.length} tools`);
      assert.ok(!tools.some(t => /delete/.test(t.name)), 'no delete tools exposed');
      const o = parse(await c.callTool({ name: 'get_business_overview', arguments: {} }));
      assert.equal(o.currency, 'EGP');
      await c.close();
    });
    await step('MCP: record sale and expense, then profit report', async () => {
      const c = await mcpClient();
      const inv = parse(await c.callTool({ name: 'list_inventory', arguments: { search: 'Test Tee' } }));
      const v = inv.find(x => x.stock > 0);
      const s = parse(await c.callTool({ name: 'record_sale', arguments: { channel: 'Instagram', items: [{ variant_id: v.id, quantity: 1, unit_price: 1200 }] } }));
      near(s.total_base, 1200, 'mcp sale');
      parse(await c.callTool({ name: 'record_expense', arguments: { category: 'Marketing', amount: 150 } }));
      const r = parse(await c.callTool({ name: 'profit_report', arguments: { group_by: 'channel' } }));
      assert.ok(r.breakdown.some(b => b.key === 'Instagram'));
      const err = await c.callTool({ name: 'record_sale', arguments: { items: [{ variant_id: v.id, quantity: 9999 }] } });
      assert.equal(err.isError, true);
      await c.close();
    });
    await step('refresh token rotation', async () => {
      const t = await fetch(BASE + '/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: client.client_id }) });
      const nt = await t.json();
      assert.equal(t.status, 200, JSON.stringify(nt));
      const again = await fetch(BASE + '/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: client.client_id }) });
      assert.equal(again.status, 400, 'old refresh token must be rejected');
      tokens = nt;
    });
    await step('revoking connection invalidates MCP access', async () => {
      const conns = await ok('GET', '/connections');
      assert.equal(conns.length, 1);
      await ok('DELETE', `/connections/${conns[0].client_id}`);
      const r = await fetch(BASE + '/mcp', { method: 'POST', headers: { authorization: `Bearer ${tokens.access_token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
      assert.equal(r.status, 401);
    });
    await step('login is throttled after 10 failed attempts', async () => {
      await ok('POST', '/auth/logout');
      for (let i = 0; i < 10; i++) await call('POST', '/auth/login', { email: EMAIL, password: 'wrong-' + i });
      assert.equal((await call('POST', '/auth/login', { email: EMAIL, password: PASSWORD })).status, 429);
    });
  } finally {
    server.kill();
    await new Promise(r => setTimeout(r, 300));
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
  const failed = results.filter(r => r[0] === 'FAIL');
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) { console.log('\nServer log:\n' + log.slice(-3000)); process.exit(1); }
}

main().catch(e => { console.error(e); process.exit(1); });
