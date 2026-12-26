// Business logic shared by the web API and the MCP server.
// All monetary "_base" values are in the base reporting currency (EGP by default).
const { db } = require('./db');

class AppError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const r2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const r4 = n => Math.round((Number(n) + Number.EPSILON) * 10000) / 10000;
const today = () => new Date().toISOString().slice(0, 10);
const str = v => (v === undefined || v === null || String(v).trim() === '' ? null : String(v).trim());
const num = (v, def = 0) => (v === undefined || v === null || v === '' ? def : Number(v));
const int = (v, def = null) => (v === undefined || v === null || v === '' ? def : Math.trunc(Number(v)));

function req(value, label) {
  if (value === undefined || value === null || String(value).trim() === '') throw new AppError(`${label} is required`);
  return value;
}
function nonNeg(value, label) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new AppError(`${label} must be a number ≥ 0`);
  return n;
}
function posInt(value, label) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new AppError(`${label} must be a whole number > 0`);
  return n;
}
function isoDate(value, label = 'Date') {
  const v = str(value) || today();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v))) throw new AppError(`${label} must be YYYY-MM-DD`);
  return v;
}
async function mustExist(x, table, id, label) {
  if (id === null || id === undefined) return null;
  const row = await x.get(`SELECT id FROM ${table} WHERE id = ?`, [id]);
  if (!row) throw new AppError(`${label} #${id} not found`, 404);
  return id;
}

// ---------- settings & currencies ----------
async function getSettings(x = db) {
  const rows = await x.all('SELECT key, value FROM settings');
  return Object.fromEntries(rows.map(r => [r.key, r.value]));
}
async function baseCurrency(x = db) {
  return (await x.get("SELECT value FROM settings WHERE key = 'base_currency'")).value;
}
async function updateSettings(data) {
  const allowed = ['business_name'];
  for (const k of allowed) {
    if (data[k] !== undefined) await db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [k, String(data[k]).slice(0, 120)]);
  }
  return getSettings();
}

async function listCurrencies() {
  return db.all('SELECT code, name, rate_to_base, updated_at FROM currencies ORDER BY code = (SELECT value FROM settings WHERE key = \'base_currency\') DESC, code');
}
async function upsertCurrency(data) {
  const code = String(req(data.code, 'Currency code')).trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) throw new AppError('Currency code must be 3 letters, e.g. USD');
  const base = await baseCurrency();
  const rate = code === base ? 1 : Number(data.rate_to_base);
  if (!(rate > 0)) throw new AppError('Exchange rate must be greater than 0');
  await db.run(`INSERT INTO currencies (code, name, rate_to_base) VALUES (?, ?, ?)
    ON CONFLICT(code) DO UPDATE SET name = excluded.name, rate_to_base = excluded.rate_to_base, updated_at = datetime('now')`,
  [code, str(data.name) || code, rate]);
  return db.get('SELECT * FROM currencies WHERE code = ?', [code]);
}
async function deleteCurrency(code) {
  code = String(code).toUpperCase();
  if (code === await baseCurrency()) throw new AppError('The base currency cannot be removed');
  await db.run('DELETE FROM currencies WHERE code = ?', [code]);
  return { deleted: code };
}
// Returns { currency, rate } where rate converts 1 unit of currency into the base currency.
async function resolveRate(x, currency, explicitRate) {
  const base = await baseCurrency(x);
  const code = (str(currency) || base).toUpperCase();
  if (code === base) return { currency: code, rate: 1 };
  if (explicitRate !== undefined && explicitRate !== null && explicitRate !== '') {
    const r = Number(explicitRate);
    if (!(r > 0)) throw new AppError('Exchange rate must be greater than 0');
    return { currency: code, rate: r };
  }
  const c = await x.get('SELECT rate_to_base FROM currencies WHERE code = ?', [code]);
  if (!c) throw new AppError(`Unknown currency ${code}. Add it under Settings → Currencies first, or pass an exchange rate.`);
  return { currency: code, rate: c.rate_to_base };
}

// ---------- simple lookups: brands, sizes, colors ----------
const LOOKUPS = {
  brands: { cols: ['name', 'description'], order: 'name' },
  sizes: { cols: ['name', 'sort_order'], order: 'sort_order, name' },
  colors: { cols: ['name', 'hex'], order: 'name' },
};
async function listLookup(table) {
  const extra = table === 'brands'
    ? ', (SELECT COUNT(*) FROM products p WHERE p.brand_id = brands.id) AS product_count'
    : '';
  return db.all(`SELECT *${extra} FROM ${table} ORDER BY ${LOOKUPS[table].order}`);
}
function lookupValues(table, data) {
  const v = {
    name: String(req(str(data.name), 'Name')).slice(0, 80),
    description: str(data.description),
    sort_order: int(data.sort_order, 0),
    hex: str(data.hex) && /^#[0-9a-fA-F]{6}$/.test(data.hex) ? data.hex : null,
  };
  return LOOKUPS[table].cols.map(c => v[c]);
}
async function createLookup(table, data) {
  const cols = LOOKUPS[table].cols;
  try {
    const r = await db.run(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, lookupValues(table, data));
    return db.get(`SELECT * FROM ${table} WHERE id = ?`, [r.lastId]);
  } catch (e) {
    if (/UNIQUE/i.test(e.message)) throw new AppError(`"${data.name}" already exists`);
    throw e;
  }
}
async function updateLookup(table, id, data) {
  const cols = LOOKUPS[table].cols;
  try {
    const r = await db.run(`UPDATE ${table} SET ${cols.map(c => `${c} = ?`).join(',')} WHERE id = ?`, [...lookupValues(table, data), id]);
    if (!r.changes) throw new AppError('Not found', 404);
  } catch (e) {
    if (/UNIQUE/i.test(e.message)) throw new AppError(`"${data.name}" already exists`);
    throw e;
  }
  return db.get(`SELECT * FROM ${table} WHERE id = ?`, [id]);
}
async function deleteLookup(table, id) {
  if (table === 'brands') {
    await db.run('UPDATE products SET brand_id = NULL WHERE brand_id = ?', [id]);
  } else {
    const col = table === 'sizes' ? 'size_id' : 'color_id';
    const used = await db.get(`SELECT COUNT(*) AS n FROM variants WHERE ${col} = ?`, [id]);
    if (used.n > 0) throw new AppError(`Cannot delete: used by ${used.n} product variant(s)`);
  }
  await db.run(`DELETE FROM ${table} WHERE id = ?`, [id]);
  return { deleted: Number(id) };
}
// Find a size/color/brand by id or name; optionally create it by name.
async function findOrCreate(x, table, idOrName, create = true) {
  if (idOrName === undefined || idOrName === null || idOrName === '') return null;
  if (typeof idOrName === 'number' || /^\d+$/.test(String(idOrName))) {
    const row = await x.get(`SELECT id FROM ${table} WHERE id = ?`, [Number(idOrName)]);
    if (row) return row.id;
  }
  const name = String(idOrName).trim();
  const row = await x.get(`SELECT id FROM ${table} WHERE name = ? COLLATE NOCASE`, [name]);
  if (row) return row.id;
  if (!create) throw new AppError(`${table.slice(0, -1)} "${name}" not found`, 404);
  if (table === 'sizes') {
    // Keep apparel sizes in natural order (XS, S, M, L, XL…); numeric sizes sort by value.
    const std = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', 'XXXL', '3XL', '4XL', 'ONE SIZE', 'FREE SIZE'];
    const i = std.indexOf(name.toUpperCase());
    const order = i >= 0 ? i * 10 : (/^\d+(\.\d+)?$/.test(name) ? 200 + Number(name) : 1000);
    return (await x.run('INSERT INTO sizes (name, sort_order) VALUES (?, ?)', [name, order])).lastId;
  }
  return (await x.run(`INSERT INTO ${table} (name) VALUES (?)`, [name])).lastId;
}

// ---------- suppliers ----------
const SUPPLIER_COLS = ['name', 'contact_name', 'phone', 'email', 'address', 'country', 'currency', 'notes'];
function supplierValues(d) {
  return [String(req(str(d.name), 'Name')), str(d.contact_name), str(d.phone), str(d.email), str(d.address), str(d.country), (str(d.currency) || 'EGP').toUpperCase(), str(d.notes)];
}
async function listSuppliers() {
  return db.all(`SELECT s.*, COUNT(p.id) AS purchase_count, COALESCE(SUM(p.total_base), 0) AS purchased_base
    FROM suppliers s LEFT JOIN purchases p ON p.supplier_id = s.id GROUP BY s.id ORDER BY s.name`);
}
async function createSupplier(d) {
  const r = await db.run(`INSERT INTO suppliers (${SUPPLIER_COLS.join(',')}) VALUES (${SUPPLIER_COLS.map(() => '?').join(',')})`, supplierValues(d));
  return db.get('SELECT * FROM suppliers WHERE id = ?', [r.lastId]);
}
async function updateSupplier(id, d) {
  const r = await db.run(`UPDATE suppliers SET ${SUPPLIER_COLS.map(c => `${c} = ?`).join(',')} WHERE id = ?`, [...supplierValues(d), id]);
  if (!r.changes) throw new AppError('Supplier not found', 404);
  return db.get('SELECT * FROM suppliers WHERE id = ?', [id]);
}
async function deleteSupplier(id) {
  await db.tx(async x => {
    await x.run('UPDATE purchases SET supplier_id = NULL WHERE supplier_id = ?', [id]);
    await x.run('UPDATE expenses SET supplier_id = NULL WHERE supplier_id = ?', [id]);
    await x.run('DELETE FROM suppliers WHERE id = ?', [id]);
  });
  return { deleted: Number(id) };
}

// ---------- products & variants ----------
const VARIANT_SELECT = `
  SELECT v.id, v.product_id, v.sku, v.price, v.stock, v.avg_cost, v.size_id, v.color_id,
         s.name AS size, c.name AS color, c.hex AS color_hex,
         p.name AS product_name, p.sku AS product_sku, p.default_price, p.reorder_level, p.category, p.active,
         b.name AS brand, p.brand_id,
         COALESCE(v.price, p.default_price) AS effective_price,
         ROUND(v.stock * v.avg_cost, 2) AS stock_value
  FROM variants v
  JOIN products p ON p.id = v.product_id
  LEFT JOIN sizes s ON s.id = v.size_id
  LEFT JOIN colors c ON c.id = v.color_id
  LEFT JOIN brands b ON b.id = p.brand_id`;

function variantLabel(v) {
  const parts = [v.size, v.color].filter(Boolean);
  return parts.length ? parts.join(' / ') : 'Standard';
}

async function listProducts({ search, brand_id, category, include_inactive } = {}) {
  const where = [], args = [];
  if (!include_inactive) where.push('p.active = 1');
  if (search) { where.push('(p.name LIKE ? OR p.sku LIKE ? OR p.category LIKE ? OR b.name LIKE ? OR EXISTS (SELECT 1 FROM variants vv WHERE vv.product_id = p.id AND vv.sku LIKE ?))'); args.push(...Array(5).fill(`%${search}%`)); }
  if (brand_id) { where.push('p.brand_id = ?'); args.push(brand_id); }
  if (category) { where.push('p.category = ?'); args.push(category); }
  return db.all(`
    SELECT p.*, b.name AS brand,
      COUNT(v.id) AS variant_count,
      COALESCE(SUM(v.stock), 0) AS total_stock,
      ROUND(COALESCE(SUM(v.stock * v.avg_cost), 0), 2) AS stock_value,
      SUM(CASE WHEN v.stock <= p.reorder_level THEN 1 ELSE 0 END) AS low_variants
    FROM products p LEFT JOIN brands b ON b.id = p.brand_id LEFT JOIN variants v ON v.product_id = p.id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    GROUP BY p.id ORDER BY p.created_at DESC, p.id DESC`, args);
}

async function getProduct(id, x = db) {
  const p = await x.get('SELECT p.*, b.name AS brand FROM products p LEFT JOIN brands b ON b.id = p.brand_id WHERE p.id = ?', [id]);
  if (!p) throw new AppError('Product not found', 404);
  p.variants = (await x.all(`${VARIANT_SELECT} WHERE v.product_id = ? ORDER BY s.sort_order, s.name, c.name`, [id]))
    .map(v => ({ ...v, label: variantLabel(v) }));
  return p;
}

async function productValues(x, d) {
  const brandId = d.brand_id ? await mustExist(x, 'brands', Number(d.brand_id), 'Brand')
    : (str(d.brand_name) ? await findOrCreate(x, 'brands', str(d.brand_name)) : null);
  return {
    name: String(req(str(d.name), 'Product name')).slice(0, 160),
    sku: str(d.sku),
    brand_id: brandId,
    category: str(d.category),
    description: str(d.description),
    default_price: nonNeg(num(d.default_price), 'Selling price'),
    reorder_level: Math.max(0, int(d.reorder_level, 0)),
    active: d.active === undefined ? 1 : (d.active ? 1 : 0),
  };
}

async function insertVariant(x, productId, v) {
  const sizeId = await findOrCreate(x, 'sizes', v.size_id ?? v.size);
  const colorId = await findOrCreate(x, 'colors', v.color_id ?? v.color);
  const dup = await x.get('SELECT id FROM variants WHERE product_id = ? AND size_id IS ? AND color_id IS ?', [productId, sizeId, colorId]);
  if (dup) throw new AppError('This size/color combination already exists for the product');
  const price = v.price === undefined || v.price === null || v.price === '' ? null : nonNeg(v.price, 'Variant price');
  try {
    const r = await x.run('INSERT INTO variants (product_id, size_id, color_id, sku, price) VALUES (?, ?, ?, ?, ?)', [productId, sizeId, colorId, str(v.sku), price]);
    return r.lastId;
  } catch (e) {
    if (/UNIQUE/i.test(e.message)) throw new AppError(`SKU "${v.sku}" is already used`);
    throw e;
  }
}

// Builds variants from explicit list, or the size × color matrix, or one standard variant.
function expandVariants(d) {
  if (Array.isArray(d.variants) && d.variants.length) return d.variants;
  const sizes = Array.isArray(d.sizes) && d.sizes.length ? d.sizes : [null];
  const colors = Array.isArray(d.colors) && d.colors.length ? d.colors : [null];
  const out = [];
  for (const size of sizes) for (const color of colors) out.push({ size, color });
  return out;
}

async function createProduct(d) {
  return db.tx(async x => {
    const v = await productValues(x, d);
    let id;
    try {
      id = (await x.run(`INSERT INTO products (name, sku, brand_id, category, description, default_price, reorder_level, active)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [v.name, v.sku, v.brand_id, v.category, v.description, v.default_price, v.reorder_level, v.active])).lastId;
    } catch (e) {
      if (/UNIQUE/i.test(e.message)) throw new AppError(`SKU "${v.sku}" is already used`);
      throw e;
    }
    for (const variant of expandVariants(d)) await insertVariant(x, id, variant);
    return getProduct(id, x);
  });
}

async function updateProduct(id, d) {
  return db.tx(async x => {
    const v = await productValues(x, d);
    try {
      const r = await x.run(`UPDATE products SET name=?, sku=?, brand_id=?, category=?, description=?, default_price=?, reorder_level=?, active=? WHERE id=?`,
        [v.name, v.sku, v.brand_id, v.category, v.description, v.default_price, v.reorder_level, v.active, id]);
      if (!r.changes) throw new AppError('Product not found', 404);
    } catch (e) {
      if (/UNIQUE/i.test(e.message)) throw new AppError(`SKU "${v.sku}" is already used`);
      throw e;
    }
    return getProduct(id, x);
  });
}

async function variantInUse(x, variantId) {
  const r = await x.get(`SELECT (SELECT COUNT(*) FROM sale_items WHERE variant_id = ?) + (SELECT COUNT(*) FROM purchase_items WHERE variant_id = ?) AS n`, [variantId, variantId]);
  return r.n > 0;
}

async function deleteProduct(id) {
  return db.tx(async x => {
    const variants = await x.all('SELECT id FROM variants WHERE product_id = ?', [id]);
    for (const v of variants) {
      if (await variantInUse(x, v.id)) {
        await x.run('UPDATE products SET active = 0 WHERE id = ?', [id]);
        return { archived: Number(id), message: 'Product has sales or purchases, so it was archived instead of deleted.' };
      }
    }
    for (const v of variants) await x.run('DELETE FROM stock_movements WHERE variant_id = ?', [v.id]);
    await x.run('DELETE FROM variants WHERE product_id = ?', [id]);
    await x.run('DELETE FROM products WHERE id = ?', [id]);
    return { deleted: Number(id) };
  });
}

async function addVariant(productId, d) {
  return db.tx(async x => {
    await mustExist(x, 'products', productId, 'Product');
    const id = await insertVariant(x, productId, d);
    return x.get(`${VARIANT_SELECT} WHERE v.id = ?`, [id]);
  });
}
async function updateVariant(id, d) {
  const price = d.price === undefined || d.price === null || d.price === '' ? null : nonNeg(d.price, 'Price');
  try {
    const r = await db.run('UPDATE variants SET sku = ?, price = ? WHERE id = ?', [str(d.sku), price, id]);
    if (!r.changes) throw new AppError('Variant not found', 404);
  } catch (e) {
    if (/UNIQUE/i.test(e.message)) throw new AppError(`SKU "${d.sku}" is already used`);
    throw e;
  }
  return db.get(`${VARIANT_SELECT} WHERE v.id = ?`, [id]);
}
async function deleteVariant(id) {
  return db.tx(async x => {
    if (await variantInUse(x, id)) throw new AppError('This variant has sales or purchases and cannot be deleted');
    const v = await x.get('SELECT stock FROM variants WHERE id = ?', [id]);
    if (!v) throw new AppError('Variant not found', 404);
    await x.run('DELETE FROM stock_movements WHERE variant_id = ?', [id]);
    await x.run('DELETE FROM variants WHERE id = ?', [id]);
    return { deleted: Number(id) };
  });
}

// ---------- inventory ----------
async function listInventory({ search, brand_id, low_only } = {}) {
  const where = ['p.active = 1'], args = [];
  if (search) { where.push('(p.name LIKE ? OR v.sku LIKE ? OR p.sku LIKE ? OR b.name LIKE ? OR s.name LIKE ? OR c.name LIKE ?)'); args.push(...Array(6).fill(`%${search}%`)); }
  if (brand_id) { where.push('p.brand_id = ?'); args.push(brand_id); }
  if (low_only) where.push('v.stock <= p.reorder_level');
  const rows = await db.all(`${VARIANT_SELECT} WHERE ${where.join(' AND ')} ORDER BY p.name, s.sort_order, s.name, c.name`, args);
  return rows.map(v => ({ ...v, label: variantLabel(v), low: v.stock <= v.reorder_level }));
}

async function moveStock(x, variantId, change, reason, refType, refId, note) {
  await x.run('UPDATE variants SET stock = stock + ? WHERE id = ?', [change, variantId]);
  await x.run('INSERT INTO stock_movements (variant_id, change, reason, ref_type, ref_id, note) VALUES (?, ?, ?, ?, ?, ?)', [variantId, change, reason, refType, refId, note || null]);
}

// Manual stock adjustment. Positive changes may carry a unit cost (in base currency)
// which is blended into the weighted average cost (e.g. opening stock).
async function adjustStock(d) {
  const variantId = Number(req(d.variant_id, 'Variant'));
  const change = Number(d.change);
  if (!Number.isInteger(change) || change === 0) throw new AppError('Change must be a non-zero whole number');
  const reason = str(d.reason) || 'adjustment';
  return db.tx(async x => {
    const v = await x.get('SELECT id, stock, avg_cost FROM variants WHERE id = ?', [variantId]);
    if (!v) throw new AppError('Variant not found', 404);
    if (v.stock + change < 0) throw new AppError(`Cannot remove ${-change}; only ${v.stock} in stock`);
    if (change > 0 && d.unit_cost !== undefined && d.unit_cost !== null && d.unit_cost !== '') {
      const cost = nonNeg(d.unit_cost, 'Unit cost');
      const prev = Math.max(v.stock, 0);
      const avg = (prev * v.avg_cost + change * cost) / (prev + change);
      await x.run('UPDATE variants SET avg_cost = ? WHERE id = ?', [r4(avg), variantId]);
    }
    await moveStock(x, variantId, change, reason, 'adjustment', null, str(d.note));
    return x.get(`${VARIANT_SELECT} WHERE v.id = ?`, [variantId]);
  });
}

async function stockMovements({ variant_id, limit = 200 } = {}) {
  const args = [];
  let where = '';
  if (variant_id) { where = 'WHERE m.variant_id = ?'; args.push(variant_id); }
  args.push(Math.min(int(limit, 200), 1000));
  const rows = await db.all(`SELECT m.*, p.name AS product_name, s.name AS size, c.name AS color
    FROM stock_movements m JOIN variants v ON v.id = m.variant_id JOIN products p ON p.id = v.product_id
    LEFT JOIN sizes s ON s.id = v.size_id LEFT JOIN colors c ON c.id = v.color_id
    ${where} ORDER BY m.id DESC LIMIT ?`, args);
  return rows.map(r => ({ ...r, label: variantLabel(r) }));
}

// ---------- purchases ----------
async function createPurchase(d) {
  const items = Array.isArray(d.items) ? d.items : [];
  if (!items.length) throw new AppError('Add at least one item');
  return db.tx(async x => {
    const supplierId = d.supplier_id ? await mustExist(x, 'suppliers', Number(d.supplier_id), 'Supplier') : null;
    const { currency, rate } = await resolveRate(x, d.currency, d.exchange_rate);
    const date = isoDate(d.date);
    const extra = nonNeg(num(d.extra_costs), 'Extra costs');
    const lines = items.map((it, i) => ({
      variant_id: Number(req(it.variant_id, `Item ${i + 1} variant`)),
      quantity: posInt(it.quantity, `Item ${i + 1} quantity`),
      unit_cost: nonNeg(it.unit_cost, `Item ${i + 1} unit cost`),
    }));
    const subtotal = lines.reduce((s, l) => s + l.quantity * l.unit_cost, 0);
    const totalQty = lines.reduce((s, l) => s + l.quantity, 0);
    const total = subtotal + extra;
    const pid = (await x.run(`INSERT INTO purchases (supplier_id, date, reference, currency, exchange_rate, subtotal, extra_costs, total, total_base, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [supplierId, date, str(d.reference), currency, rate, r2(subtotal), r2(extra), r2(total), r2(total * rate), str(d.notes)])).lastId;
    for (const l of lines) {
      const v = await x.get('SELECT id, stock, avg_cost FROM variants WHERE id = ?', [l.variant_id]);
      if (!v) throw new AppError(`Variant #${l.variant_id} not found`, 404);
      // Extra costs (shipping, customs...) are allocated by line value, or by quantity if all costs are zero.
      const share = subtotal > 0 ? (l.unit_cost / subtotal) * extra : extra / totalQty;
      const landed = r4((l.unit_cost + share) * rate);
      const prev = Math.max(v.stock, 0);
      const avg = (prev * v.avg_cost + l.quantity * landed) / (prev + l.quantity);
      await x.run('UPDATE variants SET avg_cost = ? WHERE id = ?', [r4(avg), v.id]);
      await x.run('INSERT INTO purchase_items (purchase_id, variant_id, quantity, unit_cost, landed_unit_cost_base) VALUES (?, ?, ?, ?, ?)', [pid, v.id, l.quantity, l.unit_cost, landed]);
      await moveStock(x, v.id, l.quantity, 'purchase', 'purchase', pid);
    }
    return getPurchase(pid, x);
  });
}

async function getPurchase(id, x = db) {
  const p = await x.get('SELECT p.*, s.name AS supplier FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ?', [id]);
  if (!p) throw new AppError('Purchase not found', 404);
  p.items = (await x.all(`SELECT i.*, pr.name AS product_name, sz.name AS size, c.name AS color
    FROM purchase_items i JOIN variants v ON v.id = i.variant_id JOIN products pr ON pr.id = v.product_id
    LEFT JOIN sizes sz ON sz.id = v.size_id LEFT JOIN colors c ON c.id = v.color_id WHERE i.purchase_id = ?`, [id]))
    .map(i => ({ ...i, label: variantLabel(i) }));
  return p;
}

async function listPurchases({ from, to, supplier_id, limit = 500 } = {}) {
  const where = [], args = [];
  if (from) { where.push('p.date >= ?'); args.push(from); }
  if (to) { where.push('p.date <= ?'); args.push(to); }
  if (supplier_id) { where.push('p.supplier_id = ?'); args.push(supplier_id); }
  args.push(Math.min(int(limit, 500), 2000));
  return db.all(`SELECT p.*, s.name AS supplier, (SELECT SUM(quantity) FROM purchase_items WHERE purchase_id = p.id) AS units
    FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY p.date DESC, p.id DESC LIMIT ?`, args);
}

async function deletePurchase(id) {
  return db.tx(async x => {
    const p = await getPurchase(id, x);
    for (const it of p.items) {
      const v = await x.get('SELECT stock, avg_cost FROM variants WHERE id = ?', [it.variant_id]);
      if (v.stock < it.quantity) throw new AppError(`Cannot delete: ${it.product_name} (${it.label}) has only ${v.stock} left of the ${it.quantity} purchased — some were already sold.`);
      const remaining = v.stock - it.quantity;
      const avg = remaining > 0 ? Math.max(0, (v.stock * v.avg_cost - it.quantity * it.landed_unit_cost_base) / remaining) : v.avg_cost;
      await x.run('UPDATE variants SET avg_cost = ? WHERE id = ?', [r4(avg), it.variant_id]);
      await moveStock(x, it.variant_id, -it.quantity, 'purchase deleted', 'purchase', p.id);
    }
    await x.run('DELETE FROM purchase_items WHERE purchase_id = ?', [id]);
    await x.run('DELETE FROM purchases WHERE id = ?', [id]);
    return { deleted: Number(id) };
  });
}

// ---------- sales ----------
async function createSale(d) {
  const items = Array.isArray(d.items) ? d.items : [];
  if (!items.length) throw new AppError('Add at least one item');
  return db.tx(async x => {
    const eventId = d.event_id ? await mustExist(x, 'events', Number(d.event_id), 'Event') : null;
    const { currency, rate } = await resolveRate(x, d.currency, d.exchange_rate);
    const date = isoDate(d.date);
    const discount = nonNeg(num(d.discount), 'Discount');
    const shipping = nonNeg(num(d.shipping_fee), 'Shipping fee');
    const lines = [];
    const seen = new Map();
    for (const [i, it] of items.entries()) {
      const variantId = Number(req(it.variant_id, `Item ${i + 1} variant`));
      const qty = posInt(it.quantity, `Item ${i + 1} quantity`);
      const v = await x.get(`${VARIANT_SELECT} WHERE v.id = ?`, [variantId]);
      if (!v) throw new AppError(`Variant #${variantId} not found`, 404);
      const already = seen.get(variantId) || 0;
      if (v.stock < already + qty) throw new AppError(`Not enough stock for ${v.product_name} (${variantLabel(v)}): ${v.stock} available, ${already + qty} requested`);
      seen.set(variantId, already + qty);
      // Default price is stored in base currency; convert into the sale currency.
      const price = it.unit_price === undefined || it.unit_price === null || it.unit_price === ''
        ? r2(v.effective_price / rate) : nonNeg(it.unit_price, `Item ${i + 1} price`);
      lines.push({ v, qty, price });
    }
    const subtotal = lines.reduce((s, l) => s + l.qty * l.price, 0);
    if (discount > subtotal) throw new AppError('Discount cannot exceed the subtotal');
    const total = subtotal - discount + shipping;
    const cogs = lines.reduce((s, l) => s + l.qty * l.v.avg_cost, 0);
    const sid = (await x.run(`INSERT INTO sales (date, customer_name, channel, event_id, payment_method, currency, exchange_rate, subtotal, discount, shipping_fee, total, total_base, cogs_base, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [date, str(d.customer_name), str(d.channel), eventId, str(d.payment_method), currency, rate, r2(subtotal), r2(discount), r2(shipping), r2(total), r2(total * rate), r2(cogs), str(d.notes)])).lastId;
    for (const l of lines) {
      await x.run('INSERT INTO sale_items (sale_id, variant_id, quantity, unit_price, unit_cost_base) VALUES (?, ?, ?, ?, ?)', [sid, l.v.id, l.qty, l.price, l.v.avg_cost]);
      await moveStock(x, l.v.id, -l.qty, 'sale', 'sale', sid);
    }
    return getSale(sid, x);
  });
}

async function getSale(id, x = db) {
  const s = await x.get('SELECT s.*, e.name AS event_name FROM sales s LEFT JOIN events e ON e.id = s.event_id WHERE s.id = ?', [id]);
  if (!s) throw new AppError('Sale not found', 404);
  s.items = (await x.all(`SELECT i.*, pr.name AS product_name, sz.name AS size, c.name AS color, b.name AS brand
    FROM sale_items i JOIN variants v ON v.id = i.variant_id JOIN products pr ON pr.id = v.product_id
    LEFT JOIN brands b ON b.id = pr.brand_id
    LEFT JOIN sizes sz ON sz.id = v.size_id LEFT JOIN colors c ON c.id = v.color_id WHERE i.sale_id = ?`, [id]))
    .map(i => ({ ...i, label: variantLabel(i) }));
  s.profit_base = r2(s.total_base - s.cogs_base);
  return s;
}

async function listSales({ from, to, event_id, channel, limit = 500 } = {}) {
  const where = [], args = [];
  if (from) { where.push('s.date >= ?'); args.push(from); }
  if (to) { where.push('s.date <= ?'); args.push(to); }
  if (event_id) { where.push('s.event_id = ?'); args.push(event_id); }
  if (channel) { where.push('s.channel = ?'); args.push(channel); }
  args.push(Math.min(int(limit, 500), 2000));
  return db.all(`SELECT s.*, e.name AS event_name, ROUND(s.total_base - s.cogs_base, 2) AS profit_base,
      (SELECT SUM(quantity) FROM sale_items WHERE sale_id = s.id) AS units
    FROM sales s LEFT JOIN events e ON e.id = s.event_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY s.date DESC, s.id DESC LIMIT ?`, args);
}

async function deleteSale(id) {
  return db.tx(async x => {
    const s = await getSale(id, x);
    for (const it of s.items) {
      const v = await x.get('SELECT stock, avg_cost FROM variants WHERE id = ?', [it.variant_id]);
      const prev = Math.max(v.stock, 0);
      const avg = (prev * v.avg_cost + it.quantity * it.unit_cost_base) / (prev + it.quantity);
      await x.run('UPDATE variants SET avg_cost = ? WHERE id = ?', [r4(avg), it.variant_id]);
      await moveStock(x, it.variant_id, it.quantity, 'sale deleted', 'sale', s.id);
    }
    await x.run('DELETE FROM sale_items WHERE sale_id = ?', [id]);
    await x.run('DELETE FROM sales WHERE id = ?', [id]);
    return { deleted: Number(id) };
  });
}

// ---------- expenses ----------
const EXPENSE_CATEGORIES = ['Rent', 'Salaries', 'Marketing', 'Shipping', 'Packaging', 'Event fees', 'Utilities', 'Software', 'Bank & payment fees', 'Transport', 'Other'];

async function expenseValues(x, d) {
  const { currency, rate } = await resolveRate(x, d.currency, d.exchange_rate);
  const amount = nonNeg(req(d.amount, 'Amount'), 'Amount');
  return {
    date: isoDate(d.date), category: String(req(str(d.category), 'Category')), description: str(d.description),
    amount: r2(amount), currency, rate, amount_base: r2(amount * rate),
    event_id: d.event_id ? await mustExist(x, 'events', Number(d.event_id), 'Event') : null,
    supplier_id: d.supplier_id ? await mustExist(x, 'suppliers', Number(d.supplier_id), 'Supplier') : null,
  };
}
async function listExpenses({ from, to, category, event_id, limit = 1000 } = {}) {
  const where = [], args = [];
  if (from) { where.push('x.date >= ?'); args.push(from); }
  if (to) { where.push('x.date <= ?'); args.push(to); }
  if (category) { where.push('x.category = ?'); args.push(category); }
  if (event_id) { where.push('x.event_id = ?'); args.push(event_id); }
  args.push(Math.min(int(limit, 1000), 5000));
  return db.all(`SELECT x.*, e.name AS event_name, s.name AS supplier FROM expenses x
    LEFT JOIN events e ON e.id = x.event_id LEFT JOIN suppliers s ON s.id = x.supplier_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY x.date DESC, x.id DESC LIMIT ?`, args);
}
async function createExpense(d) {
  return db.tx(async x => {
    const v = await expenseValues(x, d);
    const id = (await x.run(`INSERT INTO expenses (date, category, description, amount, currency, exchange_rate, amount_base, event_id, supplier_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [v.date, v.category, v.description, v.amount, v.currency, v.rate, v.amount_base, v.event_id, v.supplier_id])).lastId;
    return x.get('SELECT * FROM expenses WHERE id = ?', [id]);
  });
}
async function updateExpense(id, d) {
  return db.tx(async x => {
    const v = await expenseValues(x, d);
    const r = await x.run(`UPDATE expenses SET date=?, category=?, description=?, amount=?, currency=?, exchange_rate=?, amount_base=?, event_id=?, supplier_id=? WHERE id=?`,
      [v.date, v.category, v.description, v.amount, v.currency, v.rate, v.amount_base, v.event_id, v.supplier_id, id]);
    if (!r.changes) throw new AppError('Expense not found', 404);
    return x.get('SELECT * FROM expenses WHERE id = ?', [id]);
  });
}
async function deleteExpense(id) {
  await db.run('DELETE FROM expenses WHERE id = ?', [id]);
  return { deleted: Number(id) };
}

// ---------- events ----------
const EVENT_COLS = ['name', 'type', 'location', 'start_date', 'end_date', 'budget', 'notes'];
function eventValues(d) {
  const start = isoDate(req(d.start_date, 'Start date'), 'Start date');
  const end = str(d.end_date) ? isoDate(d.end_date, 'End date') : null;
  if (end && end < start) throw new AppError('End date must be on or after the start date');
  return [String(req(str(d.name), 'Event name')), str(d.type), str(d.location), start, end, nonNeg(num(d.budget), 'Budget'), str(d.notes)];
}
const EVENT_SUMMARY = `
  SELECT e.*,
    COALESCE((SELECT SUM(total_base) FROM sales WHERE event_id = e.id), 0) AS revenue_base,
    COALESCE((SELECT SUM(cogs_base) FROM sales WHERE event_id = e.id), 0) AS cogs_base,
    COALESCE((SELECT SUM(amount_base) FROM expenses WHERE event_id = e.id), 0) AS expenses_base,
    (SELECT COUNT(*) FROM sales WHERE event_id = e.id) AS sale_count
  FROM events e`;
const withProfit = e => ({ ...e, profit_base: r2(e.revenue_base - e.cogs_base - e.expenses_base) });
async function listEvents() {
  return (await db.all(`${EVENT_SUMMARY} ORDER BY e.start_date DESC`)).map(withProfit);
}
async function getEvent(id) {
  const e = await db.get(`${EVENT_SUMMARY} WHERE e.id = ?`, [id]);
  if (!e) throw new AppError('Event not found', 404);
  return { ...withProfit(e), sales: await listSales({ event_id: id }), expenses: await listExpenses({ event_id: id }) };
}
async function createEvent(d) {
  const r = await db.run(`INSERT INTO events (${EVENT_COLS.join(',')}) VALUES (${EVENT_COLS.map(() => '?').join(',')})`, eventValues(d));
  return getEvent(r.lastId);
}
async function updateEvent(id, d) {
  const r = await db.run(`UPDATE events SET ${EVENT_COLS.map(c => `${c} = ?`).join(',')} WHERE id = ?`, [...eventValues(d), id]);
  if (!r.changes) throw new AppError('Event not found', 404);
  return getEvent(id);
}
async function deleteEvent(id) {
  await db.tx(async x => {
    await x.run('UPDATE sales SET event_id = NULL WHERE event_id = ?', [id]);
    await x.run('UPDATE expenses SET event_id = NULL WHERE event_id = ?', [id]);
    await x.run('DELETE FROM events WHERE id = ?', [id]);
  });
  return { deleted: Number(id) };
}

// ---------- reports ----------
function monthBounds(offset = 0) {
  const d = new Date();
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1));
  const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset + 1, 0));
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
}

async function profitAndLoss({ from, to } = {}) {
  from = from ? isoDate(from, 'From') : '0000-01-01';
  to = to ? isoDate(to, 'To') : '9999-12-31';
  const s = await db.get(`SELECT COUNT(*) AS sale_count, COALESCE(SUM(total_base),0) AS revenue, COALESCE(SUM(cogs_base),0) AS cogs,
      COALESCE(SUM(discount * exchange_rate),0) AS discounts, COALESCE(SUM(shipping_fee * exchange_rate),0) AS shipping_income,
      COALESCE((SELECT SUM(quantity) FROM sale_items i JOIN sales s2 ON s2.id = i.sale_id WHERE s2.date BETWEEN ? AND ?),0) AS units
    FROM sales WHERE date BETWEEN ? AND ?`, [from, to, from, to]);
  const exp = await db.all('SELECT category, ROUND(SUM(amount_base),2) AS total FROM expenses WHERE date BETWEEN ? AND ? GROUP BY category ORDER BY total DESC', [from, to]);
  const purchases = await db.get('SELECT COALESCE(SUM(total_base),0) AS total FROM purchases WHERE date BETWEEN ? AND ?', [from, to]);
  const expenses = exp.reduce((a, e) => a + e.total, 0);
  const gross = s.revenue - s.cogs;
  return {
    from: from === '0000-01-01' ? null : from, to: to === '9999-12-31' ? null : to,
    currency: await baseCurrency(),
    sale_count: s.sale_count, units_sold: s.units,
    revenue: r2(s.revenue), discounts: r2(s.discounts), shipping_income: r2(s.shipping_income),
    cogs: r2(s.cogs), gross_profit: r2(gross), gross_margin_pct: s.revenue ? r2((gross / s.revenue) * 100) : 0,
    expenses: r2(expenses), expenses_by_category: exp,
    net_profit: r2(gross - expenses), net_margin_pct: s.revenue ? r2(((gross - expenses) / s.revenue) * 100) : 0,
    purchases_spend: r2(purchases.total),
  };
}

// Item-level revenue allocates each sale's discount and shipping proportionally to its lines.
const ITEM_REVENUE = `(i.quantity * i.unit_price * s.exchange_rate * CASE WHEN s.subtotal > 0 THEN s.total / s.subtotal ELSE 1 END)`;

async function breakdown({ from, to, group_by = 'month' } = {}) {
  from = from ? isoDate(from, 'From') : '0000-01-01';
  to = to ? isoDate(to, 'To') : '9999-12-31';
  const args = [from, to];
  let rows;
  if (group_by === 'month') {
    const sales = await db.all(`SELECT substr(date,1,7) AS k, SUM(total_base) AS revenue, SUM(cogs_base) AS cogs, COUNT(*) AS sale_count FROM sales WHERE date BETWEEN ? AND ? GROUP BY k`, args);
    const exps = await db.all(`SELECT substr(date,1,7) AS k, SUM(amount_base) AS expenses FROM expenses WHERE date BETWEEN ? AND ? GROUP BY k`, args);
    const map = new Map();
    for (const r of sales) map.set(r.k, { key: r.k, revenue: r.revenue, cogs: r.cogs, expenses: 0, sale_count: r.sale_count });
    for (const r of exps) { const m = map.get(r.k) || { key: r.k, revenue: 0, cogs: 0, expenses: 0, sale_count: 0 }; m.expenses = r.expenses; map.set(r.k, m); }
    rows = [...map.values()].sort((a, b) => a.key.localeCompare(b.key));
  } else if (group_by === 'event') {
    rows = (await db.all(`${EVENT_SUMMARY} WHERE e.start_date BETWEEN ? AND ? ORDER BY e.start_date`, args))
      .map(e => ({ key: e.name, revenue: e.revenue_base, cogs: e.cogs_base, expenses: e.expenses_base, sale_count: e.sale_count }));
  } else {
    const keyExpr = {
      brand: "COALESCE(b.name, 'No brand')",
      product: 'pr.name',
      category: "COALESCE(pr.category, 'Uncategorized')",
      channel: "COALESCE(s.channel, 'Unspecified')",
    }[group_by];
    if (!keyExpr) throw new AppError('group_by must be one of month, brand, product, category, channel, event');
    rows = await db.all(`SELECT ${keyExpr} AS key, SUM(${ITEM_REVENUE}) AS revenue, SUM(i.quantity * i.unit_cost_base) AS cogs,
        SUM(i.quantity) AS units, COUNT(DISTINCT s.id) AS sale_count, 0 AS expenses
      FROM sale_items i JOIN sales s ON s.id = i.sale_id JOIN variants v ON v.id = i.variant_id
      JOIN products pr ON pr.id = v.product_id LEFT JOIN brands b ON b.id = pr.brand_id
      WHERE s.date BETWEEN ? AND ? GROUP BY key ORDER BY revenue DESC`, args);
  }
  return rows.map(r => ({
    ...r, revenue: r2(r.revenue), cogs: r2(r.cogs), expenses: r2(r.expenses || 0),
    gross_profit: r2(r.revenue - r.cogs), net_profit: r2(r.revenue - r.cogs - (r.expenses || 0)),
  }));
}

async function inventorySummary() {
  const t = await db.get(`SELECT COALESCE(SUM(v.stock),0) AS units, ROUND(COALESCE(SUM(v.stock * v.avg_cost),0),2) AS cost_value,
      ROUND(COALESCE(SUM(v.stock * COALESCE(v.price, p.default_price)),0),2) AS retail_value,
      COUNT(DISTINCT p.id) AS products, COUNT(v.id) AS variants,
      SUM(CASE WHEN v.stock <= p.reorder_level THEN 1 ELSE 0 END) AS low_stock_variants,
      SUM(CASE WHEN v.stock = 0 THEN 1 ELSE 0 END) AS out_of_stock_variants
    FROM variants v JOIN products p ON p.id = v.product_id WHERE p.active = 1`);
  return t;
}

async function dashboard() {
  const cur = monthBounds(0), prev = monthBounds(-1);
  const [thisMonth, lastMonth, inventory, allTime] = await Promise.all([profitAndLoss(cur), profitAndLoss(prev), inventorySummary(), profitAndLoss({})]);
  const start12 = monthBounds(-11).from;
  const months = await breakdown({ from: start12, to: cur.to, group_by: 'month' });
  const series = [];
  for (let i = -11; i <= 0; i++) {
    const k = monthBounds(i).from.slice(0, 7);
    series.push(months.find(m => m.key === k) || { key: k, revenue: 0, cogs: 0, expenses: 0, gross_profit: 0, net_profit: 0, sale_count: 0 });
  }
  const topProducts = (await breakdown({ ...cur, group_by: 'product' })).slice(0, 5);
  const lowStock = (await listInventory({ low_only: true })).slice(0, 8);
  const recentSales = await listSales({ limit: 6 });
  const upcomingEvents = (await db.all('SELECT * FROM events WHERE COALESCE(end_date, start_date) >= ? ORDER BY start_date LIMIT 5', [today()]));
  return { currency: await baseCurrency(), this_month: thisMonth, last_month: lastMonth, all_time: allTime, inventory, series, top_products: topProducts, low_stock: lowStock, recent_sales: recentSales, upcoming_events: upcomingEvents };
}

async function exportAll() {
  const tables = ['settings', 'currencies', 'brands', 'sizes', 'colors', 'suppliers', 'products', 'variants', 'events', 'purchases', 'purchase_items', 'sales', 'sale_items', 'expenses', 'stock_movements'];
  const out = { exported_at: new Date().toISOString(), app: 'O Brands Manager' };
  for (const t of tables) out[t] = await db.all(`SELECT * FROM ${t}`);
  return out;
}

module.exports = {
  AppError, EXPENSE_CATEGORIES, today, variantLabel,
  getSettings, updateSettings, baseCurrency, listCurrencies, upsertCurrency, deleteCurrency,
  listLookup, createLookup, updateLookup, deleteLookup,
  listSuppliers, createSupplier, updateSupplier, deleteSupplier,
  listProducts, getProduct, createProduct, updateProduct, deleteProduct, addVariant, updateVariant, deleteVariant,
  listInventory, adjustStock, stockMovements, inventorySummary,
  createPurchase, getPurchase, listPurchases, deletePurchase,
  createSale, getSale, listSales, deleteSale,
  listExpenses, createExpense, updateExpense, deleteExpense,
  listEvents, getEvent, createEvent, updateEvent, deleteEvent,
  profitAndLoss, breakdown, dashboard, exportAll,
};
