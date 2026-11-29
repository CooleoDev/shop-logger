# Shop Logger

Save product pages you're considering buying, tag them, and browse them later.

- **Website (PWA):** library, add screen, tags, import/export, settings. Published by GitHub Pages from this repository.
- **Chrome extension:** saves the current page with title, image, price and a full-page snapshot. Download the zip from the website's Help page.
- **Backend:** Supabase (Postgres with row-level security, file storage, one Edge Function for server-side page fetches).

## Layout

| Path | Contents |
| --- | --- |
| `shared/` | Code used by both the website and the extension: data access, URL normalization, product-data extraction, form components |
| `web/` | Website (Vite + React) |
| `extension/` | Chrome extension (Manifest V3) |
| `supabase/migrations/` | Database schema, security policies, storage bucket |
| `supabase/functions/fetch-meta/` | Edge Function; deploy together with a copy of `shared/extract.ts` |
| `.github/workflows/` | Site publishing and the daily database keep-alive |

## Commands

```
npm ci
npm test          # unit tests
npm run build     # website into dist/, extension into extension-dist/ + shop-logger-extension.zip
node tests/e2e/capture.mjs   # headless Chrome check of page reading and full-page snapshot
```

The Supabase URL and anon key in `shared/config.ts` are public by design; row-level security protects the data.
Only code lives in this repository; saved items, images and snapshots live in Supabase.
