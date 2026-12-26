// Database access layer. Uses libSQL: a local SQLite file in development
// (DATABASE_URL=file:./data/obrands.db) or a hosted Turso database in production
// (DATABASE_URL=libsql://..., DATABASE_AUTH_TOKEN=...).
const fs = require('fs');
const path = require('path');
// Default: data/obrands.db inside the project, regardless of the working directory
// (Claude Desktop starts the MCP process from its own folder).
const url = process.env.DATABASE_URL || `file:${path.join(__dirname, '..', 'data', 'obrands.db').split(path.sep).join('/')}`;
// Local files need the native driver; remote Turso databases use the pure-HTTP client,
// which also runs in serverless functions without native binaries.
const { createClient } = url.startsWith('file:') ? require('@libsql/client') : require('@libsql/client/web');
if (url.startsWith('file:')) {
  const file = url.slice(5);
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
}

const client = createClient({ url, authToken: process.env.DATABASE_AUTH_TOKEN || undefined });

const MIGRATIONS = [
  // 1: core schema
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE owner (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    email TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    csrf TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE currencies (
    code TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    rate_to_base REAL NOT NULL CHECK (rate_to_base > 0),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE brands (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    description TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE sizes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE colors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    hex TEXT
  );

  CREATE TABLE suppliers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    contact_name TEXT, phone TEXT, email TEXT, address TEXT, country TEXT,
    currency TEXT NOT NULL DEFAULT 'EGP',
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    sku TEXT UNIQUE,
    brand_id INTEGER REFERENCES brands(id) ON DELETE SET NULL,
    category TEXT,
    description TEXT,
    default_price REAL NOT NULL DEFAULT 0,
    reorder_level INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE variants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    size_id INTEGER REFERENCES sizes(id),
    color_id INTEGER REFERENCES colors(id),
    sku TEXT UNIQUE,
    price REAL,
    stock INTEGER NOT NULL DEFAULT 0,
    avg_cost REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (product_id, size_id, color_id)
  );

  CREATE TABLE events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    type TEXT,
    location TEXT,
    start_date TEXT NOT NULL,
    end_date TEXT,
    budget REAL NOT NULL DEFAULT 0,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
    date TEXT NOT NULL,
    reference TEXT,
    currency TEXT NOT NULL DEFAULT 'EGP',
    exchange_rate REAL NOT NULL DEFAULT 1,
    subtotal REAL NOT NULL DEFAULT 0,
    extra_costs REAL NOT NULL DEFAULT 0,
    total REAL NOT NULL DEFAULT 0,
    total_base REAL NOT NULL DEFAULT 0,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE purchase_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
    variant_id INTEGER NOT NULL REFERENCES variants(id),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_cost REAL NOT NULL CHECK (unit_cost >= 0),
    landed_unit_cost_base REAL NOT NULL
  );

  CREATE TABLE sales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    customer_name TEXT,
    channel TEXT,
    event_id INTEGER REFERENCES events(id) ON DELETE SET NULL,
    payment_method TEXT,
    currency TEXT NOT NULL DEFAULT 'EGP',
    exchange_rate REAL NOT NULL DEFAULT 1,
    subtotal REAL NOT NULL DEFAULT 0,
    discount REAL NOT NULL DEFAULT 0,
    shipping_fee REAL NOT NULL DEFAULT 0,
    total REAL NOT NULL DEFAULT 0,
    total_base REAL NOT NULL DEFAULT 0,
    cogs_base REAL NOT NULL DEFAULT 0,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE sale_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    variant_id INTEGER NOT NULL REFERENCES variants(id),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_price REAL NOT NULL CHECK (unit_price >= 0),
    unit_cost_base REAL NOT NULL
  );

  CREATE TABLE expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    category TEXT NOT NULL,
    description TEXT,
    amount REAL NOT NULL CHECK (amount >= 0),
    currency TEXT NOT NULL DEFAULT 'EGP',
    exchange_rate REAL NOT NULL DEFAULT 1,
    amount_base REAL NOT NULL,
    event_id INTEGER REFERENCES events(id) ON DELETE SET NULL,
    supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE stock_movements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    variant_id INTEGER NOT NULL REFERENCES variants(id) ON DELETE CASCADE,
    change INTEGER NOT NULL,
    reason TEXT NOT NULL,
    ref_type TEXT,
    ref_id INTEGER,
    note TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX idx_variants_product ON variants(product_id);
  CREATE INDEX idx_sales_date ON sales(date);
  CREATE INDEX idx_purchases_date ON purchases(date);
  CREATE INDEX idx_expenses_date ON expenses(date);
  CREATE INDEX idx_moves_variant ON stock_movements(variant_id);
  CREATE INDEX idx_sale_items_sale ON sale_items(sale_id);
  CREATE INDEX idx_purchase_items_purchase ON purchase_items(purchase_id);

  INSERT INTO settings (key, value) VALUES ('base_currency', 'EGP'), ('business_name', 'O Brands');
  INSERT INTO currencies (code, name, rate_to_base) VALUES ('EGP', 'Egyptian Pound', 1);
  `,
  // 2: OAuth storage for the remote MCP server
  `
  CREATE TABLE oauth_clients (
    client_id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE oauth_codes (
    code_hash TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    code_challenge TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    scopes TEXT,
    resource TEXT,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE oauth_tokens (
    token_hash TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('access','refresh')),
    client_id TEXT NOT NULL,
    scopes TEXT,
    resource TEXT,
    expires_at INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE oauth_pending (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    params TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
  `,
  // 3: login throttling shared across server instances (serverless-safe)
  `
  CREATE TABLE login_failures (
    ip TEXT PRIMARY KEY,
    first_at INTEGER NOT NULL,
    count INTEGER NOT NULL
  );
  `,
];

async function migrate() {
  await client.execute('PRAGMA foreign_keys = ON');
  if (url.startsWith('file:')) {
    // WAL + busy timeout let the web app and the Claude Desktop process share the file safely.
    await client.execute('PRAGMA journal_mode = WAL');
    await client.execute('PRAGMA busy_timeout = 5000');
  }
  await client.execute('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime(\'now\')))');
  const r = await client.execute('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations');
  const current = Number(r.rows[0].v);
  for (let i = current; i < MIGRATIONS.length; i++) {
    const statements = MIGRATIONS[i].split(';').map(s => s.trim()).filter(Boolean);
    await client.batch([...statements, { sql: 'INSERT INTO schema_migrations (version) VALUES (?)', args: [i + 1] }], 'write');
    console.error(`[db] applied migration ${i + 1}`); // stderr: stdout is the MCP channel in stdio mode
  }
}

const plain = rows => rows.map(r => ({ ...r }));

// Executor wrappers so services work the same inside or outside a transaction.
function wrap(exec) {
  return {
    async all(sql, args = []) { return plain((await exec.execute({ sql, args })).rows); },
    async get(sql, args = []) { const rows = (await exec.execute({ sql, args })).rows; return rows[0] ? { ...rows[0] } : null; },
    async run(sql, args = []) {
      const r = await exec.execute({ sql, args });
      return { changes: r.rowsAffected, lastId: r.lastInsertRowid != null ? Number(r.lastInsertRowid) : null };
    },
  };
}

const db = wrap(client);

// Serialize write transactions within this process: libSQL local files allow one writer.
let txChain = Promise.resolve();
db.tx = function tx(fn) {
  const run = async () => {
    const t = await client.transaction('write');
    try {
      await t.execute('PRAGMA foreign_keys = ON').catch(() => {});
      const result = await fn(wrap(t));
      await t.commit();
      return result;
    } catch (e) {
      try { await t.rollback(); } catch {}
      throw e;
    } finally {
      t.close();
    }
  };
  const p = txChain.then(run, run);
  txChain = p.catch(() => {});
  return p;
};

module.exports = { db, client, migrate };
