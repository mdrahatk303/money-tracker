# Money tracker

Personal finance tracker: an iPhone Home Screen web app (`web/`) backed by a Google Apps
Script (`apps-script/Code.gs`) bound to a Google Sheet in the owner's Google account.

## How it fits together
- `apps-script/Code.gs` is the whole backend in one file (the owner pastes it into the
  Apps Script editor, so keep it a single file):
  - `setup()` creates the Transactions / Rules / Config tabs, a secret token and a
    10-minute Gmail trigger.
  - `doPost` receives bank SMS from an iPhone Shortcuts automation and edits from the app;
    `doGet` lists transactions. Every request needs the token.
  - `scanGmail()` imports bank alert emails; `importOldEmails()` backfills 60 days.
  - The parser section at the bottom (`parseTransaction`) is plain JS with no Google
    services, so Node tests can run it.
- `web/` is a static PWA (no build step), published to GitHub Pages by
  `.github/workflows/pages.yml` on push to `main`:
  https://mdrahatk303.github.io/money-tracker/
  Raise `VERSION` in `web/sw.js` whenever anything in `web/` changes.
- Bank: HDFC Bank (alerts@hdfcbank.bank.in): UPI on RuPay credit card, debit card spends,
  reversals, IMPS transfers, UPI credits. Amazon refunds come from no-reply@amazonpay.in.
  Currency INR.

## Tests
    node tests/parser.test.js
    node tests/backend.test.js   # runs Code.gs against fake Google services
Run both before committing. Add a test case for every new bank message format.

## Rules
- The repo is public. Never commit real transaction data, account numbers, names, phone
  numbers, VPAs or the API token. Test fixtures use made-up values.
- Commits are authored by the owner, with Claude as co-author:
  - author: `Md Rahat Khan <45794188+mdrahatk303@users.noreply.github.com>`
  - end every commit message with
    `Co-Authored-By: Claude <noreply@anthropic.com>`
