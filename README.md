# O Brands Manager

A private, single-owner business management system for O Brands: products, brands, sizes, colors, inventory, suppliers, purchases, sales, expenses, events, and profit reports. It reports in EGP and supports foreign currencies. It also includes a secure **remote MCP server**, so Claude can read and record business data.

![Dashboard with demo data](docs/dashboard.png)

*The screenshot shows made-up demo data.*

## Features

- **Dashboard**: this month compared with last month (revenue, gross profit, expenses, net profit), inventory value, low stock, a 12-month trend, top products, and upcoming events.
- **Products and variants**: each size × color combination is a stock-tracked variant, with an optional SKU and price override for each variant.
- **Inventory**: stock per variant, valued at weighted-average landed cost. Includes stock adjustments (opening stock, damage, count corrections) and a full movement history.
- **Purchases**: supplier invoices in any currency. Extra costs such as shipping and customs are spread across the items and included in their cost.
- **Sales**: multi-item sales with channel, payment method, discount, shipping, and an optional event link. Each sale stores the cost of goods at the time of sale, so profit is accurate. Overselling is blocked.
- **Expenses**: categorized, in any currency, and can be linked to an event or supplier.
- **Events**: bazaars, pop-ups, and launches, each with its own revenue, costs, budget tracking, and profit.
- **Reports**: P&L for any period, plus breakdowns by month, brand, product, category, channel, or event. Reports can be exported to CSV.
- **Currencies**: EGP is the base currency. Each transaction stores the exchange rate used at the time, so later rate changes never alter past reports.
- **Security**:
  - scrypt password hashing
  - HttpOnly session cookies with CSRF tokens
  - login throttling
  - strict security headers (CSP)
  - a `SETUP_TOKEN` that protects first-run setup in production
- **Backup**: a one-click full JSON export from Settings.

## Stack

- Node.js 20+ with Express 5
- libSQL/SQLite through `@libsql/client`: a local file in development, a hosted [Turso](https://turso.tech) database in production
- A vanilla-JS single-page app with no build step, and Chart.js for charts
- MCP: Streamable HTTP at `/mcp`, protected by an OAuth 2.1 authorization server with dynamic client registration, PKCE, refresh-token rotation, and revocation. Approving a connection requires the owner's email and password.

## Run locally

```bash
npm install
npm start            # http://localhost:3000
npm test             # end-to-end smoke test on a throwaway database
```

On first visit you create the owner account. Locally, no setup token is needed unless you set `SETUP_TOKEN`.

## Deploy (Render + Turso, free tier)

1. **Database**: create a Turso database at <https://app.turso.tech>, then copy its `libsql://…` URL and an auth token. With the Turso CLI:
   ```bash
   turso db create obrands
   turso db show obrands --url
   turso db tokens create obrands
   ```
2. **Code**: fork this repository, or push it to your own.
3. **App**: in Render, choose **New → Blueprint** (<https://dashboard.render.com/blueprints>) and pick the repository. `render.yaml` configures everything. When prompted, enter `DATABASE_URL` and `DATABASE_AUTH_TOKEN`. Render generates `SETUP_TOKEN`, which you can find under the service's **Environment** tab.
4. Open `https://<your-service>.onrender.com`, create the owner account with the setup token, and sign in. Tables are created automatically on first start.

Notes:
- Render's free plan sleeps after 15 minutes without traffic, so the first request afterwards takes about 30–60 s. The Claude connector can time out during that wake-up. Use the **Starter** plan if you want it always on.
- Other hosts work too: the `Dockerfile` runs anywhere, including Railway, Fly.io, and a VPS. `PUBLIC_URL` is detected automatically on Render, Railway, and Fly. Elsewhere, set it to your HTTPS address. To use a SQLite file instead of Turso, mount a persistent volume and set `DATABASE_URL=file:/data/obrands.db`.

## Connect Claude (remote MCP)

1. After deploying, open <https://claude.ai/settings/connectors> and choose **Add custom connector**.
2. Enter a name, for example **O Brands**, and the URL `https://<your-app>/mcp`, then click **Add** and **Connect**.
3. A consent page from your app opens. Enter your owner email and password, then click **Approve**.
4. In a chat, enable the connector from the tools menu and ask things like "How did we do this month?" or "Record a sale of 2 black M tees on Instagram".

To see connected apps or revoke them, go to **Settings → Claude connection**. Changing your password also disconnects Claude.

### MCP tools

| Kind | Tools |
| --- | --- |
| Read | `get_business_overview`, `profit_report`, `search_products`, `get_product`, `list_inventory`, `list_sales`, `get_sale`, `list_purchases`, `get_purchase`, `list_expenses`, `list_events`, `get_event`, `list_reference_data`, `stock_movements` |
| Write | `create_brand`, `create_supplier`, `create_product`, `add_product_variant`, `update_product_pricing`, `adjust_stock`, `record_purchase`, `record_sale`, `record_expense`, `create_event`, `set_exchange_rate` |

Deletions are only possible in the web app, on purpose.

## Environment variables

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | `libsql://…` (Turso) or `file:./data/obrands.db` (default) |
| `DATABASE_AUTH_TOKEN` | Turso auth token |
| `SETUP_TOKEN` | Required in production to create the owner account |
| `PUBLIC_URL` | Public HTTPS base URL (auto-detected on Render, Railway, and Fly) |
| `PORT` | HTTP port (default 3000) |
| `NODE_ENV` | `production` enables secure cookies, HSTS, and the setup lock |
