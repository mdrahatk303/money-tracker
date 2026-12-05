# Money: personal finance tracker

An iPhone Home Screen app that tracks spending, income and savings. Transactions come in
automatically from **bank SMS** (through an iPhone Shortcut) and **bank alert emails in Gmail**.
Everything is stored in a **Google Sheet in your own Google account**.

```
Bank SMS ──► iPhone Shortcut ──┐
                               ├──► Apps Script ──► Google Sheet ◄──► Money app (iPhone)
Gmail bank alerts (every 10 min)┘
```

| Folder | What it is |
|---|---|
| `apps-script/` | Backend: `Code.gs` (API, Gmail import, categories) and `Parser.gs` (reads bank messages) |
| `web/` | The iPhone app (a Home Screen web app that works offline) |
| `tests/` | `node tests/parser.test.js` and `node tests/backend.test.js` |

---

## Step 1: Google Sheet and backend (about 10 minutes)

1. Create a new Google Sheet (sheets.new) and name it **Money**.
2. Open **Extensions → Apps Script**.
3. Replace the contents of `Code.gs` with the contents of [`apps-script/Code.gs`](apps-script/Code.gs).
4. Click **+ → Script**, name it `Parser`, and paste in [`apps-script/Parser.gs`](apps-script/Parser.gs).
5. Click **Save**, choose `setup` in the function menu at the top and click **Run**.
   - Google asks for permissions (Sheets, Gmail read access, triggers). The warning
     "Google hasn't verified this app" appears because the script is your own: click
     **Advanced → Go to Money (unsafe)**. Only you run it, and data stays in your account.
6. The **Execution log** at the bottom shows your **secret token**. Copy it somewhere safe.
7. Click **Deploy → New deployment → ⚙ → Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone** (needed so the Shortcut and the app can reach it; the token protects it)
   - Click **Deploy** and copy the **Web app URL** (ends in `/exec`).

Your Sheet now has three tabs:
- **Transactions**: every transaction. You can edit it directly.
- **Rules**: keyword → category. The first matching keyword wins, so put specific ones higher.
- **Config**: default currency and the Gmail search used to find bank emails.

> If you change the script later: **Deploy → Manage deployments → ✏️ → Version: New version → Deploy**.
> The URL stays the same.

### Import past emails (optional)
Choose `importOldEmails` in the function menu and click **Run** to import the last 60 days of bank emails.

### Make Gmail import precise (recommended)
In the **Config** tab, add your bank's sender to `GMAIL_QUERY`, for example:
`from:(alerts@hdfcbank.net OR alerts@axisbank.com) (debited OR credited OR spent)`

---

## Step 2: Install the app on your iPhone

The `web/` folder has to be hosted at an HTTPS address. GitHub Pages is free:
1. Push this repository to GitHub.
2. **Settings → Pages → Build and deployment → Deploy from a branch**, choose `main` and the `/web`
   folder (or copy `web/` into a `docs/` folder and choose `/docs`).
3. On your iPhone, open the Pages URL in **Safari** → **Share** → **Add to Home Screen**.
4. Open **Money** from the Home Screen → **Settings**: paste the Web app URL and token → **Save & test connection**.

Use **Settings → Use demo data** to try the app before connecting anything.

---

## Step 3: Forward bank SMS automatically (iOS 17 or later)

1. Open the **Shortcuts** app → **Automation** → **+** → **Message**.
2. **Message Contains**: a word your bank's transaction SMS always include, for example `debited`.
   (Or set **Sender** to your bank if it is saved as a contact.)
3. Choose **Run Immediately** (and turn off **Notify When Run** if you like) → **Next** → **New Blank Automation**.
4. Add the action **Get Contents of URL**:
   - URL: `YOUR_WEB_APP_URL?token=YOUR_TOKEN`
   - Tap **▸** to expand: Method **POST**, Request Body **JSON**
   - Add a field: key `text`, type Text, value: tap **Shortcut Input** in the variables bar,
     then tap the inserted variable and choose **Content**.
5. Done. Repeat steps 1–4 with `credited` (and any other word your bank uses, such as `spent`).

Messages that aren't transactions (OTPs, "payment due" reminders, declined payments, offers)
are ignored automatically. When the same payment arrives by both SMS and email within
30 minutes, only one copy is kept.

---

## Using the app

- **Overview**: money in, money out, what you saved, and spending by category. Tap a
  category to see its transactions. Use ‹ › to switch months.
- **Activity**: all transactions, with search and a category filter.
- **Tap any transaction** to change its category. Leave **Always use this category for …**
  ticked and future transactions from that merchant are sorted automatically.
- **Add**: record cash or anything the bank didn't message you about. This also works offline
  and syncs later.
- Transactions in the **Transfers** category (moving money between your own accounts) are
  left out of the totals.

## Privacy

- Data lives only in your Google Sheet. The app talks directly to your own Apps Script.
- The token is the key to your data: don't share it. If it leaks, run `resetToken` in Apps
  Script, then update the app's Settings and your Shortcuts.
- The app stores a cache of recent months on your phone so it opens offline.

## Updating the app

After changing anything in `web/`, raise `VERSION` in `web/sw.js` so phones load the new files.
