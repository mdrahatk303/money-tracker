/**
 * Finance Tracker backend: Google Apps Script bound to a Google Sheet.
 *
 *  - setup()      creates the sheets, a secret token and the Gmail timer. Run once.
 *  - doPost(e)    receives bank SMS from iPhone Shortcuts and edits from the app.
 *  - doGet(e)     returns transactions to the app.
 *  - scanGmail()  runs every 10 minutes and imports bank alert emails.
 *
 * Every request must carry the token that setup() shows you.
 */

var TX_SHEET = 'Transactions';
var RULES_SHEET = 'Rules';
var CONFIG_SHEET = 'Config';
var TX_HEADERS = ['ID', 'Date', 'Type', 'Amount', 'Currency', 'Merchant', 'Category',
  'Account', 'Source', 'Note', 'Raw', 'SourceId', 'Created'];
var DUPLICATE_WINDOW_MIN = 30;

var DEFAULT_CONFIG = [
  ['DEFAULT_CURRENCY', 'INR', 'Used when a message has no currency symbol'],
  ['GMAIL_QUERY', 'from:(alerts@hdfcbank.bank.in OR no-reply@amazonpay.in OR ' +
    'payments-messages@amazon.in) (debited OR credited OR reversed OR refund)',
    'Gmail search for bank alerts. Add other banks with OR inside from:( )'],
  ['GMAIL_ENABLED', 'TRUE', 'Set to FALSE to pause Gmail import']
];

// First matching keyword wins, so specific words sit above general ones.
var DEFAULT_RULES = [
  ['salary', 'Salary'], ['payroll', 'Salary'],
  ['refund', 'Refunds'], ['cashback', 'Refunds'],
  ['uber eats', 'Food & Dining'], ['swiggy', 'Food & Dining'], ['zomato', 'Food & Dining'],
  ['foodpanda', 'Food & Dining'], ['doordash', 'Food & Dining'], ['starbucks', 'Food & Dining'],
  ['mcdonald', 'Food & Dining'], ['kfc', 'Food & Dining'], ['domino', 'Food & Dining'],
  ['pizza', 'Food & Dining'], ['restaurant', 'Food & Dining'], ['cafe', 'Food & Dining'],
  ['instamart', 'Groceries'], ['blinkit', 'Groceries'], ['zepto', 'Groceries'],
  ['bigbasket', 'Groceries'], ['dmart', 'Groceries'], ['chaldal', 'Groceries'],
  ['carrefour', 'Groceries'], ['walmart', 'Groceries'], ['grocery', 'Groceries'],
  ['supermarket', 'Groceries'],
  ['uber', 'Transport'], ['ola', 'Transport'], ['rapido', 'Transport'], ['lyft', 'Transport'],
  ['pathao', 'Transport'], ['metro', 'Transport'], ['fuel', 'Transport'], ['petrol', 'Transport'],
  ['netflix', 'Subscriptions'], ['spotify', 'Subscriptions'], ['youtube', 'Subscriptions'],
  ['hotstar', 'Subscriptions'], ['apple.com', 'Subscriptions'], ['icloud', 'Subscriptions'],
  ['prime video', 'Subscriptions'], ['openai', 'Subscriptions'],
  ['amazon', 'Shopping'], ['flipkart', 'Shopping'], ['myntra', 'Shopping'], ['ajio', 'Shopping'],
  ['meesho', 'Shopping'], ['daraz', 'Shopping'], ['target', 'Shopping'], ['ebay', 'Shopping'],
  ['electricity', 'Bills & Utilities'], ['broadband', 'Bills & Utilities'],
  ['airtel', 'Bills & Utilities'], ['jio', 'Bills & Utilities'], ['vodafone', 'Bills & Utilities'],
  ['grameenphone', 'Bills & Utilities'], ['recharge', 'Bills & Utilities'],
  ['bill', 'Bills & Utilities'],
  ['rent', 'Rent'],
  ['pharmacy', 'Health'], ['hospital', 'Health'], ['clinic', 'Health'], ['apollo', 'Health'],
  ['bookmyshow', 'Entertainment'], ['pvr', 'Entertainment'], ['cinema', 'Entertainment'],
  ['makemytrip', 'Travel'], ['airbnb', 'Travel'], ['booking.com', 'Travel'], ['hotel', 'Travel'],
  ['atm', 'Cash'], ['cash withdrawal', 'Cash']
];

var CATEGORIES = ['Food & Dining', 'Groceries', 'Transport', 'Shopping', 'Bills & Utilities',
  'Subscriptions', 'Rent', 'Health', 'Entertainment', 'Travel', 'Cash', 'Transfers',
  'Other', 'Salary', 'Refunds', 'Income'];

// ---------- setup ----------

function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var tx = ss.getSheetByName(TX_SHEET) || ss.insertSheet(TX_SHEET);
  if (tx.getLastRow() === 0) {
    tx.appendRow(TX_HEADERS);
    tx.setFrozenRows(1);
    tx.getRange('A:A').setNumberFormat('@');
    tx.getRange('L:L').setNumberFormat('@');
  }
  var rules = ss.getSheetByName(RULES_SHEET) || ss.insertSheet(RULES_SHEET);
  if (rules.getLastRow() === 0) {
    rules.appendRow(['Keyword', 'Category']);
    rules.getRange(2, 1, DEFAULT_RULES.length, 2).setValues(DEFAULT_RULES);
    rules.setFrozenRows(1);
  }
  var cfg = ss.getSheetByName(CONFIG_SHEET) || ss.insertSheet(CONFIG_SHEET);
  if (cfg.getLastRow() === 0) {
    cfg.appendRow(['Key', 'Value', 'Notes']);
    cfg.getRange(2, 1, DEFAULT_CONFIG.length, 3).setValues(DEFAULT_CONFIG);
    cfg.setFrozenRows(1);
  }
  var blank = ss.getSheetByName('Sheet1');
  if (blank && blank.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(blank);

  var props = PropertiesService.getScriptProperties();
  var token = props.getProperty('TOKEN');
  if (!token) {
    token = Utilities.getUuid().replace(/-/g, '');
    props.setProperty('TOKEN', token);
  }

  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'scanGmail') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('scanGmail').timeBased().everyMinutes(10).create();

  Logger.log('Setup done. Your secret token is:\n\n' + token +
    '\n\nKeep it private. You will paste it into the app and the iPhone Shortcut.');
}

/** Run this if your token ever leaks; then update the app and Shortcut. */
function resetToken() {
  PropertiesService.getScriptProperties().deleteProperty('TOKEN');
  setup();
}

// ---------- web API ----------

function doGet(e) {
  return handle_(e, function (p) {
    var action = p.action || 'list';
    if (action === 'ping') return { ok: true };
    if (action === 'list') {
      return {
        ok: true,
        transactions: listTransactions_(p.from, p.to),
        categories: CATEGORIES,
        currency: getConfig_().DEFAULT_CURRENCY || ''
      };
    }
    throw new Error('Unknown action: ' + action);
  });
}

function doPost(e) {
  return handle_(e, function (p) {
    var action = p.action || 'ingest';
    if (action === 'ingest') return ingest_(p.text, p.source || 'sms', p.date, null);
    if (action === 'add') return { ok: true, transaction: addManual_(p.tx || {}) };
    if (action === 'update') return { ok: true, transaction: updateTx_(p) };
    if (action === 'delete') { deleteTx_(p.id); return { ok: true }; }
    throw new Error('Unknown action: ' + action);
  });
}

function handle_(e, fn) {
  var out;
  try {
    var p = {};
    var q = (e && e.parameter) || {};
    Object.keys(q).forEach(function (k) { p[k] = q[k]; });
    if (e && e.postData && e.postData.contents) {
      var body = e.postData.contents;
      try {
        var json = JSON.parse(body);
        Object.keys(json).forEach(function (k) { p[k] = json[k]; });
      } catch (err) {
        if (!p.text) p.text = body; // plain text body from a Shortcut
      }
    }
    var token = PropertiesService.getScriptProperties().getProperty('TOKEN');
    if (!token || p.token !== token) throw new Error('Invalid token');
    out = fn(p);
  } catch (err) {
    out = { ok: false, error: String(err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out))
    .setMimeType(ContentService.MimeType.JSON);
}

// ---------- transactions ----------

function sheet_(name) { return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name); }

function getConfig_() {
  var out = {};
  var sh = sheet_(CONFIG_SHEET);
  if (!sh || sh.getLastRow() < 2) return out;
  sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(function (r) {
    if (r[0]) out[String(r[0]).trim()] = String(r[1]).trim();
  });
  return out;
}

function rowToTx_(r) {
  var d = r[1] instanceof Date ? r[1].toISOString() : String(r[1]);
  return {
    id: String(r[0]), date: d, type: r[2], amount: Number(r[3]), currency: r[4],
    merchant: r[5], category: r[6], account: String(r[7]), source: r[8], note: r[9]
  };
}

function allRows_() {
  var sh = sheet_(TX_SHEET);
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, TX_HEADERS.length).getValues();
}

function listTransactions_(from, to) {
  var start = from ? new Date(from + 'T00:00:00') : new Date(0);
  var end = to ? new Date(to + 'T23:59:59') : new Date(8640000000000000);
  return allRows_()
    .map(rowToTx_)
    .filter(function (t) { var d = new Date(t.date); return d >= start && d <= end; })
    .sort(function (a, b) { return a.date < b.date ? 1 : -1; });
}

function categorize_(text, type) {
  var hay = String(text || '').toLowerCase();
  var sh = sheet_(RULES_SHEET);
  if (sh && sh.getLastRow() > 1) {
    var rules = sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues();
    for (var i = 0; i < rules.length; i++) {
      var kw = String(rules[i][0]).toLowerCase().trim();
      if (!kw) continue;
      var re = new RegExp('(^|[^a-z0-9])' + kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z0-9]|$)');
      if (re.test(hay)) {
        var cat = rules[i][1];
        // An income keyword on a debit (or vice versa) is not trusted.
        var incomeCat = cat === 'Salary' || cat === 'Refunds' || cat === 'Income';
        if (incomeCat === (type === 'credit')) return cat;
      }
    }
  }
  return type === 'credit' ? 'Income' : 'Other';
}

/** Same amount and direction within 30 minutes: the bank sent both an SMS and an email. */
function isDuplicate_(rows, tx, sourceId) {
  var t = new Date(tx.date).getTime();
  for (var i = rows.length - 1; i >= 0; i--) {
    var r = rows[i];
    if (sourceId && String(r[11]) === sourceId) return true;
    if (r[8] === 'manual') continue;
    if (r[2] !== tx.type || Number(r[3]) !== tx.amount) continue;
    if (tx.account && r[7] && String(r[7]) !== tx.account) continue;
    var rt = new Date(r[1]).getTime();
    if (Math.abs(rt - t) <= DUPLICATE_WINDOW_MIN * 60000) return true;
  }
  return false;
}

function appendTx_(tx, raw, sourceId) {
  var row = [
    Utilities.getUuid().slice(0, 8), new Date(tx.date), tx.type, tx.amount,
    tx.currency || getConfig_().DEFAULT_CURRENCY || '', tx.merchant || '', tx.category,
    tx.account || '', tx.source, tx.note || '', String(raw || '').slice(0, 1000),
    sourceId || '', new Date()
  ];
  sheet_(TX_SHEET).appendRow(row);
  return rowToTx_(row);
}

/** Subject + body. Some senders (Amazon) put only a placeholder in the plain-text part. */
function messageText_(msg) {
  var body = msg.getPlainBody() || '';
  if (body.replace(/\s+/g, ' ').trim().length < 80) {
    var html = String(msg.getBody() || '').replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
      .replace(/&#8377;|&#x20b9;/gi, '\u20B9');
    if (html.trim().length > body.trim().length) body = html;
  }
  return msg.getSubject() + '\n' + body;
}

/** "Amazon Pay India <no-reply@amazonpay.in>" -> "Amazon Pay India", but not for banks. */
function senderName_(msg) {
  var from = String(msg.getFrom() || '');
  var name = from.replace(/<.*>/, '').replace(/"/g, '').trim();
  return /bank|alert/i.test(from) ? '' : name;
}

function ingest_(text, source, date, sourceId, fallbackMerchant) {
  var parsed = parseTransaction(text);
  if (!parsed) return { ok: true, skipped: 'not a transaction' };
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var tx = {
      date: date ? new Date(date).toISOString() : new Date().toISOString(),
      type: parsed.type, amount: parsed.amount, currency: parsed.currency,
      merchant: parsed.merchant || fallbackMerchant || '', account: parsed.account, source: source
    };
    if (isDuplicate_(allRows_(), tx, sourceId)) return { ok: true, skipped: 'duplicate' };
    tx.category = categorize_(tx.merchant + ' ' + text, parsed.type);
    return { ok: true, transaction: appendTx_(tx, text, sourceId) };
  } finally {
    lock.releaseLock();
  }
}

function addManual_(t) {
  var amount = Number(t.amount);
  if (!(amount > 0)) throw new Error('Amount must be a positive number');
  var type = t.type === 'credit' ? 'credit' : 'debit';
  var tx = {
    date: t.date ? new Date(t.date).toISOString() : new Date().toISOString(),
    type: type, amount: amount, currency: t.currency, merchant: t.merchant || '',
    category: t.category || categorize_(t.merchant, type), source: 'manual', note: t.note || ''
  };
  return appendTx_(tx, '', '');
}

function findRow_(id) {
  var sh = sheet_(TX_SHEET);
  if (sh.getLastRow() < 2) return -1;
  var ids = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(id)) return i + 2;
  return -1;
}

function updateTx_(p) {
  var sh = sheet_(TX_SHEET);
  var row = findRow_(p.id);
  if (row < 0) throw new Error('Transaction not found');
  var range = sh.getRange(row, 1, 1, TX_HEADERS.length);
  var r = range.getValues()[0];
  if (p.category) r[6] = p.category;
  if (p.note !== undefined) r[9] = p.note;
  if (p.merchant !== undefined) r[5] = p.merchant;
  if (p.amount !== undefined && Number(p.amount) > 0) r[3] = Number(p.amount);
  if (p.type === 'debit' || p.type === 'credit') r[2] = p.type;
  range.setValues([r]);
  if (p.remember && p.category && p.keyword) {
    // New rule goes to the top so it beats the defaults.
    var rules = sheet_(RULES_SHEET);
    rules.insertRowBefore(2);
    rules.getRange(2, 1, 1, 2).setValues([[String(p.keyword).toLowerCase(), p.category]]);
  }
  return rowToTx_(r);
}

function deleteTx_(id) {
  var row = findRow_(id);
  if (row < 0) throw new Error('Transaction not found');
  sheet_(TX_SHEET).deleteRow(row);
}

// ---------- Gmail ----------

function scanGmail() {
  var cfg = getConfig_();
  if (String(cfg.GMAIL_ENABLED).toUpperCase() === 'FALSE') return;
  var query = (cfg.GMAIL_QUERY || DEFAULT_CONFIG[1][1]) + ' newer_than:3d';
  var props = PropertiesService.getScriptProperties();
  var seen = JSON.parse(props.getProperty('GMAIL_SEEN') || '[]');
  var seenSet = {};
  seen.forEach(function (id) { seenSet[id] = true; });

  var threads = GmailApp.search(query, 0, 50);
  threads.forEach(function (thread) {
    thread.getMessages().forEach(function (msg) {
      var id = msg.getId();
      if (seenSet[id]) return;
      seenSet[id] = true;
      seen.push(id);
      ingest_(messageText_(msg), 'gmail', msg.getDate().toISOString(), 'gmail:' + id, senderName_(msg));
    });
  });
  props.setProperty('GMAIL_SEEN', JSON.stringify(seen.slice(-800)));
}

/** Run by hand once to import the last 60 days of bank emails. */
function importOldEmails() {
  var cfg = getConfig_();
  var threads = GmailApp.search((cfg.GMAIL_QUERY || DEFAULT_CONFIG[1][1]) + ' newer_than:60d', 0, 300);
  var n = 0;
  threads.forEach(function (thread) {
    thread.getMessages().forEach(function (msg) {
      var r = ingest_(messageText_(msg), 'gmail', msg.getDate().toISOString(),
        'gmail:' + msg.getId(), senderName_(msg));
      if (r.transaction) n++;
    });
  });
  Logger.log('Imported ' + n + ' transactions.');
}

// ======================================================================
// Parser: reads bank SMS and emails
// ======================================================================

/**
 * Turns the text of a bank SMS or email into a transaction.
 *
 * parseTransaction(text) returns null when the text is not a completed
 * transaction (OTPs, payment reminders, declined payments, promotions), or:
 *   { type: 'debit'|'credit', amount: Number, currency: String|null,
 *     merchant: String, account: String, balance: Number|null }
 *
 * Plain JavaScript with no Apps Script services, so tests can run it in Node.
 */

var CURRENCY_TOKENS = [
  ['INR', 'INR'], ['Rs.', 'INR'], ['Rs', 'INR'], ['₹', 'INR'],
  ['USD', 'USD'], ['US$', 'USD'], ['$', 'USD'],
  ['BDT', 'BDT'], ['Tk.', 'BDT'], ['Tk', 'BDT'], ['৳', 'BDT'],
  ['EUR', 'EUR'], ['€', 'EUR'], ['GBP', 'GBP'], ['£', 'GBP'],
  ['AED', 'AED'], ['SAR', 'SAR'], ['QAR', 'QAR'], ['PKR', 'PKR'],
  ['LKR', 'LKR'], ['NPR', 'NPR'], ['SGD', 'SGD'], ['MYR', 'MYR'],
  ['RM', 'MYR'], ['CAD', 'CAD'], ['AUD', 'AUD']
];

function escapeRe_(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

var CURRENCY_ALT_ = CURRENCY_TOKENS
  .map(function (t) { return t[0]; })
  .sort(function (a, b) { return b.length - a.length; })
  .map(escapeRe_).join('|');

// 1,234.56 / 1,23,456.00 / 1234 / 1234.5
var AMOUNT_PART_ = '(\\d{1,3}(?:,\\d{2,3})+(?:\\.\\d{1,2})?|\\d+(?:\\.\\d{1,2})?)';

// Currency before the amount ("Rs. 500", "$12.99") or after it ("500 BDT").
var MONEY_RE_ = new RegExp(
  '(?:(' + CURRENCY_ALT_ + ')\\s?' + AMOUNT_PART_ + ')' +
  '|(?:' + AMOUNT_PART_ + '\\s?(' + CURRENCY_ALT_ + ')(?![A-Za-z]))', 'gi');

// Strong words settle the direction on their own; weak words are used only
// when no strong word is present ("payment of Rs 500 received" is a credit).
var STRONG_DEBIT_ = ['debited', 'spent', 'withdrawn', 'charged', 'deducted', 'dr'];
var STRONG_CREDIT_ = ['credited', 'received', 'deposited', 'refund', 'refunded', 'cashback', 'cr'];
var WEAK_DEBIT_ = ['debit', 'paid', 'sent', 'purchase', 'purchased', 'payment of',
  'payment to', 'transferred', 'txn of', 'used at', 'withdrawal'];
var WEAK_CREDIT_ = ['credit', 'deposit', 'salary', 'added to'];
var DEBIT_WORDS_ = STRONG_DEBIT_.concat(WEAK_DEBIT_);
var CREDIT_WORDS_ = STRONG_CREDIT_.concat(WEAK_CREDIT_);

var IGNORE_RE_ = new RegExp([
  '\\botp\\b', 'one[ -]?time password', 'verification code', 'is your code',
  'will be (?:debited|charged|deducted)', '\\bis due\\b', 'due (?:date|on|by)',
  'minimum (?:amount )?due', '\\bdeclined\\b', '\\bfailed\\b', 'unsuccessful',
  'has requested', 'requested money', 'pre-?approved', 'eligible for',
  'apply now', 'statement (?:is|has been) generated'
].join('|'), 'i');

var BALANCE_HINT_RE_ = /(bal(?:ance)?|avl|avbl|available|limit|outstanding|total due|min(?:imum)? due)[^0-9]{0,20}$/i;

function currencyCode_(token) {
  var lower = token.toLowerCase();
  for (var i = 0; i < CURRENCY_TOKENS.length; i++) {
    if (CURRENCY_TOKENS[i][0].toLowerCase() === lower) return CURRENCY_TOKENS[i][1];
  }
  return null;
}

function toNumber_(s) { return Number(String(s).replace(/,/g, '')); }

function wordIndex_(text, words) {
  var best = { index: -1, word: null };
  words.forEach(function (w) {
    var re = new RegExp('(?:^|[^a-z])' + escapeRe_(w) + '(?![a-z])', 'i');
    var m = re.exec(text);
    if (m) {
      var idx = m.index + (m[0].length - w.length);
      if (best.index === -1 || idx < best.index) best = { index: idx, word: w };
    }
  });
  return best;
}

function findMoney_(text) {
  var out = [];
  var m;
  MONEY_RE_.lastIndex = 0;
  while ((m = MONEY_RE_.exec(text)) !== null) {
    var cur = m[1] || m[4];
    var amt = m[2] || m[3];
    var value = toNumber_(amt);
    if (!(value > 0)) continue;
    var before = text.slice(Math.max(0, m.index - 30), m.index);
    out.push({
      index: m.index, value: value, currency: currencyCode_(cur),
      isBalance: BALANCE_HINT_RE_.test(before)
    });
  }
  return out;
}

var STOP_RE_ = /\s+(?:on|via|ref|refno|reference|using|for|with|at|by|from|to|thru|through|upi|imps|neft|rtgs|txn|avl|avbl|bal|is|was|has|have|had|been|into|towards|credited|debited|dated|date|-)\b|[.,;:()\n]|\s{2,}|$/i;
var NOT_MERCHANT_RE_ = /^(?:your|ur|a\/c|ac|acct|account|card|the|you|xx|\*+|x+\d*|\d+|bank|self|vpa|upi)\b/i;

function cleanMerchant_(s) {
  s = s.replace(/^(?:vpa|upi|merchant|m\/s\.?|ms\.?)\s+/i, '').trim();
  s = s.replace(/\s+/g, ' ').replace(/[-*\/]+$/, '').trim();
  return s.length > 40 ? s.slice(0, 40).trim() : s;
}

function findMerchant_(text, type, fromIndex) {
  // Only look after the amount: text before it is greetings and boilerplate.
  text = text.slice(fromIndex || 0);
  var preps = type === 'credit'
    ? ['sender', 'from', 'by', 'info', 'at', 'to']
    : ['at', 'to', 'towards', 'info', 'on', 'for'];
  var candidates = [];
  preps.forEach(function (p, rank) {
    var re = new RegExp('(?:^|\\s)' + p + '[:\\s]+', 'gi');
    var m;
    while ((m = re.exec(text)) !== null) {
      var rest = text.slice(m.index + m[0].length);
      var stop = STOP_RE_.exec(rest);
      var name = cleanMerchant_(rest.slice(0, stop ? stop.index : rest.length));
      if (name.length < 2 || NOT_MERCHANT_RE_.test(name)) continue;
      if (/^\d{1,2}[-\/ ]\w{2,3}[-\/ ]\d{2,4}/.test(name)) continue; // a date
      if (new RegExp('^(?:' + CURRENCY_ALT_ + ')\\s?\\d', 'i').test(name)) continue;
      candidates.push({ name: name, rank: rank, index: m.index });
    }
  });
  // UPI style references like "UPI/P2M/123456/SWIGGY"
  var upi = /UPI\/(?:P2[AM]\/)?\d*\/?([A-Za-z][A-Za-z0-9 .&'-]{1,30})/i.exec(text);
  if (upi) candidates.push({ name: cleanMerchant_(upi[1]), rank: 0.5, index: upi.index });
  // "... credited to the account ending xxxx4444" (transfer to another account)
  var acct = /credited to (?:the )?(?:beneficiary )?(?:a\/c|account)(?: no\.?)?(?: ending)?(?: in)?\s*[xX*]*(\d{3,6})\b/i.exec(text);
  if (acct && type === 'debit') candidates.push({ name: 'A/c ' + acct[1], rank: -1, index: acct.index });
  if (!candidates.length) return '';
  candidates.sort(function (a, b) { return a.rank - b.rank || a.index - b.index; });
  return candidates[0].name;
}

function findAccount_(text) {
  var m = /(?:a\/c|ac|acct|account|card)(?:\s*(?:no\.?|number|ending(?: in| with)?))?[\s:#]*(?:[xX*.]+\s?)?(\d{3,6})\b/i.exec(text) ||
          /ending(?: in| with)?\s*[xX*]*(\d{4})\b/i.exec(text) ||
          /[xX*]{2,}(\d{3,6})\b/.exec(text);
  return m ? m[1] : '';
}

/** Cuts a long email down to the part that describes the transaction. */
function focusWindow_(text) {
  var flat = String(text)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')   // markdown links
    .replace(/https?:\/\/\S+/g, ' ')            // bare URLs
    .replace(/\*+/g, '')                        // bold markers and masking stars
    .replace(/\|/g, ' ')                        // table borders
    .replace(/\s+/g, ' ').trim();
  if (flat.length <= 500) return flat;
  var d = wordIndex_(flat, DEBIT_WORDS_);
  var c = wordIndex_(flat, CREDIT_WORDS_);
  var idx = [d.index, c.index].filter(function (i) { return i >= 0; });
  if (!idx.length) return flat.slice(0, 500);
  var i = Math.min.apply(null, idx);
  return flat.slice(Math.max(0, i - 200), i + 300);
}

function detectType_(t) {
  var tiers = [[STRONG_DEBIT_, STRONG_CREDIT_], [WEAK_DEBIT_, WEAK_CREDIT_]];
  for (var i = 0; i < tiers.length; i++) {
    var d = wordIndex_(t, tiers[i][0]).index;
    var c = wordIndex_(t, tiers[i][1]).index;
    if (d === -1 && c === -1) continue;
    if (d === -1) return 'credit';
    if (c === -1) return 'debit';
    return d < c ? 'debit' : 'credit';
  }
  return null;
}

function parseTransaction(text) {
  if (!text) return null;
  var t = focusWindow_(text);
  if (IGNORE_RE_.test(t)) return null;

  var type = detectType_(t.replace(/\b(?:credit|debit)\s+card/gi, 'card'));
  if (!type) return null;

  var money = findMoney_(t);
  var main = money.filter(function (x) { return !x.isBalance; })[0];
  if (!main) return null;
  var bal = money.filter(function (x) { return x.isBalance; })[0];

  return {
    type: type,
    amount: main.value,
    currency: main.currency,
    merchant: findMerchant_(t, type, main.index),
    account: findAccount_(t),
    balance: bal ? bal.value : null
  };
}

if (typeof module !== 'undefined') module.exports = { parseTransaction: parseTransaction };
