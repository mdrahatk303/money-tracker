'use strict';

// Categories that are money moving between your own accounts: left out of totals.
const EXCLUDED = new Set(['Transfers']);
const INCOME_CATS = ['Salary', 'Refunds', 'Income', 'Transfers'];
const DEFAULT_CATS = ['Food & Dining', 'Groceries', 'Transport', 'Shopping', 'Bills & Utilities',
  'Subscriptions', 'Rent', 'Health', 'Entertainment', 'Travel', 'Cash', 'Transfers', 'Other',
  'Salary', 'Refunds', 'Income'];

const state = {
  month: firstOfMonth(new Date()),
  txs: [],
  categories: DEFAULT_CATS,
  currency: localStorage.getItem('currency') || 'INR',
  editing: null,
  catFilter: '',
};

// ---------- helpers ----------

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function firstOfMonth(d) { return new Date(d.getFullYear(), d.getMonth(), 1); }
function ymd(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function monthRange(m) {
  return { from: ymd(m), to: ymd(new Date(m.getFullYear(), m.getMonth() + 1, 0)) };
}
function money(n, cur = state.currency, signed = false) {
  let s;
  try {
    s = new Intl.NumberFormat(undefined, {
      style: 'currency', currency: cur || 'INR', minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2,
    }).format(Math.abs(n));
  } catch { s = Math.abs(n).toFixed(2); }
  if (!signed) return (n < 0 ? '−' : '') + s;
  return (n < 0 ? '−' : '+') + s;
}
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 2600);
}
function setStatus(msg) { const s = $('#status'); s.textContent = msg || ''; s.hidden = !msg; }
function settings() {
  return { url: localStorage.getItem('apiUrl') || '', token: localStorage.getItem('apiToken') || '' };
}
function isDemo() { return localStorage.getItem('demo') === '1'; }
function keywordFor(tx) { return String(tx.merchant || '').split('@')[0].trim().toLowerCase(); }

// ---------- API (Google Apps Script, or the demo store) ----------

async function api(method, params) {
  if (isDemo()) return demoApi(method, params);
  const { url, token } = settings();
  if (!url || !token) throw new Error('Not connected. Open Settings.');
  let res;
  if (method === 'GET') {
    const u = new URL(url);
    Object.entries({ ...params, token }).forEach(([k, v]) => u.searchParams.set(k, v));
    res = await fetch(u);
  } else {
    // text/plain avoids a CORS preflight, which Apps Script does not answer.
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...params, token }),
    });
  }
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function cacheKey() { return `cache:${isDemo() ? 'demo' : 'live'}:${ymd(state.month)}`; }

async function load() {
  const cached = localStorage.getItem(cacheKey());
  if (cached) { state.txs = JSON.parse(cached); render(); }
  if (!isDemo() && !settings().url) {
    setStatus('Not connected yet. Open Settings to connect your Google Sheet, or try the demo data.');
    if (!cached) { state.txs = []; render(); }
    return;
  }
  try {
    await flushQueue();
    const data = await api('GET', { action: 'list', ...monthRange(state.month) });
    state.txs = data.transactions.concat(pendingForMonth());
    if (data.categories) state.categories = data.categories;
    if (data.currency) { state.currency = data.currency; localStorage.setItem('currency', data.currency); }
    localStorage.setItem(cacheKey(), JSON.stringify(data.transactions));
    setStatus('');
  } catch (err) {
    setStatus(navigator.onLine ? `Couldn't refresh: ${err.message}` : 'Offline. Showing saved data.');
  }
  render();
}

// Manual entries made offline wait here until the next successful connection.
function queue() { return JSON.parse(localStorage.getItem('queue') || '[]'); }
function pendingForMonth() {
  const { from, to } = monthRange(state.month);
  return queue().filter((t) => t.date.slice(0, 10) >= from && t.date.slice(0, 10) <= to)
    .map((t) => ({ ...t, id: 'pending', source: 'pending' }));
}
async function flushQueue() {
  const q = queue();
  while (q.length) {
    await api('POST', { action: 'add', tx: q[0] });
    q.shift();
    localStorage.setItem('queue', JSON.stringify(q));
  }
}

// ---------- rendering ----------

function totals(txs) {
  let income = 0, spent = 0;
  const byCat = new Map();
  for (const t of txs) {
    if (EXCLUDED.has(t.category)) continue;
    if (t.type === 'credit') income += t.amount;
    else {
      spent += t.amount;
      byCat.set(t.category, (byCat.get(t.category) || 0) + t.amount);
    }
  }
  const cats = [...byCat.entries()].sort((a, b) => b[1] - a[1]);
  return { income, spent, saved: income - spent, cats };
}

function render() {
  $('#month-label').textContent = state.month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  $('#next-month').disabled = state.month >= firstOfMonth(new Date());

  const { income, spent, saved, cats } = totals(state.txs);
  $('#in-value').textContent = money(income);
  $('#out-value').textContent = money(spent);
  $('#saved-value').textContent = money(saved);
  $('#saved-rate').textContent = income > 0
    ? `${Math.round((saved / income) * 100)}% of what came in`
    : (spent > 0 ? 'No income recorded yet this month' : '');

  const others = new Set(state.txs.map((t) => t.currency).filter((c) => c && c !== state.currency));
  if (others.size) setStatus(`Totals mix currencies (${[...others].join(', ')}). They are added as if they were ${state.currency}.`);

  renderCategories(cats, spent);
  renderList($('#recent-list'), state.txs.slice(0, 5));
  renderTransactions();
  fillCategorySelects();
}

function renderCategories(cats, spent) {
  const chart = $('#cat-chart');
  const tbody = $('#cat-table tbody');
  if (!cats.length) {
    chart.innerHTML = '<div class="empty">No spending yet this month.</div>';
    tbody.innerHTML = '';
    return;
  }
  const max = cats[0][1];
  chart.innerHTML = cats.map(([cat, amt]) => `
    <button class="cat-row" data-cat="${esc(cat)}" aria-label="${esc(cat)}: ${esc(money(amt))}, ${Math.round(amt / spent * 100)} percent. Show transactions">
      <div class="cat-top"><span>${esc(cat)}</span>
        <span class="cat-amt">${esc(money(amt))} · ${Math.round(amt / spent * 100)}%</span></div>
      <div class="cat-track"><div class="cat-bar" style="width:${(amt / max * 100).toFixed(1)}%"></div></div>
    </button>`).join('');
  tbody.innerHTML = cats.map(([cat, amt]) =>
    `<tr><td>${esc(cat)}</td><td>${esc(money(amt))}</td><td>${Math.round(amt / spent * 100)}%</td></tr>`).join('');
}

function txItem(t) {
  const credit = t.type === 'credit';
  const name = t.merchant || (credit ? 'Money received' : 'Payment');
  const d = new Date(t.date);
  const meta = [t.category, d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }),
    t.source === 'pending' ? 'waiting to sync' : t.source].filter(Boolean).join(' · ');
  return `<li class="tx" data-id="${esc(t.id)}" tabindex="0">
    <div class="tx-icon" aria-hidden="true">${esc(name.trim().charAt(0).toUpperCase() || '?')}</div>
    <div class="tx-main"><div class="tx-name">${esc(name)}</div><div class="tx-meta">${esc(meta)}</div></div>
    <div class="amt ${credit ? 'income' : ''}">${esc(money(credit ? t.amount : -t.amount, t.currency || state.currency, true))}</div>
  </li>`;
}

function renderList(el, txs) {
  el.innerHTML = txs.length ? txs.map(txItem).join('') : '<li class="empty">No transactions yet.</li>';
}

function renderTransactions() {
  const q = $('#search').value.trim().toLowerCase();
  const cat = state.catFilter;
  const list = state.txs.filter((t) =>
    (!cat || t.category === cat) &&
    (!q || [t.merchant, t.note, t.category, t.account].join(' ').toLowerCase().includes(q)));
  const groups = new Map();
  for (const t of list) {
    const key = new Date(t.date).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  $('#tx-groups').innerHTML = list.length
    ? [...groups.entries()].map(([k, ts]) =>
        `<div class="group-title">${esc(k)}</div><ul class="tx-list card">${ts.map(txItem).join('')}</ul>`).join('')
    : '<div class="card empty">Nothing matches.</div>';
}

function fillCategorySelects() {
  const opts = state.categories.map((c) => `<option>${esc(c)}</option>`).join('');
  const f = $('#filter-cat');
  f.innerHTML = '<option value="">All categories</option>' + opts;
  f.value = state.catFilter;
  const add = $('#add-category');
  const keep = add.value;
  add.innerHTML = opts;
  add.value = keep || 'Other';
  $('#edit-category').innerHTML = opts;
}

// ---------- navigation ----------

function go(name) {
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
  document.querySelectorAll('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.go === name));
  window.scrollTo(0, 0);
  if (name === 'add') $('#add-form [name=date]').value = ymd(new Date());
  if (name === 'settings') fillSettings();
}

// ---------- edit ----------

function openEdit(id) {
  const t = state.txs.find((x) => x.id === id);
  if (!t || t.source === 'pending') return;
  state.editing = t;
  const f = $('#edit-form');
  $('#edit-title').textContent = t.merchant || (t.type === 'credit' ? 'Money received' : 'Payment');
  $('#edit-summary').textContent = `${money(t.type === 'credit' ? t.amount : -t.amount, t.currency, true)} · ` +
    `${new Date(t.date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}` +
    (t.account ? ` · acct ${t.account}` : '');
  f.category.value = t.category;
  f.note.value = t.note || '';
  const kw = keywordFor(t);
  $('#edit-keyword').textContent = kw || 'this merchant';
  f.remember.checked = !!kw;
  f.remember.closest('label').hidden = !kw;
  $('#edit-dialog').showModal();
}

async function saveEdit(action) {
  const t = state.editing;
  const f = $('#edit-form');
  try {
    if (action === 'delete') {
      if (!confirm('Delete this transaction?')) return;
      await api('POST', { action: 'delete', id: t.id });
      toast('Deleted');
    } else if (action === 'save') {
      const changedCat = f.category.value !== t.category;
      await api('POST', {
        action: 'update', id: t.id, category: f.category.value, note: f.note.value,
        remember: changedCat && f.remember.checked, keyword: keywordFor(t),
      });
      toast(changedCat && f.remember.checked ? `Saved. Future “${keywordFor(t)}” go to ${f.category.value}` : 'Saved');
    } else return;
    await load();
  } catch (err) { toast(err.message); }
}

// ---------- add ----------

async function addTx(e) {
  e.preventDefault();
  const f = e.target;
  const amount = Number(String(f.amount.value).replace(/,/g, ''));
  if (!(amount > 0)) { toast('Enter an amount'); return; }
  const now = new Date();
  const [y, m, d] = f.date.value.split('-').map(Number);
  const date = new Date(y, m - 1, d, now.getHours(), now.getMinutes());
  const tx = {
    type: f.type.value, amount, merchant: f.merchant.value.trim(), category: f.category.value,
    note: f.note.value.trim(), date: date.toISOString(), currency: state.currency,
  };
  try {
    await api('POST', { action: 'add', tx });
    toast('Saved');
  } catch (err) {
    if (navigator.onLine && !/fetch|network/i.test(err.message)) { toast(err.message); return; }
    const q = queue(); q.push(tx); localStorage.setItem('queue', JSON.stringify(q));
    toast('Offline. Saved on this phone and will sync later.');
  }
  f.amount.value = ''; f.merchant.value = ''; f.note.value = '';
  state.month = firstOfMonth(date);
  go('overview');
  load();
}

// ---------- settings ----------

function fillSettings() {
  const f = $('#settings-form');
  const s = settings();
  f.url.value = s.url; f.token.value = s.token;
  $('#mode-note').textContent = isDemo()
    ? 'You are looking at demo data. Nothing is sent anywhere.'
    : (s.url ? 'Connected to your Google Sheet.' : 'Not connected yet.');
  $('#demo-btn').textContent = isDemo() ? 'Leave demo mode' : 'Use demo data';
}

async function saveSettings(e) {
  e.preventDefault();
  const f = e.target;
  localStorage.setItem('apiUrl', f.url.value.trim());
  localStorage.setItem('apiToken', f.token.value.trim());
  localStorage.removeItem('demo');
  try {
    await api('GET', { action: 'ping' });
    toast('Connected');
    go('overview');
    load();
  } catch (err) { toast(`Couldn't connect: ${err.message}`); }
  fillSettings();
}

function exportCsv() {
  const head = ['Date', 'Type', 'Amount', 'Currency', 'Merchant', 'Category', 'Account', 'Source', 'Note'];
  const rows = state.txs.map((t) => [t.date, t.type, t.amount, t.currency, t.merchant, t.category, t.account, t.source, t.note]);
  const csv = [head, ...rows].map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = `money-${ymd(state.month).slice(0, 7)}.csv`;
  a.click();
}

// ---------- demo data ----------

function demoStore() {
  let s = JSON.parse(localStorage.getItem('demo-tx') || 'null');
  if (s) return s;
  const now = new Date();
  const samples = [
    ['credit', 85000, 'ACME TECHNOLOGIES', 'Salary', 1, 'gmail'],
    ['debit', 22000, 'Landlord', 'Rent', 2, 'sms'],
    ['debit', 450, 'swiggy@icici', 'Food & Dining', 3, 'sms'],
    ['debit', 1249, 'AMAZON PAY INDIA', 'Shopping', 4, 'gmail'],
    ['debit', 649, 'NETFLIX.COM', 'Subscriptions', 5, 'gmail'],
    ['debit', 1830, 'BIGBASKET', 'Groceries', 6, 'sms'],
    ['debit', 310, 'UBER INDIA', 'Transport', 7, 'sms'],
    ['debit', 2400, 'TATA POWER electricity', 'Bills & Utilities', 8, 'gmail'],
    ['debit', 520, 'zomato@hdfc', 'Food & Dining', 9, 'sms'],
    ['credit', 3000, 'Rahul', 'Income', 10, 'sms'],
    ['debit', 2000, 'ATM MG ROAD', 'Cash', 11, 'sms'],
    ['debit', 899, 'APOLLO PHARMACY', 'Health', 12, 'sms'],
    ['debit', 260, 'BLINKIT', 'Groceries', 13, 'sms'],
    ['debit', 5000, 'Own savings a/c', 'Transfers', 14, 'sms'],
    ['debit', 180, 'Tea stall', 'Food & Dining', 15, 'manual'],
  ];
  s = [];
  for (const back of [0, 1]) {
    const m = new Date(now.getFullYear(), now.getMonth() - back, 1);
    samples.forEach(([type, amount, merchant, category, day, source], i) => {
      const d = new Date(m.getFullYear(), m.getMonth(), day, 9 + (i % 10), (i * 7) % 60);
      if (d > now) return;
      s.push({ id: `d${back}${i}`, date: d.toISOString(), type, amount: Math.round(amount * (back ? 0.9 + (i % 3) * 0.1 : 1)),
        currency: 'INR', merchant, category, account: '1234', source, note: '' });
    });
  }
  localStorage.setItem('demo-tx', JSON.stringify(s));
  return s;
}

function demoApi(method, p) {
  const s = demoStore();
  const save = () => localStorage.setItem('demo-tx', JSON.stringify(s));
  if (p.action === 'ping') return { ok: true };
  if (p.action === 'list') {
    return {
      ok: true, categories: DEFAULT_CATS, currency: 'INR',
      transactions: s.filter((t) => ymd(new Date(t.date)) >= p.from && ymd(new Date(t.date)) <= p.to)
        .sort((a, b) => (a.date < b.date ? 1 : -1)),
    };
  }
  if (p.action === 'add') {
    const t = { id: 'm' + Date.now(), account: '', source: 'manual', ...p.tx };
    if (!t.category) t.category = t.type === 'credit' ? 'Income' : 'Other';
    s.push(t); save(); return { ok: true, transaction: t };
  }
  const i = s.findIndex((t) => t.id === p.id);
  if (i < 0) throw new Error('Transaction not found');
  if (p.action === 'delete') { s.splice(i, 1); save(); return { ok: true }; }
  if (p.action === 'update') {
    s[i] = { ...s[i], category: p.category || s[i].category, note: p.note ?? s[i].note };
    if (p.remember && p.keyword) s.forEach((t) => { if (keywordFor(t) === p.keyword) t.category = p.category; });
    save(); return { ok: true, transaction: s[i] };
  }
  throw new Error('Unknown action');
}

// ---------- wire up ----------

document.addEventListener('click', (e) => {
  const nav = e.target.closest('[data-go]');
  if (nav) { go(nav.dataset.go); return; }
  const cat = e.target.closest('.cat-row');
  if (cat) { state.catFilter = cat.dataset.cat; go('transactions'); renderTransactions(); fillCategorySelects(); return; }
  const tx = e.target.closest('.tx[data-id]');
  if (tx) openEdit(tx.dataset.id);
});
document.addEventListener('keydown', (e) => {
  const tx = e.target.closest?.('.tx[data-id]');
  if (tx && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openEdit(tx.dataset.id); }
});
$('#prev-month').onclick = () => { state.month = new Date(state.month.getFullYear(), state.month.getMonth() - 1, 1); load(); };
$('#next-month').onclick = () => { state.month = new Date(state.month.getFullYear(), state.month.getMonth() + 1, 1); load(); };
$('#search').oninput = renderTransactions;
$('#filter-cat').onchange = (e) => { state.catFilter = e.target.value; renderTransactions(); };
$('#toggle-cat-table').onclick = (e) => {
  const tbl = $('#cat-table'); const showTable = tbl.hidden;
  tbl.hidden = !showTable; $('#cat-chart').hidden = showTable;
  e.target.textContent = showTable ? 'Chart' : 'Table';
};
$('#edit-dialog').addEventListener('close', () => saveEdit($('#edit-dialog').returnValue));
$('#add-form').onsubmit = addTx;
$('#settings-form').onsubmit = saveSettings;
$('#demo-btn').onclick = () => {
  if (isDemo()) localStorage.removeItem('demo'); else localStorage.setItem('demo', '1');
  fillSettings(); go('overview'); load();
};
$('#export-btn').onclick = exportCsv;
window.addEventListener('online', load);
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
load();
