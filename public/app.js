/* O Brands Manager — single-page app (no build step). */
'use strict';

// ---------------- utilities ----------------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const todayISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

const state = { csrf: null, base: 'EGP', settings: {}, currencies: [], me: null, charts: [] };

const fmt = {
  money(n, cur) {
    cur = cur || state.base;
    try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: cur, currencyDisplay: 'code', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(n) || 0).replace(/ /g, ' '); }
    catch { return `${cur} ${(Number(n) || 0).toFixed(2)}`; }
  },
  num: n => new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(Number(n) || 0),
  pct: n => `${(Number(n) || 0).toFixed(1)}%`,
  date: d => d ? new Date(d + (d.length === 10 ? 'T00:00:00' : 'Z')).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—',
  month: k => new Date(k + '-01T00:00:00').toLocaleDateString('en-GB', { month: 'short', year: '2-digit' }),
};

async function api(path, { method = 'GET', body } = {}) {
  const opts = { method, headers: {}, credentials: 'same-origin' };
  if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  if (method !== 'GET' && state.csrf) opts.headers['X-CSRF-Token'] = state.csrf;
  const res = await fetch('/api' + path, opts);
  let data = null;
  try { data = await res.json(); } catch {}
  if (res.status === 401 && !path.startsWith('/auth/')) { state.csrf = null; renderAuth(); throw new Error('Signed out'); }
  if (!res.ok) throw new Error((data && data.error) || `Request failed (${res.status})`);
  return data;
}

function toast(msg, type = '') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), type === 'error' ? 5000 : 2800);
}

const ICONS = {
  dashboard: 'M3 13h8V3H3zm0 8h8v-6H3zm10 0h8V11h-8zm0-18v6h8V3z',
  sales: 'M7 18c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zM1 2v2h2l3.6 7.59-1.35 2.45C4.52 15.37 5.48 17 7 17h12v-2H7.42a.25.25 0 0 1-.22-.37L8.1 13h7.45c.75 0 1.41-.41 1.75-1.03L21 4H5.21l-.94-2H1zm16 16c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z',
  purchases: 'M20 8h-3V4H3c-1.1 0-2 .9-2 2v11h2c0 1.66 1.34 3 3 3s3-1.34 3-3h6c0 1.66 1.34 3 3 3s3-1.34 3-3h2v-5l-3-4zM6 18.5c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm13.5-9 1.96 2.5H17V9.5h2.5zm-1.5 9c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5z',
  inventory: 'M20 2H4c-1 0-2 .9-2 2v3.01c0 .72.43 1.34 1 1.69V20c0 1.1 1.1 2 2 2h14c.9 0 2-.9 2-2V8.7c.57-.35 1-.97 1-1.69V4c0-1.1-1-2-2-2zm-5 12H9v-2h6v2zm5-7H4V4h16v3z',
  products: 'M21.6 18.2 13 11.75v-.91c1.65-.49 2.8-2.17 2.43-4.05-.26-1.31-1.3-2.4-2.61-2.7C10.54 3.57 8.5 5.3 8.5 7.5h2c0-.83.67-1.5 1.5-1.5s1.5.67 1.5 1.5c0 .84-.69 1.52-1.53 1.5-.54-.01-.97.45-.97.99v1.76L2.4 18.2c-.77.58-.36 1.8.6 1.8h18c.96 0 1.37-1.22.6-1.8zM6 18l6-4.5 6 4.5H6z',
  expenses: 'M11.8 10.9c-2.27-.59-3-1.2-3-2.15 0-1.09 1.01-1.85 2.7-1.85 1.78 0 2.44.85 2.5 2.1h2.21c-.07-1.72-1.12-3.3-3.21-3.81V3h-3v2.16c-1.94.42-3.5 1.68-3.5 3.61 0 2.31 1.91 3.46 4.7 4.13 2.5.6 3 1.48 3 2.41 0 .69-.49 1.79-2.7 1.79-2.06 0-2.87-.92-2.98-2.1h-2.2c.12 2.19 1.76 3.42 3.68 3.83V21h3v-2.15c1.95-.37 3.5-1.5 3.5-3.55 0-2.84-2.43-3.81-4.7-4.4z',
  events: 'M17 12h-5v5h5v-5zM16 1v2H8V1H6v2H5c-1.11 0-1.99.9-1.99 2L3 19a2 2 0 0 0 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2h-1V1h-2zm3 18H5V8h14v11z',
  reports: 'M5 9.2h3V19H5zM10.6 5h2.8v14h-2.8zm5.6 8H19v6h-2.8z',
  suppliers: 'M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z',
  catalog: 'M21.41 11.58l-9-9C12.05 2.22 11.55 2 11 2H4c-1.1 0-2 .9-2 2v7c0 .55.22 1.05.59 1.42l9 9c.36.36.86.58 1.41.58.55 0 1.05-.22 1.41-.59l7-7c.37-.36.59-.86.59-1.41 0-.55-.23-1.06-.59-1.42zM5.5 7C4.67 7 4 6.33 4 5.5S4.67 4 5.5 4 7 4.67 7 5.5 6.33 7 5.5 7z',
  settings: 'M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.488.488 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.484.484 0 0 0-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z',
  menu: 'M3 18h18v-2H3v2zm0-5h18v-2H3v2zm0-7v2h18V6H3z',
};
const icon = name => `<svg class="ico" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;

// ---------------- forms & modals ----------------
// field: {name, label, type, options:[{value,label}], required, step, min, full, hint, placeholder}
function fieldHTML(f, v) {
  const val = v ?? f.value ?? '';
  const req = f.required ? 'required' : '';
  const cls = f.full ? 'full' : '';
  const hint = f.hint ? `<span class="hint">${esc(f.hint)}</span>` : '';
  if (f.type === 'select') {
    const opts = (f.options || []).map(o => `<option value="${esc(o.value)}" ${String(o.value) === String(val) ? 'selected' : ''}>${esc(o.label)}</option>`).join('');
    return `<label class="${cls}">${esc(f.label)}<select name="${f.name}" ${req}>${opts}</select>${hint}</label>`;
  }
  if (f.type === 'textarea') return `<label class="${cls}">${esc(f.label)}<textarea name="${f.name}" ${req} placeholder="${esc(f.placeholder || '')}">${esc(val)}</textarea>${hint}</label>`;
  if (f.type === 'checks') {
    const sel = new Set((val || []).map(String));
    const chips = (f.options || []).map(o => `<label class="chip">${o.hex ? `<span class="swatch" style="background:${esc(o.hex)}"></span>` : ''}<input type="checkbox" name="${f.name}" value="${esc(o.value)}" ${sel.has(String(o.value)) ? 'checked' : ''}>${esc(o.label)}</label>`).join('');
    return `<div class="${cls} stack" style="gap:6px"><span style="font-size:12.5px;font-weight:550;color:var(--ink-2)">${esc(f.label)}</span><div class="chips">${chips || '<span class="muted small">None yet</span>'}</div>${hint}</div>`;
  }
  const type = f.type || 'text';
  const extra = type === 'number' ? `step="${f.step ?? 'any'}" ${f.min !== undefined ? `min="${f.min}"` : ''}` : '';
  return `<label class="${cls}">${esc(f.label)}<input name="${f.name}" type="${type}" value="${esc(val)}" ${req} ${extra} placeholder="${esc(f.placeholder || '')}" ${f.autocomplete ? `autocomplete="${f.autocomplete}"` : ''}>${hint}</label>`;
}
const formGrid = (fields, values = {}) => `<div class="form-grid">${fields.map(f => fieldHTML(f, values[f.name])).join('')}</div>`;

function readForm(form, fields) {
  const out = {};
  for (const f of fields) {
    if (f.type === 'checks') { out[f.name] = $$(`input[name="${f.name}"]:checked`, form).map(i => i.value); continue; }
    const el = form.elements[f.name];
    if (!el) continue;
    const v = el.value.trim();
    out[f.name] = f.type === 'number' ? (v === '' ? null : Number(v)) : v;
  }
  return out;
}

// Opens a modal containing a form. onSubmit(form) may throw to show an error; resolves on success.
function openModal({ title, body, submitLabel = 'Save', wide = false, onSubmit, onOpen, footer }) {
  const root = $('#modal-root');
  root.innerHTML = `<div class="modal-backdrop"><form class="modal ${wide ? 'wide' : ''}" novalidate>
    <div class="modal-head"><h2>${esc(title)}</h2><button type="button" class="btn ghost sm" data-close aria-label="Close">✕</button></div>
    <div class="modal-body"><div class="alert error hidden" data-error></div>${body}</div>
    <div class="modal-foot">${footer ?? `<button type="button" class="btn" data-close>Cancel</button>${onSubmit ? `<button type="submit" class="btn primary">${esc(submitLabel)}</button>` : ''}`}</div>
  </form></div>`;
  const form = $('form', root);
  const close = () => { root.innerHTML = ''; document.removeEventListener('keydown', onKey); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  $$('[data-close]', root).forEach(b => b.addEventListener('click', close));
  $('.modal-backdrop', root).addEventListener('mousedown', e => { if (e.target.classList.contains('modal-backdrop')) close(); });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (!onSubmit) return close();
    const err = $('[data-error]', form);
    if (!form.checkValidity()) { form.reportValidity(); return; }
    const btn = $('button[type=submit]', form);
    btn.disabled = true; err.classList.add('hidden');
    try { await onSubmit(form); close(); }
    catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); err.scrollIntoView({ block: 'nearest' }); }
    finally { btn.disabled = false; }
  });
  if (onOpen) onOpen(form, close);
  const first = $('input:not([type=hidden]):not([type=checkbox]), select, textarea', form);
  if (first) first.focus();
  return { form, close };
}

function confirmDialog(message, { danger = true, label = 'Delete' } = {}) {
  return new Promise(resolve => {
    let done = false;
    const { form } = openModal({
      title: 'Please confirm', body: `<p>${esc(message)}</p>`,
      footer: `<button type="button" class="btn" data-close>Cancel</button><button type="submit" class="btn ${danger ? 'danger' : 'primary'}">${esc(label)}</button>`,
      onSubmit: async () => { done = true; resolve(true); },
    });
    $$('[data-close]', form).forEach(b => b.addEventListener('click', () => { if (!done) resolve(false); }));
  });
}

function table(columns, rows, { onRow, empty = 'Nothing here yet.', foot } = {}) {
  if (!rows.length) return `<div class="empty">${empty}</div>`;
  const head = columns.map(c => `<th class="${c.num ? 'num' : ''}">${esc(c.label)}</th>`).join('');
  const body = rows.map((r, i) => `<tr ${onRow ? `class="clickable" data-row="${i}"` : ''}>${columns.map(c => `<td class="${c.num ? 'num' : ''} ${c.cls || ''}">${c.html ? c.html(r) : esc(r[c.key] ?? '')}</td>`).join('')}</tr>`).join('');
  return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody>${foot ? `<tfoot>${foot}</tfoot>` : ''}</table></div>`;
}
function bindRows(container, rows, onRow) {
  $$('tr[data-row]', container).forEach(tr => tr.addEventListener('click', e => {
    if (e.target.closest('button, a, input, select')) return;
    onRow(rows[Number(tr.dataset.row)]);
  }));
}
// Delegate clicks on [data-act] buttons in a container.
function onAct(container, handlers) {
  container.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b || !container.contains(b)) return;
    const fn = handlers[b.dataset.act];
    if (fn) { e.preventDefault(); e.stopPropagation(); Promise.resolve(fn(b.dataset.id, b)).catch(err => toast(err.message, 'error')); }
  });
}

function destroyCharts() { state.charts.forEach(c => c.destroy()); state.charts = []; }
function chart(canvas, config) {
  if (!window.Chart) return;
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  Chart.defaults.color = '#7b808b';
  state.charts.push(new Chart(canvas, config));
}

// ---------------- reference data ----------------
const CHANNELS = ['Store', 'Instagram', 'Facebook', 'TikTok', 'WhatsApp', 'Website', 'Event', 'Wholesale', 'Other'];
const PAYMENTS = ['Cash', 'Card', 'InstaPay', 'Vodafone Cash', 'Bank transfer', 'Cash on delivery', 'Other'];
const EVENT_TYPES = ['Bazaar', 'Pop-up', 'Exhibition', 'Launch', 'Photoshoot', 'Collaboration', 'Other'];
const ADJUST_REASONS = ['opening stock', 'count correction', 'damaged', 'lost', 'returned', 'gift/sample', 'adjustment'];
const opt = (arr, blank) => [...(blank !== undefined ? [{ value: '', label: blank }] : []), ...arr.map(v => (typeof v === 'object' ? v : { value: v, label: v }))];
const currencyOptions = () => state.currencies.map(c => ({ value: c.code, label: `${c.code} — ${c.name}` }));
async function loadCurrencies() { state.currencies = await api('/currencies'); }

// ---------------- auth screens ----------------
async function boot() {
  let s;
  try { s = await api('/auth/status'); } catch (e) { $('#app').innerHTML = `<div class="boot">Cannot reach the server: ${esc(e.message)}</div>`; return; }
  state.settings.business_name = s.business_name;
  state.local = !!s.local_mode;
  if (s.authenticated) { state.csrf = s.csrf; return startApp(); }
  renderAuth(s);
}

async function renderAuth(status) {
  destroyCharts();
  status = status || await api('/auth/status');
  document.title = 'Sign in · O Brands';
  const setup = status.setup_needed;
  $('#app').innerHTML = `<div class="auth-body"><form class="auth-card" novalidate>
    <div class="brand-mark">O</div>
    <div><h1>${setup ? 'Set up O Brands' : 'Welcome back'}</h1>
    <p class="muted" style="margin:4px 0 0">${setup ? 'Create the owner account. This is a private, single-owner system — only this account can sign in.' : 'Sign in to your business dashboard.'}</p></div>
    <div class="alert error hidden" data-error></div>
    ${setup ? `<label>Business name<input name="business_name" value="O Brands" required></label>` : ''}
    <label>Email<input name="email" type="email" autocomplete="username" required></label>
    <label>Password<input name="password" type="password" autocomplete="${setup ? 'new-password' : 'current-password'}" minlength="${setup ? 10 : 1}" required>${setup ? '<span class="hint">At least 10 characters.</span>' : ''}</label>
    ${setup ? `<label>Confirm password<input name="confirm" type="password" autocomplete="new-password" required></label>` : ''}
    ${setup && status.setup_token_required ? `<label>Setup token<input name="setup_token" type="password" required><span class="hint">The SETUP_TOKEN value configured on the server.</span></label>` : ''}
    <button class="btn primary" type="submit">${setup ? 'Create owner account' : 'Sign in'}</button>
  </form></div>`;
  const form = $('form', $('#app'));
  $('input', form).focus();
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const err = $('[data-error]', form);
    if (!form.checkValidity()) return form.reportValidity();
    const d = Object.fromEntries(new FormData(form));
    if (setup && d.password !== d.confirm) { err.textContent = 'Passwords do not match'; err.classList.remove('hidden'); return; }
    const btn = $('button', form); btn.disabled = true;
    try {
      const r = await api(setup ? '/auth/setup' : '/auth/login', { method: 'POST', body: d });
      state.csrf = r.csrf;
      startApp();
    } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); btn.disabled = false; }
  });
}

async function logout() {
  try { await api('/auth/logout', { method: 'POST' }); } catch {}
  state.csrf = null;
  location.hash = '#/';
  renderAuth();
}

// ---------------- shell & router ----------------
const NAV = [
  ['Overview', [['#/', 'Dashboard', 'dashboard'], ['#/reports', 'Reports', 'reports']]],
  ['Operations', [['#/sales', 'Sales', 'sales'], ['#/purchases', 'Purchases', 'purchases'], ['#/inventory', 'Inventory', 'inventory'], ['#/expenses', 'Expenses', 'expenses'], ['#/events', 'Events', 'events']]],
  ['Catalog', [['#/products', 'Products', 'products'], ['#/catalog', 'Brands, sizes & colors', 'catalog'], ['#/suppliers', 'Suppliers', 'suppliers']]],
  ['System', [['#/settings', 'Settings', 'settings']]],
];

async function startApp() {
  const [settings, me] = await Promise.all([api('/settings'), api('/me'), loadCurrencies()]);
  state.settings = settings; state.base = settings.base_currency || 'EGP'; state.me = me;
  document.title = `${settings.business_name || 'O Brands'} · Manager`;
  $('#app').innerHTML = `<div class="shell">
    <aside class="sidebar">
      <div class="logo"><span class="mark">O</span><span>${esc(settings.business_name || 'O Brands')}</span></div>
      <nav class="nav">${NAV.map(([label, items]) => `<div class="nav-label">${label}</div>${items.map(([href, text, ic]) => `<a href="${href}" data-nav="${href}">${icon(ic)}<span>${esc(text)}</span></a>`).join('')}`).join('')}</nav>
      <div class="spacer"></div>
      <div class="who">${state.local ? 'Private · this computer only' : `${esc(me?.email || '')}<br><button class="btn sm ghost" style="color:#c9ccd3;padding:0;margin-top:6px" data-logout>Sign out</button>`}</div>
    </aside>
    <div class="main">
      <div class="topbar"><button class="btn sm" data-menu aria-label="Menu">${icon('menu')}</button><strong>${esc(settings.business_name || 'O Brands')}</strong></div>
      <div class="view" id="view"></div>
    </div>
  </div>`;
  $('[data-logout]')?.addEventListener('click', logout);
  $('[data-menu]').addEventListener('click', () => $('.shell').classList.toggle('nav-open'));
  $('.sidebar').addEventListener('click', e => { if (e.target.closest('a')) $('.shell').classList.remove('nav-open'); });
  $('.main').addEventListener('click', e => { if ($('.shell').classList.contains('nav-open') && !e.target.closest('[data-menu]')) $('.shell').classList.remove('nav-open'); });
  route();
}

const ROUTES = [
  [/^#?\/?$/, renderDashboard],
  [/^#\/sales$/, renderSales], [/^#\/sales\/(\d+)$/, renderSale],
  [/^#\/purchases$/, renderPurchases], [/^#\/purchases\/(\d+)$/, renderPurchase],
  [/^#\/inventory$/, renderInventory],
  [/^#\/products$/, renderProducts], [/^#\/products\/(\d+)$/, renderProduct],
  [/^#\/expenses$/, renderExpenses],
  [/^#\/events$/, renderEvents], [/^#\/events\/(\d+)$/, renderEvent],
  [/^#\/reports$/, renderReports],
  [/^#\/suppliers$/, renderSuppliers],
  [/^#\/catalog$/, renderCatalog],
  [/^#\/settings$/, renderSettings],
];

async function route() {
  const old = $('#view');
  if (!old || !state.csrf) return;
  // Fresh element per page so delegated listeners from the previous page don't linger.
  const view = old.cloneNode(false);
  old.replaceWith(view);
  destroyCharts();
  $('#modal-root').innerHTML = '';
  const hash = location.hash || '#/';
  const top = '#/' + (hash.split('/')[1] || '');
  $$('[data-nav]').forEach(a => a.classList.toggle('active', a.dataset.nav === top));
  for (const [re, fn] of ROUTES) {
    const m = hash.match(re);
    if (m) {
      view.innerHTML = '<div class="empty">Loading…</div>';
      try { await fn(view, ...m.slice(1)); } catch (e) { if (e.message !== 'Signed out') view.innerHTML = `<div class="alert error">${esc(e.message)}</div>`; }
      window.scrollTo(0, 0);
      return;
    }
  }
  view.innerHTML = '<div class="empty"><h3>Page not found</h3><a href="#/">Back to dashboard</a></div>';
}
window.addEventListener('hashchange', route);
const refresh = () => route();

const pageHead = (title, sub, actions = '') => `<div class="page-head"><div><h1>${esc(title)}</h1>${sub ? `<div class="sub">${sub}</div>` : ''}</div><div class="row gap wrap">${actions}</div></div>`;

// ---------------- dashboard ----------------
function delta(cur, prev) {
  if (!prev) return cur ? '<span class="muted">New this month</span>' : '<span class="muted">No activity yet</span>';
  const p = ((cur - prev) / Math.abs(prev)) * 100;
  return `<span class="${p >= 0 ? 'good' : 'bad'}">${p >= 0 ? '▲' : '▼'} ${Math.abs(p).toFixed(1)}%</span> vs last month`;
}

async function renderDashboard(view) {
  const d = await api('/dashboard');
  const m = d.this_month, l = d.last_month, inv = d.inventory;
  const monthName = new Date().toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  const fresh = !inv.products && !d.all_time.sale_count;
  view.innerHTML = `
    ${pageHead('Dashboard', `${esc(monthName)} · all figures in ${esc(d.currency)}`, `<button class="btn" data-act="purchase">New purchase</button><button class="btn primary" data-act="sale">New sale</button>`)}
    ${fresh ? `<div class="card card-pad" style="margin-bottom:16px"><h2>Get started</h2><p class="muted" style="margin:4px 0 14px">Your system is empty and ready. Set it up in four steps:</p>
      <ol class="checklist">
        <li><span class="n">1</span><div><a href="#/catalog">Add your brands, sizes and colors</a><div class="muted small">Or create them on the fly while adding products.</div></div></li>
        <li><span class="n">2</span><div><a href="#/products">Create your products</a><div class="muted small">Each size × color combination becomes a stock-tracked variant.</div></div></li>
        <li><span class="n">3</span><div><a href="#/purchases">Record purchases</a> or set opening stock in <a href="#/inventory">Inventory</a><div class="muted small">This sets quantities and the cost used for profit.</div></div></li>
        <li><span class="n">4</span><div><a href="#/sales">Record sales</a>, <a href="#/expenses">expenses</a> and <a href="#/events">events</a><div class="muted small">Reports and profit update automatically.</div></div></li>
      </ol></div>` : ''}
    <div class="grid cols-4">
      <div class="card kpi"><div class="label">Revenue</div><div class="value">${fmt.money(m.revenue)}</div><div class="delta">${delta(m.revenue, l.revenue)}</div></div>
      <div class="card kpi"><div class="label">Gross profit</div><div class="value">${fmt.money(m.gross_profit)}</div><div class="delta">${fmt.pct(m.gross_margin_pct)} margin</div></div>
      <div class="card kpi"><div class="label">Expenses</div><div class="value">${fmt.money(m.expenses)}</div><div class="delta">${delta(m.expenses, l.expenses)}</div></div>
      <div class="card kpi"><div class="label">Net profit</div><div class="value ${m.net_profit < 0 ? 'bad' : ''}">${fmt.money(m.net_profit)}</div><div class="delta">${delta(m.net_profit, l.net_profit)}</div></div>
    </div>
    <div class="grid cols-4" style="margin-top:16px">
      <div class="card kpi"><div class="label">Stock value (cost)</div><div class="value">${fmt.money(inv.cost_value)}</div><div class="delta">Retail value ${fmt.money(inv.retail_value)}</div></div>
      <div class="card kpi"><div class="label">Units in stock</div><div class="value">${fmt.num(inv.units)}</div><div class="delta">${inv.products} products · ${inv.variants} variants</div></div>
      <div class="card kpi"><div class="label">Low stock</div><div class="value ${inv.low_stock_variants ? 'bad' : ''}">${inv.low_stock_variants || 0}</div><div class="delta">${inv.out_of_stock_variants || 0} out of stock</div></div>
      <div class="card kpi"><div class="label">Sales this month</div><div class="value">${m.sale_count}</div><div class="delta">${fmt.num(m.units_sold)} units sold</div></div>
    </div>
    <div class="grid cols-3" style="margin-top:16px">
      <div class="card span-2"><div class="card-head"><h2>Last 12 months</h2><span class="muted small">Revenue, expenses & net profit</span></div><div class="chart-box"><canvas id="trend"></canvas></div></div>
      <div class="card"><div class="card-head"><h2>Top products this month</h2></div>
        ${d.top_products.length ? table([{ label: 'Product', key: 'key' }, { label: 'Units', key: 'units', num: true }, { label: 'Revenue', num: true, html: r => fmt.money(r.revenue) }], d.top_products) : '<div class="empty">No sales this month yet.</div>'}</div>
    </div>
    <div class="grid cols-3" style="margin-top:16px">
      <div class="card"><div class="card-head"><h2>Recent sales</h2><a href="#/sales" class="small">View all</a></div><div id="recent"></div></div>
      <div class="card"><div class="card-head"><h2>Low stock</h2><a href="#/inventory" class="small">Inventory</a></div>
        ${d.low_stock.length ? table([{ label: 'Item', html: r => `${esc(r.product_name)}<div class="muted small">${esc(r.label)}</div>` }, { label: 'Stock', num: true, html: r => `<span class="badge ${r.stock <= 0 ? 'bad' : 'warn'}">${r.stock}</span>` }], d.low_stock) : '<div class="empty">All stock levels are healthy.</div>'}</div>
      <div class="card"><div class="card-head"><h2>Upcoming events</h2><a href="#/events" class="small">All events</a></div>
        ${d.upcoming_events.length ? table([{ label: 'Event', html: r => `<a href="#/events/${r.id}">${esc(r.name)}</a><div class="muted small">${esc(r.location || '')}</div>` }, { label: 'Date', html: r => fmt.date(r.start_date) }], d.upcoming_events) : '<div class="empty">No upcoming events.</div>'}</div>
    </div>`;
  const recent = $('#recent', view);
  recent.innerHTML = table([
    { label: 'Date', html: r => fmt.date(r.date) },
    { label: 'Customer', html: r => esc(r.customer_name || '—') },
    { label: 'Total', num: true, html: r => fmt.money(r.total_base) },
  ], d.recent_sales, { onRow: true, empty: 'No sales recorded yet.' });
  bindRows(recent, d.recent_sales, r => location.hash = `#/sales/${r.id}`);
  chart($('#trend', view), {
    type: 'bar',
    data: {
      labels: d.series.map(s => fmt.month(s.key)),
      datasets: [
        { label: 'Revenue', data: d.series.map(s => s.revenue), backgroundColor: '#16181d', borderRadius: 4, order: 2 },
        { label: 'Expenses', data: d.series.map(s => s.expenses), backgroundColor: '#d8d3c9', borderRadius: 4, order: 3 },
        { label: 'Net profit', data: d.series.map(s => s.net_profit), type: 'line', borderColor: '#b08a4f', backgroundColor: '#b08a4f', tension: .3, pointRadius: 3, order: 1 },
      ],
    },
    options: { maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { boxWidth: 10 } } }, scales: { x: { grid: { display: false } }, y: { grid: { color: '#efede8' }, ticks: { callback: v => fmt.num(v) } } } },
  });
  onAct(view, { sale: () => saleForm(), purchase: () => purchaseForm() });
}

// ---------------- variant picker helpers ----------------
async function loadVariants() {
  const inv = await api('/inventory');
  return inv;
}
function variantOptions(variants, selected, { showStock = true } = {}) {
  const groups = new Map();
  for (const v of variants) {
    const k = `${v.product_name}${v.brand ? ' · ' + v.brand : ''}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(v);
  }
  let html = '<option value="">Select item…</option>';
  for (const [k, vs] of groups) {
    html += `<optgroup label="${esc(k)}">${vs.map(v => `<option value="${v.id}" ${String(v.id) === String(selected) ? 'selected' : ''}>${esc(v.product_name)} — ${esc(v.label)}${v.sku ? ` [${esc(v.sku)}]` : ''}${showStock ? ` (${v.stock} in stock)` : ''}</option>`).join('')}</optgroup>`;
  }
  return html;
}

// Shared line-item editor used by sales and purchases.
function lineEditor(form, variants, { priceLabel, defaultPrice, onChange }) {
  const box = $('[data-lines]', form);
  const add = () => {
    const row = document.createElement('div');
    row.className = 'line';
    row.innerHTML = `<select data-f="variant" required>${variantOptions(variants)}</select>
      <input data-f="qty" type="number" min="1" step="1" value="1" required aria-label="Quantity">
      <input data-f="price" type="number" min="0" step="any" required aria-label="${esc(priceLabel)}">
      <div class="total" data-f="total">—</div>
      <button type="button" class="btn ghost sm" data-remove aria-label="Remove line">✕</button>`;
    box.appendChild(row);
    $('[data-f=variant]', row).addEventListener('change', e => {
      const v = variants.find(x => String(x.id) === e.target.value);
      if (v) $('[data-f=price]', row).value = defaultPrice(v);
      onChange();
    });
    $$('input', row).forEach(i => i.addEventListener('input', onChange));
    $('[data-remove]', row).addEventListener('click', () => { if ($$('.line', box).length > 1) { row.remove(); onChange(); } });
  };
  $('[data-add-line]', form).addEventListener('click', add);
  add();
  return () => $$('.line', box).map(row => ({
    row,
    variant_id: Number($('[data-f=variant]', row).value) || null,
    quantity: Number($('[data-f=qty]', row).value) || 0,
    price: $('[data-f=price]', row).value === '' ? null : Number($('[data-f=price]', row).value),
  }));
}

function currencyRateHTML(cur) {
  return `<label>Currency<select name="currency">${currencyOptions().map(o => `<option value="${o.value}" ${o.value === cur ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></label>
    <label data-rate-wrap class="hidden">Exchange rate<input name="exchange_rate" type="number" step="any" min="0"><span class="hint" data-rate-hint></span></label>`;
}
function bindCurrency(form, onChange) {
  const sel = form.elements.currency, rate = form.elements.exchange_rate;
  const sync = () => {
    const c = state.currencies.find(x => x.code === sel.value);
    const isBase = sel.value === state.base;
    $('[data-rate-wrap]', form).classList.toggle('hidden', isBase);
    if (!isBase && c) { rate.value = c.rate_to_base; $('[data-rate-hint]', form).textContent = `${state.base} per 1 ${c.code}`; }
    onChange && onChange();
  };
  sel.addEventListener('change', sync);
  rate.addEventListener('input', () => onChange && onChange());
  sync();
  return () => (sel.value === state.base ? 1 : Number(rate.value) || 0);
}

// ---------------- sales ----------------
async function saleForm(preset = {}) {
  const [variants, events] = await Promise.all([loadVariants(), api('/events')]);
  const inStock = variants.filter(v => v.stock > 0);
  if (!variants.length) return toast('Create a product first (Products → New product).', 'error');
  if (!inStock.length) return toast('No items in stock. Record a purchase or set opening stock first.', 'error');
  openModal({
    title: 'New sale', wide: true, submitLabel: 'Record sale',
    body: `<div class="form-grid" style="grid-template-columns:repeat(3,minmax(0,1fr))">
        <label>Date<input name="date" type="date" value="${todayISO()}" required></label>
        <label>Customer<input name="customer_name" placeholder="Optional"></label>
        <label>Channel<select name="channel">${opt(CHANNELS, '—').map(o => `<option value="${esc(o.value)}" ${o.value === (preset.channel || '') ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></label>
        <label>Event<select name="event_id">${opt(events.map(e => ({ value: e.id, label: e.name })), 'No event').map(o => `<option value="${o.value}" ${String(o.value) === String(preset.event_id || '') ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></label>
        <label>Payment<select name="payment_method">${opt(PAYMENTS, '—').map(o => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('')}</select></label>
        ${currencyRateHTML(state.base)}
      </div>
      <h3 style="margin:18px 0 8px">Items</h3>
      <div class="line line-head"><span>Item</span><span>Qty</span><span>Unit price</span><span style="text-align:right">Line total</span><span></span></div>
      <div class="lines" data-lines></div>
      <button type="button" class="btn sm" data-add-line style="margin-top:8px">+ Add item</button>
      <div class="form-grid" style="margin-top:16px">
        <label>Discount<input name="discount" type="number" step="any" min="0" value="0"></label>
        <label>Shipping charged to customer<input name="shipping_fee" type="number" step="any" min="0" value="0"></label>
        <label class="full">Notes<textarea name="notes"></textarea></label>
      </div>
      <div class="totals" style="margin-top:14px" data-totals></div>`,
    onOpen(form) {
      let getRate = () => 1;
      const recalc = () => {
        const cur = form.elements.currency.value;
        let sub = 0;
        for (const l of getLines()) {
          const t = l.quantity * (l.price || 0);
          sub += t;
          $('[data-f=total]', l.row).textContent = l.variant_id ? fmt.money(t, cur) : '—';
        }
        const disc = Number(form.elements.discount.value) || 0, ship = Number(form.elements.shipping_fee.value) || 0;
        const total = sub - disc + ship;
        $('[data-totals]', form).innerHTML = `<span>Subtotal</span><span>${fmt.money(sub, cur)}</span><span>Discount</span><span>−${fmt.money(disc, cur)}</span><span>Shipping</span><span>${fmt.money(ship, cur)}</span>
          <span class="grand">Total</span><span class="grand">${fmt.money(total, cur)}</span>${cur !== state.base ? `<span class="muted">In ${state.base}</span><span class="muted">${fmt.money(total * getRate(), state.base)}</span>` : ''}`;
      };
      const getLines = lineEditor(form, inStock, { priceLabel: 'Unit price', defaultPrice: v => (v.effective_price / (getRate() || 1)).toFixed(2), onChange: recalc });
      getRate = bindCurrency(form, recalc);
      ['discount', 'shipping_fee'].forEach(n => form.elements[n].addEventListener('input', recalc));
      form._getLines = getLines;
      recalc();
    },
    async onSubmit(form) {
      const lines = form._getLines();
      if (lines.some(l => !l.variant_id)) throw new Error('Select an item on every line');
      const body = Object.fromEntries(new FormData(form));
      body.items = lines.map(l => ({ variant_id: l.variant_id, quantity: l.quantity, unit_price: l.price }));
      if (body.currency === state.base) delete body.exchange_rate;
      const sale = await api('/sales', { method: 'POST', body });
      toast(`Sale #${sale.id} recorded`);
      location.hash === `#/sales` || location.hash.startsWith('#/events') || location.hash === '#/' ? refresh() : (location.hash = '#/sales');
    },
  });
}

async function renderSales(view) {
  const q = new URLSearchParams(sessionStorage.getItem('salesFilter') || '');
  view.innerHTML = `${pageHead('Sales', 'Every sale reduces stock and records its cost for profit.', '<button class="btn primary" data-act="new">New sale</button>')}
    <div class="filters"><label>From<input type="date" name="from" value="${esc(q.get('from') || '')}"></label><label>To<input type="date" name="to" value="${esc(q.get('to') || '')}"></label>
    <label>Channel<select name="channel">${opt(CHANNELS, 'All').map(o => `<option ${o.value === (q.get('channel') || '') ? 'selected' : ''} value="${esc(o.value)}">${esc(o.label)}</option>`).join('')}</select></label>
    <button class="btn" data-act="filter">Apply</button><button class="btn ghost" data-act="clear">Clear</button></div>
    <div class="card" id="list"></div>`;
  const load = async () => {
    const params = new URLSearchParams();
    $$('.filters [name]', view).forEach(i => i.value && params.set(i.name, i.value));
    sessionStorage.setItem('salesFilter', params.toString());
    const rows = await api('/sales?' + params);
    const tot = rows.reduce((a, r) => ({ rev: a.rev + r.total_base, profit: a.profit + r.profit_base, units: a.units + (r.units || 0) }), { rev: 0, profit: 0, units: 0 });
    $('#list', view).innerHTML = table([
      { label: '#', html: r => `<a href="#/sales/${r.id}">${r.id}</a>` },
      { label: 'Date', html: r => fmt.date(r.date) },
      { label: 'Customer', html: r => esc(r.customer_name || '—') },
      { label: 'Channel', html: r => r.channel ? `<span class="badge">${esc(r.channel)}</span>` : '—' },
      { label: 'Event', html: r => r.event_name ? esc(r.event_name) : '—' },
      { label: 'Units', key: 'units', num: true },
      { label: 'Total', num: true, html: r => `${fmt.money(r.total, r.currency)}${r.currency !== state.base ? `<div class="muted small">${fmt.money(r.total_base)}</div>` : ''}` },
      { label: 'Profit', num: true, html: r => `<span class="${r.profit_base < 0 ? 'bad' : ''}">${fmt.money(r.profit_base)}</span>` },
    ], rows, { onRow: true, empty: 'No sales found. Click “New sale” to record one.', foot: rows.length ? `<tr><td colspan="5">${rows.length} sales</td><td class="num">${tot.units}</td><td class="num">${fmt.money(tot.rev)}</td><td class="num">${fmt.money(tot.profit)}</td></tr>` : '' });
    bindRows($('#list', view), rows, r => location.hash = `#/sales/${r.id}`);
  };
  onAct(view, {
    new: () => saleForm(),
    filter: load,
    clear: () => { $$('.filters [name]', view).forEach(i => (i.value = '')); load(); },
  });
  await load();
}

async function renderSale(view, id) {
  const s = await api(`/sales/${id}`);
  view.innerHTML = `${pageHead(`Sale #${s.id}`, `${fmt.date(s.date)}${s.customer_name ? ' · ' + esc(s.customer_name) : ''}`, `<a class="btn" href="#/sales">← All sales</a><button class="btn danger" data-act="del">Delete sale</button>`)}
    <div class="grid cols-3">
      <div class="card span-2">${table([
        { label: 'Item', html: r => `${esc(r.product_name)}<div class="muted small">${esc(r.label)}${r.brand ? ' · ' + esc(r.brand) : ''}</div>` },
        { label: 'Qty', key: 'quantity', num: true },
        { label: 'Unit price', num: true, html: r => fmt.money(r.unit_price, s.currency) },
        { label: 'Unit cost', num: true, html: r => fmt.money(r.unit_cost_base) },
        { label: 'Line total', num: true, html: r => fmt.money(r.quantity * r.unit_price, s.currency) },
      ], s.items)}</div>
      <div class="card card-pad"><dl class="dl">
        <dt>Channel</dt><dd>${esc(s.channel || '—')}</dd>
        <dt>Payment</dt><dd>${esc(s.payment_method || '—')}</dd>
        <dt>Event</dt><dd>${s.event_id ? `<a href="#/events/${s.event_id}">${esc(s.event_name)}</a>` : '—'}</dd>
        <dt>Currency</dt><dd>${esc(s.currency)}${s.currency !== state.base ? ` @ ${s.exchange_rate}` : ''}</dd>
        <dt>Subtotal</dt><dd>${fmt.money(s.subtotal, s.currency)}</dd>
        <dt>Discount</dt><dd>−${fmt.money(s.discount, s.currency)}</dd>
        <dt>Shipping</dt><dd>${fmt.money(s.shipping_fee, s.currency)}</dd>
        <dt><strong>Total</strong></dt><dd><strong>${fmt.money(s.total, s.currency)}</strong></dd>
        <dt>Revenue (${state.base})</dt><dd>${fmt.money(s.total_base)}</dd>
        <dt>Cost of goods</dt><dd>${fmt.money(s.cogs_base)}</dd>
        <dt>Gross profit</dt><dd class="${s.profit_base < 0 ? 'bad' : 'good'}"><strong>${fmt.money(s.profit_base)}</strong></dd>
        ${s.notes ? `<dt>Notes</dt><dd>${esc(s.notes)}</dd>` : ''}
      </dl></div>
    </div>`;
  onAct(view, {
    del: async () => {
      if (!(await confirmDialog('Delete this sale? The items will be returned to stock.'))) return;
      await api(`/sales/${id}`, { method: 'DELETE' });
      toast('Sale deleted; stock restored'); location.hash = '#/sales';
    },
  });
}

// ---------------- purchases ----------------
async function purchaseForm() {
  const [variants, suppliers] = await Promise.all([loadVariants(), api('/suppliers')]);
  if (!variants.length) return toast('Create a product first (Products → New product).', 'error');
  openModal({
    title: 'New purchase', wide: true, submitLabel: 'Record purchase',
    body: `<div class="form-grid" style="grid-template-columns:repeat(3,minmax(0,1fr))">
        <label>Supplier<select name="supplier_id">${opt(suppliers.map(s => ({ value: s.id, label: s.name })), 'No supplier').map(o => `<option value="${o.value}">${esc(o.label)}</option>`).join('')}</select></label>
        <label>Date<input name="date" type="date" value="${todayISO()}" required></label>
        <label>Reference / invoice #<input name="reference"></label>
        ${currencyRateHTML(state.base)}
        <label>Extra costs<input name="extra_costs" type="number" min="0" step="any" value="0"><span class="hint">Shipping, customs… spread across items</span></label>
      </div>
      <h3 style="margin:18px 0 8px">Items</h3>
      <div class="line line-head"><span>Item</span><span>Qty</span><span>Unit cost</span><span style="text-align:right">Line total</span><span></span></div>
      <div class="lines" data-lines></div>
      <button type="button" class="btn sm" data-add-line style="margin-top:8px">+ Add item</button>
      <label style="margin-top:14px">Notes<textarea name="notes"></textarea></label>
      <div class="totals" style="margin-top:14px" data-totals></div>`,
    onOpen(form) {
      let getRate = () => 1;
      const recalc = () => {
        const cur = form.elements.currency.value;
        let sub = 0;
        for (const l of getLines()) { const t = l.quantity * (l.price || 0); sub += t; $('[data-f=total]', l.row).textContent = l.variant_id ? fmt.money(t, cur) : '—'; }
        const extra = Number(form.elements.extra_costs.value) || 0;
        $('[data-totals]', form).innerHTML = `<span>Items</span><span>${fmt.money(sub, cur)}</span><span>Extra costs</span><span>${fmt.money(extra, cur)}</span>
          <span class="grand">Total</span><span class="grand">${fmt.money(sub + extra, cur)}</span>${cur !== state.base ? `<span class="muted">In ${state.base}</span><span class="muted">${fmt.money((sub + extra) * getRate(), state.base)}</span>` : ''}`;
      };
      const getLines = lineEditor(form, variants, { priceLabel: 'Unit cost', defaultPrice: v => (v.avg_cost ? (v.avg_cost / (getRate() || 1)).toFixed(2) : ''), onChange: recalc });
      getRate = bindCurrency(form, recalc);
      form.elements.extra_costs.addEventListener('input', recalc);
      form.elements.supplier_id.addEventListener('change', e => {
        const s = suppliers.find(x => String(x.id) === e.target.value);
        if (s && state.currencies.some(c => c.code === s.currency)) { form.elements.currency.value = s.currency; form.elements.currency.dispatchEvent(new Event('change')); }
      });
      form._getLines = getLines;
      recalc();
    },
    async onSubmit(form) {
      const lines = form._getLines();
      if (lines.some(l => !l.variant_id)) throw new Error('Select an item on every line');
      const body = Object.fromEntries(new FormData(form));
      body.items = lines.map(l => ({ variant_id: l.variant_id, quantity: l.quantity, unit_cost: l.price }));
      if (body.currency === state.base) delete body.exchange_rate;
      const p = await api('/purchases', { method: 'POST', body });
      toast(`Purchase #${p.id} recorded; stock updated`);
      location.hash === '#/purchases' || location.hash === '#/' ? refresh() : (location.hash = '#/purchases');
    },
  });
}

async function renderPurchases(view) {
  view.innerHTML = `${pageHead('Purchases', 'Stock bought from suppliers. Landed cost feeds the average cost of each item.', '<button class="btn primary" data-act="new">New purchase</button>')}<div class="card" id="list"></div>`;
  const rows = await api('/purchases');
  const total = rows.reduce((a, r) => a + r.total_base, 0);
  $('#list', view).innerHTML = table([
    { label: '#', html: r => `<a href="#/purchases/${r.id}">${r.id}</a>` },
    { label: 'Date', html: r => fmt.date(r.date) },
    { label: 'Supplier', html: r => esc(r.supplier || '—') },
    { label: 'Reference', html: r => esc(r.reference || '—') },
    { label: 'Units', key: 'units', num: true },
    { label: 'Total', num: true, html: r => fmt.money(r.total, r.currency) },
    { label: `Total (${state.base})`, num: true, html: r => fmt.money(r.total_base) },
  ], rows, { onRow: true, empty: 'No purchases yet. Record one to add stock.', foot: rows.length ? `<tr><td colspan="6">${rows.length} purchases</td><td class="num">${fmt.money(total)}</td></tr>` : '' });
  bindRows($('#list', view), rows, r => location.hash = `#/purchases/${r.id}`);
  onAct(view, { new: () => purchaseForm() });
}

async function renderPurchase(view, id) {
  const p = await api(`/purchases/${id}`);
  view.innerHTML = `${pageHead(`Purchase #${p.id}`, `${fmt.date(p.date)}${p.supplier ? ' · ' + esc(p.supplier) : ''}`, `<a class="btn" href="#/purchases">← All purchases</a><button class="btn danger" data-act="del">Delete purchase</button>`)}
    <div class="grid cols-3">
      <div class="card span-2">${table([
        { label: 'Item', html: r => `${esc(r.product_name)}<div class="muted small">${esc(r.label)}</div>` },
        { label: 'Qty', key: 'quantity', num: true },
        { label: 'Unit cost', num: true, html: r => fmt.money(r.unit_cost, p.currency) },
        { label: `Landed cost (${state.base})`, num: true, html: r => fmt.money(r.landed_unit_cost_base) },
        { label: 'Line total', num: true, html: r => fmt.money(r.quantity * r.unit_cost, p.currency) },
      ], p.items)}</div>
      <div class="card card-pad"><dl class="dl">
        <dt>Reference</dt><dd>${esc(p.reference || '—')}</dd>
        <dt>Currency</dt><dd>${esc(p.currency)}${p.currency !== state.base ? ` @ ${p.exchange_rate}` : ''}</dd>
        <dt>Items</dt><dd>${fmt.money(p.subtotal, p.currency)}</dd>
        <dt>Extra costs</dt><dd>${fmt.money(p.extra_costs, p.currency)}</dd>
        <dt><strong>Total</strong></dt><dd><strong>${fmt.money(p.total, p.currency)}</strong></dd>
        <dt>Total (${state.base})</dt><dd>${fmt.money(p.total_base)}</dd>
        ${p.notes ? `<dt>Notes</dt><dd>${esc(p.notes)}</dd>` : ''}
      </dl></div>
    </div>`;
  onAct(view, {
    del: async () => {
      if (!(await confirmDialog('Delete this purchase? Its quantities will be removed from stock.'))) return;
      await api(`/purchases/${id}`, { method: 'DELETE' });
      toast('Purchase deleted'); location.hash = '#/purchases';
    },
  });
}

// ---------------- inventory ----------------
function adjustForm(v, after) {
  const fields = [
    { name: 'change', label: 'Quantity change', type: 'number', step: 1, required: true, hint: 'Positive adds stock, negative removes it.' },
    { name: 'reason', label: 'Reason', type: 'select', options: opt(ADJUST_REASONS) },
    { name: 'unit_cost', label: `Unit cost (${state.base})`, type: 'number', min: 0, hint: 'For added stock — updates average cost. Leave blank to keep it.' },
    { name: 'note', label: 'Note', type: 'textarea', full: true },
  ];
  openModal({
    title: `Adjust stock — ${v.product_name} (${v.label})`,
    body: `<p class="muted" style="margin-top:0">Current stock: <strong>${v.stock}</strong> · average cost ${fmt.money(v.avg_cost)}</p>${formGrid(fields, { reason: v.stock === 0 ? 'opening stock' : 'count correction' })}`,
    async onSubmit(form) {
      const d = readForm(form, fields);
      await api('/inventory/adjust', { method: 'POST', body: { ...d, variant_id: v.id } });
      toast('Stock updated'); after();
    },
  });
}

async function renderInventory(view) {
  const brands = await api('/brands');
  view.innerHTML = `${pageHead('Inventory', 'Stock by product variant, valued at weighted average cost.')}
    <div class="tabs"><button class="active" data-tab="stock">Stock levels</button><button data-tab="moves">Movement history</button></div>
    <div data-pane="stock">
      <div class="filters"><input name="search" placeholder="Search product, SKU, size, color…"><select name="brand_id">${opt(brands.map(b => ({ value: b.id, label: b.name })), 'All brands').map(o => `<option value="${o.value}">${esc(o.label)}</option>`).join('')}</select>
      <label class="chip"><input type="checkbox" name="low_only"> Low stock only</label></div>
      <div id="summary" class="grid cols-4" style="margin-bottom:16px"></div>
      <div class="card" id="list"></div>
    </div>
    <div data-pane="moves" class="hidden"><div class="card" id="moves"></div></div>`;
  let rows = [];
  const load = async () => {
    const p = new URLSearchParams();
    const search = $('[name=search]', view).value.trim(), brand = $('[name=brand_id]', view).value, low = $('[name=low_only]', view).checked;
    if (search) p.set('search', search); if (brand) p.set('brand_id', brand); if (low) p.set('low_only', '1');
    const [inv, sum] = await Promise.all([api('/inventory?' + p), api('/inventory/summary')]);
    rows = inv;
    $('#summary', view).innerHTML = `
      <div class="card kpi"><div class="label">Units</div><div class="value">${fmt.num(sum.units)}</div></div>
      <div class="card kpi"><div class="label">Value at cost</div><div class="value">${fmt.money(sum.cost_value)}</div></div>
      <div class="card kpi"><div class="label">Value at retail</div><div class="value">${fmt.money(sum.retail_value)}</div></div>
      <div class="card kpi"><div class="label">Low / out of stock</div><div class="value">${sum.low_stock_variants || 0} / ${sum.out_of_stock_variants || 0}</div></div>`;
    const totalValue = rows.reduce((a, r) => a + r.stock_value, 0);
    $('#list', view).innerHTML = table([
      { label: 'Product', html: r => `<a href="#/products/${r.product_id}">${esc(r.product_name)}</a>${r.brand ? `<div class="muted small">${esc(r.brand)}</div>` : ''}` },
      { label: 'Variant', html: r => `${r.color_hex ? `<span class="swatch" style="background:${esc(r.color_hex)}"></span> ` : ''}${esc(r.label)}` },
      { label: 'SKU', html: r => esc(r.sku || '—') },
      { label: 'Stock', num: true, html: r => `<span class="badge ${r.stock <= 0 ? 'bad' : r.low ? 'warn' : 'good'}">${r.stock}</span>` },
      { label: 'Avg cost', num: true, html: r => fmt.money(r.avg_cost) },
      { label: 'Price', num: true, html: r => fmt.money(r.effective_price) },
      { label: 'Value', num: true, html: r => fmt.money(r.stock_value) },
      { label: '', cls: 'actions', html: r => `<button class="btn sm" data-act="adjust" data-id="${r.id}">Adjust</button>` },
    ], rows, { empty: 'No stock items. Create products first — every size/color variant appears here.', foot: rows.length ? `<tr><td colspan="6">${rows.length} variants</td><td class="num">${fmt.money(totalValue)}</td><td></td></tr>` : '' });
  };
  let t;
  $('[name=search]', view).addEventListener('input', () => { clearTimeout(t); t = setTimeout(load, 250); });
  $('[name=brand_id]', view).addEventListener('change', load);
  $('[name=low_only]', view).addEventListener('change', load);
  onAct(view, { adjust: id => adjustForm(rows.find(r => String(r.id) === id), load) });
  $$('[data-tab]', view).forEach(b => b.addEventListener('click', async () => {
    $$('[data-tab]', view).forEach(x => x.classList.toggle('active', x === b));
    $$('[data-pane]', view).forEach(p => p.classList.toggle('hidden', p.dataset.pane !== b.dataset.tab));
    if (b.dataset.tab === 'moves') {
      const moves = await api('/inventory/movements?limit=300');
      $('#moves', view).innerHTML = table([
        { label: 'When', html: r => fmt.date(r.created_at.slice(0, 10)) },
        { label: 'Item', html: r => `${esc(r.product_name)} <span class="muted">— ${esc(r.label)}</span>` },
        { label: 'Change', num: true, html: r => `<span class="${r.change < 0 ? 'bad' : 'good'}">${r.change > 0 ? '+' : ''}${r.change}</span>` },
        { label: 'Reason', html: r => `${esc(r.reason)}${r.ref_type && r.ref_id ? ` <a href="#/${r.ref_type}s/${r.ref_id}">#${r.ref_id}</a>` : ''}` },
        { label: 'Note', html: r => esc(r.note || '') },
      ], moves, { empty: 'No stock movements yet.' });
    }
  }));
  await load();
}

// ---------------- products ----------------
async function productFields(includeVariants) {
  const [brands, sizes, colors] = await Promise.all([api('/brands'), api('/sizes'), api('/colors')]);
  const fields = [
    { name: 'name', label: 'Product name', required: true, full: true },
    { name: 'brand_id', label: 'Brand', type: 'select', options: opt(brands.map(b => ({ value: b.id, label: b.name })), 'No brand') },
    { name: 'brand_name', label: '…or new brand', placeholder: 'Type to create a brand' },
    { name: 'category', label: 'Category', placeholder: 'e.g. T-shirts, Bags' },
    { name: 'sku', label: 'Product SKU / code' },
    { name: 'default_price', label: `Selling price (${state.base})`, type: 'number', min: 0, required: true },
    { name: 'reorder_level', label: 'Low-stock alert at', type: 'number', min: 0, step: 1, value: 2, hint: 'Per variant' },
    { name: 'description', label: 'Description', type: 'textarea', full: true },
  ];
  if (includeVariants) {
    fields.push(
      { name: 'sizes', label: 'Sizes', type: 'checks', full: true, options: sizes.map(s => ({ value: s.name, label: s.name })) },
      { name: 'new_sizes', label: 'Add sizes', full: true, placeholder: 'Comma separated, e.g. S, M, L, XL' },
      { name: 'colors', label: 'Colors', type: 'checks', full: true, options: colors.map(c => ({ value: c.name, label: c.name, hex: c.hex })) },
      { name: 'new_colors', label: 'Add colors', full: true, placeholder: 'Comma separated, e.g. Black, White', hint: 'One variant is created for every size × color. Leave both empty for a single standard variant.' },
    );
  }
  return fields;
}

async function productForm(existing) {
  const fields = await productFields(!existing);
  openModal({
    title: existing ? 'Edit product' : 'New product', wide: !existing,
    body: formGrid(fields, existing || {}),
    async onSubmit(form) {
      const d = readForm(form, fields);
      if (d.brand_name) d.brand_id = null;
      const split = s => (s || '').split(',').map(x => x.trim()).filter(Boolean);
      if (!existing) {
        d.sizes = [...new Set([...(d.sizes || []), ...split(d.new_sizes)])];
        d.colors = [...new Set([...(d.colors || []), ...split(d.new_colors)])];
        const p = await api('/products', { method: 'POST', body: d });
        toast(`Created ${p.name} with ${p.variants.length} variant(s)`);
        location.hash = `#/products/${p.id}`;
      } else {
        await api(`/products/${existing.id}`, { method: 'PUT', body: { ...d, active: existing.active } });
        toast('Product updated'); refresh();
      }
    },
  });
}

async function renderProducts(view) {
  const brands = await api('/brands');
  view.innerHTML = `${pageHead('Products', 'Your catalog. Open a product to manage its sizes, colors and stock.', '<button class="btn primary" data-act="new">New product</button>')}
    <div class="filters"><input name="search" placeholder="Search name, SKU, category, brand…"><select name="brand_id">${opt(brands.map(b => ({ value: b.id, label: b.name })), 'All brands').map(o => `<option value="${o.value}">${esc(o.label)}</option>`).join('')}</select>
    <label class="chip"><input type="checkbox" name="include_inactive"> Show archived</label></div>
    <div class="card" id="list"></div>`;
  const load = async () => {
    const p = new URLSearchParams();
    const s = $('[name=search]', view).value.trim(), b = $('[name=brand_id]', view).value;
    if (s) p.set('search', s); if (b) p.set('brand_id', b); if ($('[name=include_inactive]', view).checked) p.set('include_inactive', '1');
    const rows = await api('/products?' + p);
    $('#list', view).innerHTML = table([
      { label: 'Product', html: r => `<a href="#/products/${r.id}">${esc(r.name)}</a>${r.active ? '' : ' <span class="badge">Archived</span>'}${r.sku ? `<div class="muted small">${esc(r.sku)}</div>` : ''}` },
      { label: 'Brand', html: r => esc(r.brand || '—') },
      { label: 'Category', html: r => esc(r.category || '—') },
      { label: 'Variants', key: 'variant_count', num: true },
      { label: 'Stock', num: true, html: r => `${r.total_stock}${r.low_variants ? ` <span class="badge warn">${r.low_variants} low</span>` : ''}` },
      { label: 'Price', num: true, html: r => fmt.money(r.default_price) },
      { label: 'Stock value', num: true, html: r => fmt.money(r.stock_value) },
    ], rows, { onRow: true, empty: 'No products yet. Click “New product” to add your first item.' });
    bindRows($('#list', view), rows, r => location.hash = `#/products/${r.id}`);
  };
  let t;
  $('[name=search]', view).addEventListener('input', () => { clearTimeout(t); t = setTimeout(load, 250); });
  $('[name=brand_id]', view).addEventListener('change', load);
  $('[name=include_inactive]', view).addEventListener('change', load);
  onAct(view, { new: () => productForm() });
  await load();
}

async function renderProduct(view, id) {
  const p = await api(`/products/${id}`);
  const totalStock = p.variants.reduce((a, v) => a + v.stock, 0);
  view.innerHTML = `${pageHead(p.name, `${esc(p.brand || 'No brand')}${p.category ? ' · ' + esc(p.category) : ''}${p.sku ? ' · ' + esc(p.sku) : ''}${p.active ? '' : ' · <span class="badge">Archived</span>'}`,
    `<a class="btn" href="#/products">← Products</a><button class="btn" data-act="edit">Edit</button>${p.active ? '' : '<button class="btn" data-act="restore">Restore</button>'}<button class="btn danger" data-act="del">Delete</button>`)}
    <div class="grid cols-4" style="margin-bottom:16px">
      <div class="card kpi"><div class="label">Selling price</div><div class="value">${fmt.money(p.default_price)}</div></div>
      <div class="card kpi"><div class="label">Total stock</div><div class="value">${totalStock}</div></div>
      <div class="card kpi"><div class="label">Variants</div><div class="value">${p.variants.length}</div></div>
      <div class="card kpi"><div class="label">Low-stock alert</div><div class="value">≤ ${p.reorder_level}</div></div>
    </div>
    <div class="card">
      <div class="card-head"><h2>Variants</h2><button class="btn sm" data-act="addVariant">+ Add variant</button></div>
      ${table([
        { label: 'Variant', html: v => `${v.color_hex ? `<span class="swatch" style="background:${esc(v.color_hex)}"></span> ` : ''}${esc(v.label)}` },
        { label: 'SKU', html: v => esc(v.sku || '—') },
        { label: 'Stock', num: true, html: v => `<span class="badge ${v.stock <= 0 ? 'bad' : v.stock <= p.reorder_level ? 'warn' : 'good'}">${v.stock}</span>` },
        { label: 'Avg cost', num: true, html: v => fmt.money(v.avg_cost) },
        { label: 'Price', num: true, html: v => `${fmt.money(v.effective_price)}${v.price != null ? ' <span class="badge accent">custom</span>' : ''}` },
        { label: 'Margin', num: true, html: v => v.avg_cost && v.effective_price ? fmt.pct(((v.effective_price - v.avg_cost) / v.effective_price) * 100) : '—' },
        { label: '', cls: 'actions', html: v => `<button class="btn sm" data-act="adjust" data-id="${v.id}">Adjust stock</button> <button class="btn sm" data-act="editVariant" data-id="${v.id}">Edit</button> <button class="btn sm danger" data-act="delVariant" data-id="${v.id}">✕</button>` },
      ], p.variants, { empty: 'No variants.' })}
    </div>
    ${p.description ? `<div class="card card-pad" style="margin-top:16px"><h3>Description</h3><p style="white-space:pre-wrap;margin-bottom:0">${esc(p.description)}</p></div>` : ''}`;
  const v = vid => p.variants.find(x => String(x.id) === vid);
  onAct(view, {
    edit: () => productForm(p),
    restore: async () => { await api(`/products/${id}`, { method: 'PUT', body: { ...p, active: true } }); toast('Product restored'); refresh(); },
    del: async () => {
      if (!(await confirmDialog('Delete this product? If it has sales or purchases it will be archived instead.'))) return;
      const r = await api(`/products/${id}`, { method: 'DELETE' });
      toast(r.message || 'Product deleted'); location.hash = '#/products';
    },
    adjust: vid => adjustForm(v(vid), refresh),
    addVariant: async () => {
      const [sizes, colors] = await Promise.all([api('/sizes'), api('/colors')]);
      const fields = [
        { name: 'size', label: 'Size', type: 'select', options: opt(sizes.map(s => ({ value: s.name, label: s.name })), 'None') },
        { name: 'new_size', label: '…or new size' },
        { name: 'color', label: 'Color', type: 'select', options: opt(colors.map(c => ({ value: c.name, label: c.name })), 'None') },
        { name: 'new_color', label: '…or new color' },
        { name: 'sku', label: 'SKU' },
        { name: 'price', label: `Custom price (${state.base})`, type: 'number', min: 0, hint: 'Blank = product price' },
      ];
      openModal({
        title: 'Add variant', body: formGrid(fields),
        async onSubmit(form) {
          const d = readForm(form, fields);
          await api(`/products/${id}/variants`, { method: 'POST', body: { size: d.new_size || d.size, color: d.new_color || d.color, sku: d.sku, price: d.price } });
          toast('Variant added'); refresh();
        },
      });
    },
    editVariant: vid => {
      const cur = v(vid);
      const fields = [{ name: 'sku', label: 'SKU' }, { name: 'price', label: `Custom price (${state.base})`, type: 'number', min: 0, hint: 'Blank = product price' }];
      openModal({
        title: `Edit ${cur.label}`, body: formGrid(fields, cur),
        async onSubmit(form) { await api(`/variants/${vid}`, { method: 'PUT', body: readForm(form, fields) }); toast('Variant updated'); refresh(); },
      });
    },
    delVariant: async vid => {
      if (!(await confirmDialog(`Delete variant ${v(vid).label}?`))) return;
      await api(`/variants/${vid}`, { method: 'DELETE' }); toast('Variant deleted'); refresh();
    },
  });
}

// ---------------- expenses ----------------
async function expenseFields() {
  const [events, suppliers] = await Promise.all([api('/events'), api('/suppliers')]);
  return [
    { name: 'date', label: 'Date', type: 'date', required: true, value: todayISO() },
    { name: 'category', label: 'Category', type: 'select', required: true, options: opt(state.settings.expense_categories) },
    { name: 'amount', label: 'Amount', type: 'number', min: 0, required: true },
    { name: 'currency', label: 'Currency', type: 'select', options: currencyOptions(), value: state.base },
    { name: 'exchange_rate', label: 'Exchange rate', type: 'number', min: 0, hint: `${state.base} per 1 unit; blank = saved rate` },
    { name: 'event_id', label: 'Event', type: 'select', options: opt(events.map(e => ({ value: e.id, label: e.name })), 'None') },
    { name: 'supplier_id', label: 'Supplier / payee', type: 'select', options: opt(suppliers.map(s => ({ value: s.id, label: s.name })), 'None') },
    { name: 'description', label: 'Description', type: 'textarea', full: true },
  ];
}
async function expenseForm(existing, preset = {}) {
  const fields = await expenseFields();
  openModal({
    title: existing ? 'Edit expense' : 'New expense',
    body: formGrid(fields, existing ? { ...existing, exchange_rate: existing.currency === state.base ? '' : existing.exchange_rate } : preset),
    async onSubmit(form) {
      const d = readForm(form, fields);
      if (d.currency === state.base) d.exchange_rate = null;
      await api(existing ? `/expenses/${existing.id}` : '/expenses', { method: existing ? 'PUT' : 'POST', body: d });
      toast(existing ? 'Expense updated' : 'Expense recorded'); refresh();
    },
  });
}

async function renderExpenses(view) {
  const now = todayISO();
  view.innerHTML = `${pageHead('Expenses', 'Operating costs: rent, marketing, packaging, event fees and more.', '<button class="btn primary" data-act="new">New expense</button>')}
    <div class="filters"><label>From<input type="date" name="from" value="${now.slice(0, 8)}01"></label><label>To<input type="date" name="to" value="${now}"></label>
    <label>Category<select name="category">${opt(state.settings.expense_categories, 'All').map(o => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('')}</select></label>
    <button class="btn" data-act="filter">Apply</button><button class="btn ghost" data-act="all">All time</button></div>
    <div class="grid cols-3"><div class="card span-2" id="list"></div><div class="card"><div class="card-head"><h2>By category</h2></div><div class="chart-box"><canvas id="cats"></canvas></div></div></div>`;
  let rows = [];
  const load = async () => {
    destroyCharts();
    const p = new URLSearchParams();
    $$('.filters [name]', view).forEach(i => i.value && p.set(i.name, i.value));
    rows = await api('/expenses?' + p);
    const total = rows.reduce((a, r) => a + r.amount_base, 0);
    $('#list', view).innerHTML = table([
      { label: 'Date', html: r => fmt.date(r.date) },
      { label: 'Category', html: r => `<span class="badge">${esc(r.category)}</span>` },
      { label: 'Description', html: r => `${esc(r.description || '—')}${r.event_name ? `<div class="muted small">Event: ${esc(r.event_name)}</div>` : ''}${r.supplier ? `<div class="muted small">${esc(r.supplier)}</div>` : ''}` },
      { label: 'Amount', num: true, html: r => `${fmt.money(r.amount, r.currency)}${r.currency !== state.base ? `<div class="muted small">${fmt.money(r.amount_base)}</div>` : ''}` },
      { label: '', cls: 'actions', html: r => `<button class="btn sm" data-act="edit" data-id="${r.id}">Edit</button> <button class="btn sm danger" data-act="del" data-id="${r.id}">✕</button>` },
    ], rows, { empty: 'No expenses in this period.', foot: rows.length ? `<tr><td colspan="3">${rows.length} expenses</td><td class="num">${fmt.money(total)}</td><td></td></tr>` : '' });
    const byCat = {};
    rows.forEach(r => (byCat[r.category] = (byCat[r.category] || 0) + r.amount_base));
    const palette = ['#16181d', '#b08a4f', '#5b6b7f', '#d8b98a', '#8b939e', '#3f4a3c', '#c96f53', '#9aa889', '#6d5a8a', '#c5c0b6', '#2e5e6e'];
    if (rows.length) chart($('#cats', view), { type: 'doughnut', data: { labels: Object.keys(byCat), datasets: [{ data: Object.values(byCat), backgroundColor: palette, borderWidth: 0 }] }, options: { maintainAspectRatio: false, cutout: '62%', plugins: { legend: { position: 'bottom', labels: { boxWidth: 10 } } } } });
  };
  onAct(view, {
    new: () => expenseForm(),
    filter: load,
    all: () => { $$('.filters input', view).forEach(i => (i.value = '')); load(); },
    edit: id => expenseForm(rows.find(r => String(r.id) === id)),
    del: async id => { if (!(await confirmDialog('Delete this expense?'))) return; await api(`/expenses/${id}`, { method: 'DELETE' }); toast('Expense deleted'); load(); },
  });
  await load();
}

// ---------------- events ----------------
const EVENT_FIELDS = () => [
  { name: 'name', label: 'Event name', required: true, full: true },
  { name: 'type', label: 'Type', type: 'select', options: opt(EVENT_TYPES, '—') },
  { name: 'location', label: 'Location' },
  { name: 'start_date', label: 'Start date', type: 'date', required: true, value: todayISO() },
  { name: 'end_date', label: 'End date', type: 'date' },
  { name: 'budget', label: `Budget (${state.base})`, type: 'number', min: 0 },
  { name: 'notes', label: 'Notes', type: 'textarea', full: true },
];
function eventForm(existing) {
  const fields = EVENT_FIELDS();
  openModal({
    title: existing ? 'Edit event' : 'New event', body: formGrid(fields, existing || {}),
    async onSubmit(form) {
      const e = await api(existing ? `/events/${existing.id}` : '/events', { method: existing ? 'PUT' : 'POST', body: readForm(form, fields) });
      toast(existing ? 'Event updated' : 'Event created');
      existing ? refresh() : (location.hash = `#/events/${e.id}`);
    },
  });
}

async function renderEvents(view) {
  const rows = await api('/events');
  view.innerHTML = `${pageHead('Events', 'Bazaars, pop-ups and launches — with their own sales, costs and profit.', '<button class="btn primary" data-act="new">New event</button>')}<div class="card" id="list"></div>`;
  $('#list', view).innerHTML = table([
    { label: 'Event', html: r => `<a href="#/events/${r.id}">${esc(r.name)}</a>${r.type ? ` <span class="badge">${esc(r.type)}</span>` : ''}<div class="muted small">${esc(r.location || '')}</div>` },
    { label: 'Dates', html: r => `${fmt.date(r.start_date)}${r.end_date && r.end_date !== r.start_date ? ' → ' + fmt.date(r.end_date) : ''}` },
    { label: 'Sales', key: 'sale_count', num: true },
    { label: 'Revenue', num: true, html: r => fmt.money(r.revenue_base) },
    { label: 'Costs', num: true, html: r => fmt.money(r.cogs_base + r.expenses_base) },
    { label: 'Profit', num: true, html: r => `<span class="${r.profit_base < 0 ? 'bad' : 'good'}">${fmt.money(r.profit_base)}</span>` },
  ], rows, { onRow: true, empty: 'No events yet.' });
  bindRows($('#list', view), rows, r => location.hash = `#/events/${r.id}`);
  onAct(view, { new: () => eventForm() });
}

async function renderEvent(view, id) {
  const e = await api(`/events/${id}`);
  view.innerHTML = `${pageHead(e.name, `${esc(e.type || 'Event')} · ${fmt.date(e.start_date)}${e.end_date && e.end_date !== e.start_date ? ' → ' + fmt.date(e.end_date) : ''}${e.location ? ' · ' + esc(e.location) : ''}`,
    `<a class="btn" href="#/events">← Events</a><button class="btn" data-act="edit">Edit</button><button class="btn danger" data-act="del">Delete</button>`)}
    <div class="grid cols-4" style="margin-bottom:16px">
      <div class="card kpi"><div class="label">Revenue</div><div class="value">${fmt.money(e.revenue_base)}</div><div class="delta">${e.sale_count} sales</div></div>
      <div class="card kpi"><div class="label">Cost of goods</div><div class="value">${fmt.money(e.cogs_base)}</div></div>
      <div class="card kpi"><div class="label">Event expenses</div><div class="value">${fmt.money(e.expenses_base)}</div><div class="delta">${e.budget ? `Budget ${fmt.money(e.budget)} · ${e.expenses_base > e.budget ? '<span class="bad">over</span>' : '<span class="good">within</span>'}` : 'No budget set'}</div></div>
      <div class="card kpi"><div class="label">Event profit</div><div class="value ${e.profit_base < 0 ? 'bad' : 'good'}">${fmt.money(e.profit_base)}</div></div>
    </div>
    <div class="grid cols-2">
      <div class="card"><div class="card-head"><h2>Sales</h2><button class="btn sm primary" data-act="sale">+ Sale at this event</button></div><div id="sales"></div></div>
      <div class="card"><div class="card-head"><h2>Expenses</h2><button class="btn sm" data-act="expense">+ Expense</button></div>
        ${table([{ label: 'Date', html: r => fmt.date(r.date) }, { label: 'Category', key: 'category' }, { label: 'Description', html: r => esc(r.description || '—') }, { label: 'Amount', num: true, html: r => fmt.money(r.amount_base) }], e.expenses, { empty: 'No expenses linked.' })}</div>
    </div>
    ${e.notes ? `<div class="card card-pad" style="margin-top:16px"><h3>Notes</h3><p style="white-space:pre-wrap;margin-bottom:0">${esc(e.notes)}</p></div>` : ''}`;
  $('#sales', view).innerHTML = table([{ label: '#', html: r => `<a href="#/sales/${r.id}">${r.id}</a>` }, { label: 'Date', html: r => fmt.date(r.date) }, { label: 'Customer', html: r => esc(r.customer_name || '—') }, { label: 'Total', num: true, html: r => fmt.money(r.total_base) }], e.sales, { empty: 'No sales linked.' });
  onAct(view, {
    edit: () => eventForm(e),
    del: async () => { if (!(await confirmDialog('Delete this event? Linked sales and expenses are kept but unlinked.'))) return; await api(`/events/${id}`, { method: 'DELETE' }); toast('Event deleted'); location.hash = '#/events'; },
    sale: () => saleForm({ event_id: id, channel: 'Event' }),
    expense: () => expenseForm(null, { event_id: id, category: 'Event fees' }),
  });
}

// ---------------- reports ----------------
function rangePreset(key) {
  const d = new Date(), y = d.getFullYear(), m = d.getMonth();
  const iso = x => new Date(x.getTime() - x.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  switch (key) {
    case 'this_month': return [iso(new Date(y, m, 1)), iso(new Date(y, m + 1, 0))];
    case 'last_month': return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))];
    case 'this_quarter': { const q = Math.floor(m / 3) * 3; return [iso(new Date(y, q, 1)), iso(new Date(y, q + 3, 0))]; }
    case 'this_year': return [`${y}-01-01`, `${y}-12-31`];
    case 'last_12': return [iso(new Date(y, m - 11, 1)), iso(new Date(y, m + 1, 0))];
    default: return ['', ''];
  }
}

async function renderReports(view) {
  const [f0, t0] = rangePreset('this_year');
  view.innerHTML = `${pageHead('Reports', `Profit & loss and performance breakdowns in ${esc(state.base)}.`, '<button class="btn" data-act="csv">Export CSV</button>')}
    <div class="filters">
      <label>Period<select name="preset"><option value="this_month">This month</option><option value="last_month">Last month</option><option value="this_quarter">This quarter</option><option value="this_year" selected>This year</option><option value="last_12">Last 12 months</option><option value="all">All time</option><option value="custom">Custom</option></select></label>
      <label>From<input type="date" name="from" value="${f0}"></label><label>To<input type="date" name="to" value="${t0}"></label>
      <label>Breakdown<select name="group_by"><option value="month">By month</option><option value="brand">By brand</option><option value="product">By product</option><option value="category">By category</option><option value="channel">By channel</option><option value="event">By event</option></select></label>
      <button class="btn primary" data-act="run">Run</button>
    </div>
    <div class="grid cols-3">
      <div class="card card-pad" id="pnl"></div>
      <div class="card span-2"><div class="card-head"><h2 id="bd-title">Breakdown</h2></div><div class="chart-box"><canvas id="bd-chart"></canvas></div><div id="bd-table"></div></div>
    </div>`;
  let lastRows = [];
  const run = async () => {
    destroyCharts();
    const from = $('[name=from]', view).value, to = $('[name=to]', view).value, group = $('[name=group_by]', view).value;
    const p = new URLSearchParams(); if (from) p.set('from', from); if (to) p.set('to', to);
    const [pl, rows] = await Promise.all([api('/reports/pnl?' + p), api(`/reports/breakdown?${p}&group_by=${group}`)]);
    lastRows = rows;
    const line = (label, val, cls = '') => `<div class="pl-row ${cls}"><span>${label}</span><span>${val}</span></div>`;
    $('#pnl', view).innerHTML = `<h2 style="margin-bottom:10px">Profit & loss</h2>
      <div class="muted small" style="margin-bottom:8px">${from ? fmt.date(from) : 'Beginning'} → ${to ? fmt.date(to) : 'Today'} · ${pl.sale_count} sales · ${pl.units_sold} units</div>
      ${line('Revenue', fmt.money(pl.revenue))}
      ${line('incl. shipping charged', fmt.money(pl.shipping_income), 'sub')}
      ${line('after discounts of', fmt.money(pl.discounts), 'sub')}
      ${line('Cost of goods sold', '−' + fmt.money(pl.cogs))}
      ${line('<strong>Gross profit</strong>', `<strong>${fmt.money(pl.gross_profit)}</strong> <span class="muted small">${fmt.pct(pl.gross_margin_pct)}</span>`)}
      ${line('Operating expenses', '−' + fmt.money(pl.expenses))}
      ${pl.expenses_by_category.map(e => line(esc(e.category), fmt.money(e.total), 'sub')).join('')}
      ${line('Net profit', `<span class="${pl.net_profit < 0 ? 'bad' : 'good'}">${fmt.money(pl.net_profit)}</span> <span class="muted small">${fmt.pct(pl.net_margin_pct)}</span>`, 'total')}
      <p class="muted small" style="margin-top:14px">Stock purchased in period: ${fmt.money(pl.purchases_spend)} (inventory, not an expense until sold).</p>`;
    const label = $('[name=group_by] option:checked', view).textContent;
    $('#bd-title', view).textContent = `Breakdown ${label.toLowerCase()}`;
    const keyLabel = group === 'month' ? (k => fmt.month(k)) : (k => k);
    chart($('#bd-chart', view), {
      type: 'bar',
      data: { labels: rows.map(r => keyLabel(r.key)), datasets: [
        { label: 'Revenue', data: rows.map(r => r.revenue), backgroundColor: '#16181d', borderRadius: 4 },
        { label: group === 'month' || group === 'event' ? 'Net profit' : 'Gross profit', data: rows.map(r => (group === 'month' || group === 'event' ? r.net_profit : r.gross_profit)), backgroundColor: '#b08a4f', borderRadius: 4 },
      ] },
      options: { maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { boxWidth: 10 } } }, scales: { x: { grid: { display: false } }, y: { grid: { color: '#efede8' }, ticks: { callback: v => fmt.num(v) } } } },
    });
    const withExp = group === 'month' || group === 'event';
    $('#bd-table', view).innerHTML = table([
      { label: label.replace('By ', ''), html: r => esc(keyLabel(r.key)) },
      ...(withExp ? [] : [{ label: 'Units', key: 'units', num: true }]),
      { label: 'Revenue', num: true, html: r => fmt.money(r.revenue) },
      { label: 'COGS', num: true, html: r => fmt.money(r.cogs) },
      { label: 'Gross profit', num: true, html: r => fmt.money(r.gross_profit) },
      ...(withExp ? [{ label: 'Expenses', num: true, html: r => fmt.money(r.expenses) }, { label: 'Net profit', num: true, html: r => `<span class="${r.net_profit < 0 ? 'bad' : ''}">${fmt.money(r.net_profit)}</span>` }] : []),
    ], rows, { empty: 'No data for this period.' });
  };
  $('[name=preset]', view).addEventListener('change', e => {
    if (e.target.value === 'custom') return;
    const [f, t] = rangePreset(e.target.value);
    $('[name=from]', view).value = f; $('[name=to]', view).value = t; run();
  });
  $('[name=group_by]', view).addEventListener('change', run);
  onAct(view, {
    run,
    csv: () => {
      if (!lastRows.length) return toast('Nothing to export', 'error');
      const cols = Object.keys(lastRows[0]);
      const csv = [cols.join(','), ...lastRows.map(r => cols.map(c => `"${String(r[c] ?? '').replace(/"/g, '""')}"`).join(','))].join('\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      a.download = `obrands-report-${$('[name=group_by]', view).value}.csv`;
      a.click(); URL.revokeObjectURL(a.href);
    },
  });
  await run();
}

// ---------------- suppliers ----------------
const SUPPLIER_FIELDS = () => [
  { name: 'name', label: 'Supplier name', required: true, full: true },
  { name: 'contact_name', label: 'Contact person' },
  { name: 'phone', label: 'Phone' },
  { name: 'email', label: 'Email', type: 'email' },
  { name: 'country', label: 'Country' },
  { name: 'currency', label: 'Default currency', type: 'select', options: currencyOptions(), value: state.base },
  { name: 'address', label: 'Address' },
  { name: 'notes', label: 'Notes', type: 'textarea', full: true },
];
async function renderSuppliers(view) {
  const rows = await api('/suppliers');
  view.innerHTML = `${pageHead('Suppliers', 'Manufacturers, wholesalers and service providers.', '<button class="btn primary" data-act="new">New supplier</button>')}<div class="card" id="list"></div>`;
  $('#list', view).innerHTML = table([
    { label: 'Supplier', html: r => `<strong>${esc(r.name)}</strong>${r.contact_name ? `<div class="muted small">${esc(r.contact_name)}</div>` : ''}` },
    { label: 'Contact', html: r => [r.phone, r.email].filter(Boolean).map(esc).join('<br>') || '—' },
    { label: 'Country', html: r => esc(r.country || '—') },
    { label: 'Currency', key: 'currency' },
    { label: 'Purchases', key: 'purchase_count', num: true },
    { label: `Purchased (${state.base})`, num: true, html: r => fmt.money(r.purchased_base) },
    { label: '', cls: 'actions', html: r => `<button class="btn sm" data-act="edit" data-id="${r.id}">Edit</button> <button class="btn sm danger" data-act="del" data-id="${r.id}">✕</button>` },
  ], rows, { empty: 'No suppliers yet.' });
  const form = existing => {
    const fields = SUPPLIER_FIELDS();
    openModal({ title: existing ? 'Edit supplier' : 'New supplier', body: formGrid(fields, existing || {}), async onSubmit(f) {
      await api(existing ? `/suppliers/${existing.id}` : '/suppliers', { method: existing ? 'PUT' : 'POST', body: readForm(f, fields) });
      toast('Supplier saved'); refresh();
    } });
  };
  onAct(view, {
    new: () => form(),
    edit: id => form(rows.find(r => String(r.id) === id)),
    del: async id => { if (!(await confirmDialog('Delete this supplier? Past purchases are kept.'))) return; await api(`/suppliers/${id}`, { method: 'DELETE' }); toast('Supplier deleted'); refresh(); },
  });
}

// ---------------- catalog: brands, sizes, colors ----------------
async function renderCatalog(view) {
  const [brands, sizes, colors] = await Promise.all([api('/brands'), api('/sizes'), api('/colors')]);
  view.innerHTML = `${pageHead('Brands, sizes & colors', 'Reference lists used when creating products.')}
    <div class="grid cols-3">
      <div class="card"><div class="card-head"><h2>Brands</h2><button class="btn sm primary" data-act="new" data-id="brands">+ Add</button></div>
        ${table([{ label: 'Brand', html: r => `<strong>${esc(r.name)}</strong>${r.description ? `<div class="muted small">${esc(r.description)}</div>` : ''}` }, { label: 'Products', key: 'product_count', num: true }, { label: '', cls: 'actions', html: r => `<button class="btn sm" data-act="edit" data-id="brands:${r.id}">Edit</button> <button class="btn sm danger" data-act="del" data-id="brands:${r.id}">✕</button>` }], brands, { empty: 'No brands yet.' })}</div>
      <div class="card"><div class="card-head"><h2>Sizes</h2><button class="btn sm primary" data-act="new" data-id="sizes">+ Add</button></div>
        ${table([{ label: 'Size', key: 'name' }, { label: 'Order', key: 'sort_order', num: true }, { label: '', cls: 'actions', html: r => `<button class="btn sm" data-act="edit" data-id="sizes:${r.id}">Edit</button> <button class="btn sm danger" data-act="del" data-id="sizes:${r.id}">✕</button>` }], sizes, { empty: 'No sizes yet.' })}
        ${sizes.length ? '' : '<div style="padding:0 18px 18px"><button class="btn sm" data-act="presetSizes">Add standard sizes (XS–XXL)</button></div>'}</div>
      <div class="card"><div class="card-head"><h2>Colors</h2><button class="btn sm primary" data-act="new" data-id="colors">+ Add</button></div>
        ${table([{ label: 'Color', html: r => `${r.hex ? `<span class="swatch" style="background:${esc(r.hex)}"></span> ` : ''}${esc(r.name)}` }, { label: '', cls: 'actions', html: r => `<button class="btn sm" data-act="edit" data-id="colors:${r.id}">Edit</button> <button class="btn sm danger" data-act="del" data-id="colors:${r.id}">✕</button>` }], colors, { empty: 'No colors yet.' })}</div>
    </div>`;
  const all = { brands, sizes, colors };
  const fieldsFor = t => t === 'brands' ? [{ name: 'name', label: 'Brand name', required: true, full: true }, { name: 'description', label: 'Description', type: 'textarea', full: true }]
    : t === 'sizes' ? [{ name: 'name', label: 'Size', required: true }, { name: 'sort_order', label: 'Sort order', type: 'number', step: 1, value: 0 }]
      : [{ name: 'name', label: 'Color name', required: true }, { name: 'hex', label: 'Swatch', type: 'color', value: '#000000' }];
  const form = (t, existing) => {
    const fields = fieldsFor(t);
    openModal({ title: `${existing ? 'Edit' : 'New'} ${t.slice(0, -1)}`, body: formGrid(fields, existing || {}), async onSubmit(f) {
      await api(existing ? `/${t}/${existing.id}` : `/${t}`, { method: existing ? 'PUT' : 'POST', body: readForm(f, fields) });
      toast('Saved'); refresh();
    } });
  };
  onAct(view, {
    new: t => form(t),
    edit: key => { const [t, id] = key.split(':'); form(t, all[t].find(r => String(r.id) === id)); },
    del: async key => { const [t, id] = key.split(':'); if (!(await confirmDialog('Delete this item?'))) return; await api(`/${t}/${id}`, { method: 'DELETE' }); toast('Deleted'); refresh(); },
    presetSizes: async () => { for (const [i, n] of ['XS', 'S', 'M', 'L', 'XL', 'XXL'].entries()) await api('/sizes', { method: 'POST', body: { name: n, sort_order: (i + 1) * 10 } }); toast('Sizes added'); refresh(); },
  });
}

// ---------------- settings ----------------
async function renderSettings(view) {
  const [currencies, connections] = await Promise.all([api('/currencies'), api('/connections')]);
  state.currencies = currencies;
  const mcpUrl = `${location.origin}/mcp`;
  view.innerHTML = `${pageHead('Settings', 'Business profile, currencies, Claude connection and security.')}
    <div class="grid cols-2">
      <div class="card card-pad stack"><h2>Business</h2>
        <form class="stack" id="biz"><label>Business name<input name="business_name" value="${esc(state.settings.business_name || '')}" required></label>
        <div class="row gap"><span class="muted">Reporting currency: <strong>${esc(state.base)}</strong></span><span class="spacer" style="flex:1"></span><button class="btn primary" type="submit">Save</button></div></form>
      </div>
      ${state.local ? `<div class="card card-pad stack"><h2>Backup</h2><p class="muted" style="margin:0">No sign-in: the app only opens on this computer. Download a backup regularly.</p><div><a class="btn" href="/api/export" download>Download full backup (JSON)</a></div></div>` : `<div class="card card-pad stack"><h2>Security</h2>
        <form class="stack" id="pw"><label>Current password<input type="password" name="current_password" autocomplete="current-password" required></label>
        <label>New password<input type="password" name="new_password" autocomplete="new-password" minlength="10" required><span class="hint">Changing it signs out all devices and disconnects Claude.</span></label>
        <div class="row gap"><a class="btn" href="/api/export" download>Download full backup (JSON)</a><span style="flex:1"></span><button class="btn primary" type="submit">Change password</button></div></form>
      </div>`}
      <div class="card"><div class="card-head"><h2>Currencies</h2><button class="btn sm primary" data-act="newCur">+ Add / update rate</button></div>
        ${table([{ label: 'Code', html: r => `<strong>${esc(r.code)}</strong>${r.code === state.base ? ' <span class="badge accent">base</span>' : ''}` }, { label: 'Name', key: 'name' }, { label: `Rate (${state.base} per 1)`, num: true, html: r => fmt.num(r.rate_to_base) }, { label: 'Updated', html: r => fmt.date(r.updated_at.slice(0, 10)) }, { label: '', cls: 'actions', html: r => r.code === state.base ? '' : `<button class="btn sm" data-act="editCur" data-id="${r.code}">Edit</button> <button class="btn sm danger" data-act="delCur" data-id="${r.code}">✕</button>` }], currencies)}
        <p class="muted small" style="padding:0 18px 14px;margin:0">Each transaction stores the rate used at the time, so updating a rate never changes past reports.</p></div>
      <div class="card card-pad stack"><h2>Claude connection (MCP)</h2>
        <p class="muted" style="margin:0">Connect your Claude chat to this system as a custom connector. Claude can then read reports and record sales, purchases, expenses and events for you.</p>
        <div><div class="small muted">Connector URL</div><div class="row gap" style="margin-top:4px"><code id="mcp-url">${esc(mcpUrl)}</code><button class="btn sm" data-act="copy">Copy</button></div></div>
        ${location.protocol !== 'https:' ? '<div class="alert info">Claude can only reach this once the app is deployed on a public HTTPS address. The URL above will update automatically after deployment.</div>' : ''}
        <ol class="small" style="margin:0;padding-left:18px"><li>In Claude: Settings → Connectors → Add custom connector.</li><li>Paste the connector URL and click Add, then Connect.</li><li>Approve with your owner email and password on the screen that opens.</li></ol>
        <h3 style="margin-top:6px">Connected apps</h3>
        ${table([{ label: 'App', html: r => esc(r.client_name || 'Unnamed client') }, { label: 'Registered', html: r => fmt.date(r.created_at.slice(0, 10)) }, { label: 'Active', html: r => r.active_tokens ? '<span class="badge good">Connected</span>' : '<span class="badge">Idle</span>' }, { label: '', cls: 'actions', html: r => `<button class="btn sm danger" data-act="revoke" data-id="${esc(r.client_id)}">Revoke</button>` }], connections, { empty: 'No apps connected yet.' })}
      </div>
    </div>`;
  $('#biz', view).addEventListener('submit', async e => {
    e.preventDefault();
    try { state.settings = { ...state.settings, ...(await api('/settings', { method: 'PUT', body: Object.fromEntries(new FormData(e.target)) })) }; toast('Saved'); startApp(); }
    catch (ex) { toast(ex.message, 'error'); }
  });
  $('#pw', view)?.addEventListener('submit', async e => {
    e.preventDefault();
    if (!e.target.checkValidity()) return e.target.reportValidity();
    try { const r = await api('/auth/password', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); state.csrf = r.csrf; e.target.reset(); toast('Password changed'); }
    catch (ex) { toast(ex.message, 'error'); }
  });
  const curForm = existing => {
    const fields = [{ name: 'code', label: 'Code', required: true, placeholder: 'USD' }, { name: 'name', label: 'Name', placeholder: 'US Dollar' }, { name: 'rate_to_base', label: `${state.base} per 1 unit`, type: 'number', min: 0, required: true, full: true }];
    openModal({ title: existing ? `Update ${existing.code}` : 'Add currency', body: formGrid(fields, existing || {}), async onSubmit(f) {
      await api('/currencies', { method: 'POST', body: readForm(f, fields) }); await loadCurrencies(); toast('Currency saved'); refresh();
    } });
  };
  onAct(view, {
    newCur: () => curForm(),
    editCur: code => curForm(currencies.find(c => c.code === code)),
    delCur: async code => { if (!(await confirmDialog(`Remove ${code}? Past transactions keep their stored rates.`))) return; await api(`/currencies/${code}`, { method: 'DELETE' }); await loadCurrencies(); refresh(); },
    copy: async () => { try { await navigator.clipboard.writeText(mcpUrl); toast('Copied'); } catch { toast('Copy failed — select the URL manually', 'error'); } },
    revoke: async id => { if (!(await confirmDialog('Revoke this connection? Claude will need to reconnect.', { label: 'Revoke' }))) return; await api(`/connections/${encodeURIComponent(id)}`, { method: 'DELETE' }); toast('Connection revoked'); refresh(); },
  });
}

boot();
