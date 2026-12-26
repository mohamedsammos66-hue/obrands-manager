// Netlify build step: copy the Chart.js bundle into the static site.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const src = path.join(root, 'node_modules', 'chart.js', 'dist', 'chart.umd.min.js');
const dest = path.join(root, 'public', 'vendor', 'chart.umd.js');
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.copyFileSync(src, dest);
console.log('Copied Chart.js to public/vendor');
