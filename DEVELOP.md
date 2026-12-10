# Developing Boxtrail

## Setup

You need [Node.js](https://nodejs.org) 20 or later (`.tool-versions` pins the
version used day to day).

```
npm install
```

## Everyday commands

| Command | What it does |
|---|---|
| `npm run dev` (or `npm run watch`) | Rebuilds `build/` whenever a source file changes |
| `npm run build` | Clean build of the extension into `build/`, with type checking |
| `npm run lint` | Type checks everything, including tests |
| `npm run eslint` | Lints JavaScript and TypeScript |
| `npm test` | Order-scraping tests, then the Vitest unit suite |
| `npm run package` | Builds and zips the extension as `boxtrail.zip` for the Chrome Web Store |

`npm run winpackage` does the packaging step on Windows.

## Trying your build in Chrome

1. Run `npm run dev`.
2. Open `chrome://extensions`, turn on **Developer mode**, click
   **Load unpacked** and choose the `build` folder.
3. After a rebuild, click the reload icon on Boxtrail's card, then reload
   the Amazon tab: content scripts only update when the page loads.

## Tests

Vitest unit tests live in `src/tests/unit`. Some tests read real Amazon pages that
users contributed to the original project. That data contains people's
orders, so it isn't public: those tests look for it in
`src/tests/azad_test_data` and skip when it isn't there.

## Where to start reading

- `src/js/inject.ts`: the content script on Amazon pages, and the entry point
  for scraping and showing reports.
- `src/js/background.ts`: the service worker that coordinates scrapes and
  relays messages.
- `src/js/control.ts`: the popup.
- `src/js/request.ts` and `src/js/cachestuff.ts`: fetching and caching.
- `src/js/order_list_page.ts`: reading order lists, including the incremental
  top-up.
- `src/js/table.ts` and `src/js/report_shell.ts`: the report page.

Order list pages and some detail pages are rendered by Amazon's JavaScript,
so they're loaded in hidden iframes (`src/js/iframe-worker.ts`) rather than
fetched directly.
