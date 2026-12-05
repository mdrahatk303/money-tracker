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
