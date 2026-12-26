// Local MCP server for Claude Desktop (stdio). Claude Desktop starts this process itself;
// it reads and writes the same local database as the web app. No network, no login needed.
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { migrate } = require('./db');
const { buildServer } = require('./mcp');

migrate()
  .then(() => buildServer().connect(new StdioServerTransport()))
  .then(() => console.error('[obrands] MCP server ready (stdio)'))
  .catch(err => { console.error('[obrands] failed to start:', err); process.exit(1); });
