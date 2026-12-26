// Tests the Claude Desktop (stdio) MCP server on a throwaway database.
const os = require('os'), fs = require('fs'), path = require('path');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'obrands-stdio-'));
  const transport = new StdioClientTransport({
    command: process.execPath, args: [path.join(__dirname, '..', 'src', 'mcp-stdio.js')],
    cwd: os.homedir(), env: { ...process.env, DATABASE_URL: `file:${path.join(dir, 't.db').split(path.sep).join('/')}` }, stderr: 'ignore',
  });
  const c = new Client({ name: 'stdio-test', version: '1' });
  await c.connect(transport);
  const parse = r => { if (r.isError) throw new Error(r.content[0].text); return JSON.parse(r.content[0].text); };
  const { tools } = await c.listTools();
  console.log('tools:', tools.length);
  const p = parse(await c.callTool({ name: 'create_product', arguments: { name: 'Test Tee', default_price: 500, sizes: ['M'], colors: ['Black'] } }));
  parse(await c.callTool({ name: 'adjust_stock', arguments: { variant_id: p.variants[0].id, change: 5, reason: 'opening stock', unit_cost: 200 } }));
  const s = parse(await c.callTool({ name: 'record_sale', arguments: { items: [{ variant_id: p.variants[0].id, quantity: 2 }] } }));
  const o = parse(await c.callTool({ name: 'get_business_overview', arguments: {} }));
  console.log('sale total', s.total_base, '| profit', s.profit_base, '| month revenue', o.this_month.revenue);
  if (s.total_base !== 1000 || s.profit_base !== 600 || o.this_month.revenue !== 1000) throw new Error('unexpected values');
  await c.close();
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log('STDIO MCP OK');
})().catch(e => { console.error('STDIO MCP FAILED:', e.message); process.exit(1); });
