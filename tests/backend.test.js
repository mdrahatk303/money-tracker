// Runs Code.gs + Parser.gs against an in-memory fake of the Google services.
// Run: node tests/backend.test.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

function fakeSheet(name) {
  return {
    name, rows: [],
    getLastRow() { return this.rows.length; },
    appendRow(r) { this.rows.push(r.slice()); },
    insertRowBefore(i) { this.rows.splice(i - 1, 0, []); },
    deleteRow(i) { this.rows.splice(i - 1, 1); },
    setFrozenRows() {},
    getRange(row, col, nr = 1, nc = 1) {
      if (typeof row === 'string') return { setNumberFormat() {} };
      const sh = this;
      return {
        getValues() {
          return Array.from({ length: nr }, (_, i) =>
            Array.from({ length: nc }, (_, j) => (sh.rows[row - 1 + i] || [])[col - 1 + j] ?? ''));
        },
        setValues(v) {
          v.forEach((r, i) => {
            const target = sh.rows[row - 1 + i] || (sh.rows[row - 1 + i] = []);
            r.forEach((x, j) => { target[col - 1 + j] = x; });
          });
        },
        setNumberFormat() {},
      };
    },
  };
}

const sheets = {};
const props = {};
const ctx = {
  console,
  SpreadsheetApp: {
    getActiveSpreadsheet: () => ({
      getSheetByName: (n) => sheets[n] || null,
      insertSheet: (n) => (sheets[n] = fakeSheet(n)),
      getSheets: () => Object.values(sheets),
      deleteSheet() {},
    }),
  },
  PropertiesService: { getScriptProperties: () => ({
    getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; }, deleteProperty: (k) => { delete props[k]; },
  }) },
  Utilities: { getUuid: () => require('crypto').randomUUID() },
  ScriptApp: { getProjectTriggers: () => [], newTrigger: () => ({ timeBased: () => ({ everyMinutes: () => ({ create() {} }) }) }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  Logger: { log() {} },
  ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ body: s, setMimeType() { return this; } }) },
  GmailApp: { search: () => mails },
};
let mails = [];
vm.createContext(ctx);
for (const f of ['Parser.gs', 'Code.gs']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script', f), 'utf8'), ctx, { filename: f });
}

ctx.setup();
const token = props.TOKEN;
assert.ok(token && token.length >= 32, 'token created');

const post = (body) => JSON.parse(ctx.doPost({ parameter: {}, postData: { contents: JSON.stringify(body) } }).body);
const get = (p) => JSON.parse(ctx.doGet({ parameter: p }).body);

// Wrong token is refused
assert.strictEqual(post({ token: 'nope', text: 'x' }).ok, false);

// SMS from a Shortcut
let r = post({ token, text: 'Rs.450.00 debited from A/c XX1234 on 05-12-26 to VPA swiggy@icici (UPI Ref No 1). Avl Bal Rs 10,000' });
assert.ok(r.ok && r.transaction, JSON.stringify(r));
assert.strictEqual(r.transaction.category, 'Food & Dining');
assert.strictEqual(r.transaction.amount, 450);

// Plain-text body with token in the URL also works
r = JSON.parse(ctx.doPost({ parameter: { token }, postData: { contents: 'Your A/c XX1234 is credited with INR 85,000.00 by NEFT from ACME salary' } }).body);
assert.strictEqual(r.transaction.category, 'Salary');

// Same debit arriving by email minutes later is a duplicate
mails = [{ getMessages: () => [{
  getId: () => 'm1', getSubject: () => 'Transaction alert',
  getPlainBody: () => 'Dear customer, Rs. 450.00 has been debited from account **1234 to swiggy@icici on 05-12-26.',
  getDate: () => new Date(), getFrom: () => 'HDFC Bank InstaAlerts <alerts@hdfcbank.bank.in>', getBody: () => '',
}, {
  getId: () => 'm2', getSubject: () => 'You spent on your card',
  getPlainBody: () => 'You have spent Rs 649 on your Credit Card ending 4321 at NETFLIX.COM.',
  getDate: () => new Date(), getFrom: () => 'alerts@hdfcbank.bank.in', getBody: () => '',
}, {
  getId: () => 'm3', getSubject: () => 'Update on refund processed for your order',
  getPlainBody: () => 'Default email text body',
  getBody: () => '<html><style>p{}</style><p>Dear Customer, the refund of &#8377; 239.76 for your order: 403-0000000-0000000, paid via UPI has been successfully credited.</p></html>',
  getDate: () => new Date(), getFrom: () => '"Amazon Pay India" <no-reply@amazonpay.in>',
}] }];
ctx.scanGmail();
ctx.scanGmail(); // second run must not re-import
let list = get({ token, action: 'list' });
assert.strictEqual(list.transactions.length, 4, JSON.stringify(list.transactions, null, 1));
const refund = list.transactions.find((t) => t.amount === 239.76);
assert.ok(refund && refund.type === 'credit' && refund.merchant === 'Amazon Pay India' && refund.category === 'Refunds', JSON.stringify(refund));
const netflix = list.transactions.find((t) => /NETFLIX/.test(t.merchant));
assert.strictEqual(netflix.category, 'Subscriptions');

// OTP is ignored
assert.strictEqual(post({ token, text: '123456 is your OTP for Rs 500 at AMAZON' }).skipped, 'not a transaction');

// Manual add, then recategorize with "remember"
r = post({ token, action: 'add', tx: { type: 'debit', amount: 120, merchant: 'Chai Point' } });
assert.strictEqual(r.transaction.category, 'Other');
r = post({ token, action: 'update', id: r.transaction.id, category: 'Food & Dining', remember: true, keyword: 'chai point' });
assert.strictEqual(r.transaction.category, 'Food & Dining');
r = post({ token, text: 'Rs 80 spent on card XX1234 at CHAI POINT KORAMANGALA' });
assert.strictEqual(r.transaction.category, 'Food & Dining', 'learned rule applies');

// Delete
post({ token, action: 'delete', id: r.transaction.id });
list = get({ token, action: 'list' });
assert.strictEqual(list.transactions.length, 5);

console.log('backend: all checks passed');
