// Run: node tests/parser.test.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ctx = { module: { exports: {} } };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/Parser.gs'), 'utf8'), ctx);
const { parseTransaction } = ctx.module.exports;

const cases = [
  // [text, expected subset or null]
  ['Rs.500.00 debited from A/c XX1234 on 05-12-26 to VPA swiggy@icici (UPI Ref No 123456789012). Not you? Call 1800',
    { type: 'debit', amount: 500, currency: 'INR', account: '1234', merchant: 'swiggy@icici' }],
  ['Dear Customer, your A/c XX5678 is credited with INR 85,000.00 on 01-Dec-26 by NEFT from ACME TECHNOLOGIES PVT LTD. Avl Bal INR 1,02,345.67',
    { type: 'credit', amount: 85000, currency: 'INR', account: '5678', balance: 102345.67 }],
  ['You have spent Rs 1,249.00 on your HDFC Bank Credit Card ending 4321 at AMAZON PAY INDIA on 2026-12-04:10:22:11. Avl limit: Rs 50,000',
    { type: 'debit', amount: 1249, account: '4321', merchant: 'AMAZON PAY INDIA' }],
  ['Sent Rs.250.00 From HDFC Bank A/C *9876 To ZEPTO MARKETPLACE On 04/12/26 Ref 433212345678',
    { type: 'debit', amount: 250, merchant: 'ZEPTO MARKETPLACE', account: '9876' }],
  ['Tk 1,500.00 has been withdrawn from your A/C **4455 at ATM DHANMONDI on 03-DEC-2026. Available Bal: Tk 23,410.50',
    { type: 'debit', amount: 1500, currency: 'BDT', merchant: 'ATM DHANMONDI', balance: 23410.5 }],
  ['You have received Tk 2,000 from 017XXXXXXXX. Ref: rent share. Balance Tk 5,600',
    { type: 'credit', amount: 2000, currency: 'BDT' }],
  ['Chase: Your $12.99 transaction with NETFLIX.COM was charged to card ending in 7788.',
    { type: 'debit', amount: 12.99, currency: 'USD', account: '7788' }],
  ['A refund of $45.20 from TARGET has been credited to your debit card ending 1122.',
    { type: 'credit', amount: 45.2, currency: 'USD', merchant: 'TARGET', account: '1122' }],
  ['Payment of Rs 3,000 received from Rahul via UPI.',
    { type: 'credit', amount: 3000, merchant: 'Rahul' }],
  ['AED 85.50 spent on your card XX3344 at CARREFOUR DXB on 05/12/2026. Available limit AED 9,914.50',
    { type: 'debit', amount: 85.5, currency: 'AED', merchant: 'CARREFOUR DXB' }],
  ['Your salary of INR 60,000 has been credited to a/c xx2211.',
    { type: 'credit', amount: 60000 }],
  // Not transactions
  ['123456 is your OTP for transaction of Rs 2,000 at AMAZON. Do not share.', null],
  ['Your credit card payment of Rs 4,500 is due on 10-Dec. Minimum due Rs 450.', null],
  ['Rs 1,000 will be debited from your a/c on 07-Dec towards SIP mandate.', null],
  ['Transaction of Rs 899 at MYNTRA declined due to insufficient funds.', null],
  ['Get a pre-approved personal loan of Rs 5,00,000! Apply now.', null],
  ['Hey are we still meeting for lunch tomorrow?', null],
];

let fail = 0;
for (const [text, want] of cases) {
  const got = parseTransaction(text);
  let ok;
  if (want === null) ok = got === null;
  else ok = got !== null && Object.keys(want).every(k => got[k] === want[k]);
  if (!ok) {
    fail++;
    console.log('FAIL:', text, '\n  want', want, '\n  got ', got);
  }
}
console.log(`${cases.length - fail}/${cases.length} passed`);
process.exit(fail ? 1 : 0);
