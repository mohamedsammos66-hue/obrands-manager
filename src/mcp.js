// Remote MCP server (Streamable HTTP, stateless) exposing O Brands to Claude.
// Read tools and create/record tools only; deletions stay in the web app on purpose.
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { z } = require('zod');
const S = require('./services');

const READ = { readOnlyHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

const ok = data => ({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });
const wrap = fn => async args => {
  try { return ok(await fn(args || {})); } catch (e) {
    return { isError: true, content: [{ type: 'text', text: e instanceof S.AppError ? e.message : `Error: ${e.message}` }] };
  }
};

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Date as YYYY-MM-DD');
const currency = z.string().length(3).optional().describe('ISO currency code, e.g. EGP, USD. Defaults to EGP (base currency).');
const rate = z.number().positive().optional().describe('Units of base currency (EGP) per 1 unit of the currency. Omit to use the saved rate.');

function buildServer() {
  const server = new McpServer(
    { name: 'obrands', version: '1.0.0' },
    { instructions: 'O Brands business management system. Money values ending in _base are in the base reporting currency (EGP). Stock is tracked per product variant (size/color); use search_products or list_inventory to find variant_id values before recording sales or purchases. Confirm details with the user before recording transactions.' },
  );
  const tool = (name, description, inputSchema, annotations, fn) =>
    server.registerTool(name, { description, inputSchema, annotations }, wrap(fn));

  // ----- read -----
  tool('get_business_overview', 'Dashboard snapshot: this month vs last month P&L, all-time totals, inventory value, low stock, recent sales, upcoming events, 12-month trend.', {}, READ, () => S.dashboard());

  tool('profit_report', 'Profit & loss for a date range (revenue, COGS, gross profit, expenses by category, net profit) plus an optional breakdown.', {
    from: dateStr.optional(), to: dateStr.optional(),
    group_by: z.enum(['month', 'brand', 'product', 'category', 'channel', 'event']).optional().describe('Optional breakdown dimension'),
  }, READ, async a => ({ summary: await S.profitAndLoss(a), breakdown: a.group_by ? await S.breakdown(a) : undefined }));

  tool('search_products', 'Search products by name, SKU, brand or category. Returns products with total stock.', {
    search: z.string().optional(), brand_id: z.number().int().optional(), include_inactive: z.boolean().optional(),
  }, READ, a => S.listProducts(a));

  tool('get_product', 'Full product details including every variant (variant_id, size, color, stock, average cost, price).', {
    product_id: z.number().int(),
  }, READ, a => S.getProduct(a.product_id));

  tool('list_inventory', 'Stock levels per variant with cost and value. Set low_only to see items at or below reorder level.', {
    search: z.string().optional(), brand_id: z.number().int().optional(), low_only: z.boolean().optional(),
  }, READ, a => S.listInventory(a));

  tool('list_sales', 'List sales, newest first.', {
    from: dateStr.optional(), to: dateStr.optional(), event_id: z.number().int().optional(), channel: z.string().optional(), limit: z.number().int().max(500).optional(),
  }, READ, a => S.listSales({ limit: 100, ...a }));
  tool('get_sale', 'One sale with its line items.', { sale_id: z.number().int() }, READ, a => S.getSale(a.sale_id));

  tool('list_purchases', 'List stock purchases from suppliers, newest first.', {
    from: dateStr.optional(), to: dateStr.optional(), supplier_id: z.number().int().optional(), limit: z.number().int().max(500).optional(),
  }, READ, a => S.listPurchases({ limit: 100, ...a }));
  tool('get_purchase', 'One purchase with its line items and landed costs.', { purchase_id: z.number().int() }, READ, a => S.getPurchase(a.purchase_id));

  tool('list_expenses', 'List expenses, newest first.', {
    from: dateStr.optional(), to: dateStr.optional(), category: z.string().optional(), event_id: z.number().int().optional(),
  }, READ, a => S.listExpenses({ limit: 200, ...a }));

  tool('list_events', 'All events (bazaars, pop-ups, launches) with revenue, costs and profit.', {}, READ, () => S.listEvents());
  tool('get_event', 'One event with its sales, expenses and profit.', { event_id: z.number().int() }, READ, a => S.getEvent(a.event_id));

  tool('list_reference_data', 'Brands, sizes, colors, suppliers, currencies and expense categories.', {}, READ, async () => ({
    brands: await S.listLookup('brands'), sizes: await S.listLookup('sizes'), colors: await S.listLookup('colors'),
    suppliers: await S.listSuppliers(), currencies: await S.listCurrencies(), expense_categories: S.EXPENSE_CATEGORIES,
  }));

  tool('stock_movements', 'Stock movement history (purchases, sales, adjustments).', {
    variant_id: z.number().int().optional(), limit: z.number().int().max(500).optional(),
  }, READ, a => S.stockMovements({ limit: 100, ...a }));

  // ----- write -----
  tool('create_brand', 'Create a brand.', { name: z.string().min(1), description: z.string().optional() }, WRITE, a => S.createLookup('brands', a));

  tool('create_supplier', 'Create a supplier.', {
    name: z.string().min(1), contact_name: z.string().optional(), phone: z.string().optional(), email: z.string().optional(),
    address: z.string().optional(), country: z.string().optional(), currency: z.string().length(3).optional(), notes: z.string().optional(),
  }, WRITE, a => S.createSupplier(a));

  tool('create_product', 'Create a product. Variants are generated from sizes × colors (names are created if new), or pass explicit variants. Prices are in EGP.', {
    name: z.string().min(1), sku: z.string().optional(), brand_name: z.string().optional().describe('Brand name; created if it does not exist'),
    category: z.string().optional(), description: z.string().optional(),
    default_price: z.number().min(0).describe('Selling price in EGP'), reorder_level: z.number().int().min(0).optional(),
    sizes: z.array(z.string()).optional(), colors: z.array(z.string()).optional(),
    variants: z.array(z.object({ size: z.string().optional(), color: z.string().optional(), sku: z.string().optional(), price: z.number().min(0).optional() })).optional(),
  }, WRITE, a => S.createProduct(a));

  tool('add_product_variant', 'Add a size/color variant to an existing product.', {
    product_id: z.number().int(), size: z.string().optional(), color: z.string().optional(), sku: z.string().optional(), price: z.number().min(0).optional(),
  }, WRITE, a => S.addVariant(a.product_id, a));

  tool('update_product_pricing', 'Change a product\'s selling price (EGP) and/or reorder level.', {
    product_id: z.number().int(), default_price: z.number().min(0).optional(), reorder_level: z.number().int().min(0).optional(),
  }, WRITE, async a => {
    const p = await S.getProduct(a.product_id);
    return S.updateProduct(a.product_id, { ...p, default_price: a.default_price ?? p.default_price, reorder_level: a.reorder_level ?? p.reorder_level });
  });

  tool('adjust_stock', 'Manually adjust stock for a variant (opening stock, damage, count correction). For positive changes, unit_cost (EGP) updates average cost.', {
    variant_id: z.number().int(), change: z.number().int().refine(n => n !== 0, 'must be non-zero'),
    reason: z.enum(['opening stock', 'count correction', 'damaged', 'lost', 'returned', 'gift/sample', 'adjustment']).optional(),
    unit_cost: z.number().min(0).optional(), note: z.string().optional(),
  }, WRITE, a => S.adjustStock(a));

  tool('record_purchase', 'Record a stock purchase from a supplier. Increases stock and updates weighted average cost; extra costs (shipping, customs) are spread across items.', {
    supplier_id: z.number().int().optional(), date: dateStr.optional(), reference: z.string().optional(),
    currency, exchange_rate: rate, extra_costs: z.number().min(0).optional(), notes: z.string().optional(),
    items: z.array(z.object({ variant_id: z.number().int(), quantity: z.number().int().positive(), unit_cost: z.number().min(0).describe('Cost per unit in the purchase currency') })).min(1),
  }, WRITE, a => S.createPurchase(a));

  tool('record_sale', 'Record a sale. Decreases stock and snapshots cost for profit. unit_price defaults to the product price.', {
    date: dateStr.optional(), customer_name: z.string().optional(),
    channel: z.string().optional().describe('e.g. Instagram, Website, Store, Event, WhatsApp'),
    event_id: z.number().int().optional(), payment_method: z.string().optional(),
    currency, exchange_rate: rate, discount: z.number().min(0).optional(), shipping_fee: z.number().min(0).optional(), notes: z.string().optional(),
    items: z.array(z.object({ variant_id: z.number().int(), quantity: z.number().int().positive(), unit_price: z.number().min(0).optional() })).min(1),
  }, WRITE, a => S.createSale(a));

  tool('record_expense', 'Record a business expense.', {
    date: dateStr.optional(), category: z.string().describe(`One of: ${S.EXPENSE_CATEGORIES.join(', ')} (or a custom category)`),
    amount: z.number().min(0), currency, exchange_rate: rate, description: z.string().optional(),
    event_id: z.number().int().optional(), supplier_id: z.number().int().optional(),
  }, WRITE, a => S.createExpense(a));

  tool('create_event', 'Create an event (bazaar, pop-up, launch, exhibition).', {
    name: z.string().min(1), type: z.string().optional(), location: z.string().optional(),
    start_date: dateStr, end_date: dateStr.optional(), budget: z.number().min(0).optional(), notes: z.string().optional(),
  }, WRITE, a => S.createEvent(a));

  tool('set_exchange_rate', 'Add a currency or update its exchange rate (EGP per 1 unit).', {
    code: z.string().length(3), name: z.string().optional(), rate_to_base: z.number().positive(),
  }, WRITE, a => S.upsertCurrency(a));

  return server;
}

async function handleMcp(req, res) {
  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => { transport.close(); server.close(); });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}

module.exports = { handleMcp, buildServer };
