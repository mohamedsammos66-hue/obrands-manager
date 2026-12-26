// Long-running server entry (local, Docker, Railway, Render…). Netlify uses netlify/functions/app.js.
const { app, ready, PUBLIC_URL, PORT, mcpUrl } = require('./app');

ready().then(() => {
  const host = process.env.HOST || (process.env.LOCAL_NO_LOGIN === '1' ? '127.0.0.1' : undefined);
  app.listen(PORT, host, () => {
    console.log(`O Brands running at ${PUBLIC_URL}`);
    console.log(`MCP endpoint: ${mcpUrl.href}`);
  });
}).catch(err => { console.error('Failed to start:', err.message || err); process.exit(1); });
