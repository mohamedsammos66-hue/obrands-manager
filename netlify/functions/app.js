// Netlify Function: runs the whole Express app (API, OAuth, MCP) serverlessly.
const serverless = require('serverless-http');
process.env.TRUST_PROXY = process.env.TRUST_PROXY || '1'; // behind Netlify's proxy
const { app, ready } = require('../../src/app');

const handler = serverless(app);
const PREFIX = '/.netlify/functions/app';

exports.handler = async (event, context) => {
  // Requests arrive via rewrites in netlify.toml; restore the original path for Express.
  if (event.path && event.path.startsWith(PREFIX)) event.path = event.path.slice(PREFIX.length) || '/';
  await ready();
  return handler(event, context);
};
