// One-time production setup, run in your own terminal:  node scripts/configure-netlify.js
// Asks for the Turso database URL and token (hidden input), checks the connection,
// and stores everything as Netlify environment variables. Secrets are never printed,
// except the setup token, which you need once to create the owner account.
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const readline = require('readline');

function ask(question, hidden = false) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) rl._writeToOutput = s => { if (s.includes(question)) rl.output.write(s); };
    rl.question(question, answer => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(answer.trim()); });
  });
}

function setEnv(key, value) {
  const cmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  execFileSync(cmd, ['netlify', 'env:set', key, value, '--force'], { stdio: ['ignore', 'ignore', 'inherit'], shell: process.platform === 'win32' });
  console.log(`  ✓ ${key} saved`);
}

(async () => {
  console.log('\nO Brands — connect the Turso database to Netlify\n');
  let url = await ask('Paste the Turso database URL (starts with libsql://): ');
  if (!/^libsql:\/\/[\w.-]+$/.test(url)) { console.error('That does not look like a libsql:// URL.'); process.exit(1); }
  const token = await ask('Paste the Turso database token (hidden): ', true);
  if (token.length < 20) { console.error('That token looks too short.'); process.exit(1); }

  process.stdout.write('Checking the connection… ');
  const { createClient } = require('@libsql/client/web');
  try {
    await createClient({ url, authToken: token }).execute('SELECT 1');
    console.log('connected.');
  } catch (e) {
    console.error(`failed: ${e.message}`);
    process.exit(1);
  }

  const setupToken = crypto.randomBytes(18).toString('base64url');
  setEnv('NODE_ENV', 'production');
  setEnv('DATABASE_URL', url);
  setEnv('DATABASE_AUTH_TOKEN', token);
  setEnv('SETUP_TOKEN', setupToken);

  console.log('\nDone. Your one-time SETUP TOKEN (needed once to create your owner account):\n');
  console.log(`    ${setupToken}\n`);
  console.log('Keep it private. It stops working once your owner account exists.\n');
})();
