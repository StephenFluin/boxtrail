# Boxtrail

Boxtrail is a Chrome extension that turns your Amazon order history into a
table you can sort, filter and download as CSV: for budgeting, expenses, tax
returns, or just finding out when you bought something.

It runs entirely in your browser. It reads your order pages while you're signed
in to Amazon, keeps a cache on your computer so later reports are fast, and
sends your data nowhere.

Boxtrail is an independent project. It is not affiliated with, endorsed by
or sponsored by Amazon. "Amazon" is a trademark of Amazon.com, Inc. or its
affiliates, used here only to describe the sites Boxtrail works with.

## Reports

Pick a report in the popup, then a period: the last 1, 2 or 3 months, or a
whole year.

| Report | One row per | Good for |
|---|---|---|
| Items | product line, with quantity, price and ASIN | finding what you bought |
| Orders | order, with total, shipping, tax, refunds and payment | totals and budgeting |
| Shipments | package, with delivery status and tracking | checking deliveries |
| Transactions | card charge or refund | matching your card statement |

The report replaces the Amazon page in that tab. Use **Back to Amazon** at the
top right to return. Sort by any column, filter rows, and check the totals at
the bottom. **Download CSV** saves every row that matches your filter, in your
sort order, for a spreadsheet.

### Options

- **Add totals row to CSV downloads** adds spreadsheet `SUBTOTAL` formulas.
- **Show invoice links** adds a column of invoice links (often missing on
  Amazon's side).
- **Show category in the Items report** looks up each product's category.
  Slower, because it opens each product page.
- **Show shipment and tracking columns.**
- **Slow down page loads** waits 2 to 5 seconds between page loads. Try it if
  Amazon starts showing errors or asking you to sign in partway through a
  report.

### Full history export

For the rare time you want everything, open **Options** in the popup, then
**Full history export**, and click **Start full export**. It builds the
report you've chosen for every year you've ordered in, and downloads the CSV
by itself when it finishes.

It is slow on purpose. A full history is thousands of page loads, so to keep
your account well clear of Amazon's rate limits it:

- loads about one page every 10 seconds (8 to 12, at random), whatever the
  **Slow down page loads** option says;
- rests for a minute or two every 40 to 60 pages;
- waits longer after each page that fails, up to 5 minutes;
- stops if 10 pages in a row fail, which means Amazon is refusing requests
  or has signed you out.

Expect around 100 to 150 orders an hour. Keep the Amazon tab open, ideally in
its own window (Chrome slows background tabs), and your computer awake. If
you stop it, or it stops itself, nothing is lost: pages already fetched are
cached, so starting again carries on from there.

## Install

Boxtrail isn't in the Chrome Web Store yet. To install it from source:

1. Install [Node.js](https://nodejs.org) 20 or later.
2. Clone this repository and run `npm install`, then `npm run build`.
3. Open `chrome://extensions`, turn on **Developer mode**, click
   **Load unpacked** and choose the `build` folder.
4. Pin Boxtrail from the extensions menu so its icon stays in the toolbar.

## How it works

The extension opens your Amazon order pages in the background, in the tab you
started the report from, and reads them the way you would. While it works, a
panel shows progress and how many pages came from Amazon versus the cache.

It fetches as little as it can:

- A past year's order list is read once and then kept.
- This year's list is read from the newest order down, stopping at the first
  order it already knows.
- An order's own pages (details, payments, tracking) are kept forever once the
  order is more than 60 days old, and refreshed daily before that, so delivery
  status and refunds stay current.

**Clear cache** in the popup forgets everything, if a report ever looks stale.

## Supported sites

amazon.com, .ca, .co.uk, .com.au, .com.mx, .de, .es, .fr, .in, .it, .co.jp,
.ae, .com.be, .ie, .nl and .sa. Some of these have seen far more testing than
others; Amazon's pages differ by country and change often.

## Troubleshooting

- **No year buttons in the popup:** open your orders page on an Amazon site,
  make sure you're signed in, and give it a few seconds.
- **Sign-in prompts or errors partway through:** sign out and back in to
  Amazon, then try again with **Slow down page loads** on.
- **Missing or out-of-date orders:** click **Clear cache** in the popup and
  run the report again.
- **One Amazon tab:** reports are most reliable with a single Amazon tab open.

To report a problem, open an issue with your Amazon site, the report and period
you chose, and what you expected. Please don't attach exported files or page
dumps: they contain your name, address and orders.

## Privacy

Boxtrail doesn't collect any data: it has no server, no account and no
analytics. Your orders are read in your browser, cached in your browser's
extension storage, and leave your computer only if you download a CSV and
share it. See [privacy.html](privacy.html).

## Development

See [DEVELOP.md](DEVELOP.md).

## Credits and license

Boxtrail is a modified version of
[Azad](https://github.com/philipmulcahy/azad) (Amazon Order History Reporter)
by Philip Mulcahy and contributors. Both are licensed under the
[Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for what has changed.
