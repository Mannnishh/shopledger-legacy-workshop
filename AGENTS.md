# Repository Guidelines

## Project Structure & Module Organization

This repository is a small Express application with a static browser POS. `server.js` mounts API routes from `routes/` and serves `public/`. Browser assets are in `public/index.html`, `public/js/`, and `public/css/`. Business logic is split across CommonJS modules in `lib/` (orders, inventory, pricing, tax, coupons, ledger, reports, dates, invoice, and JSON storage). `config.js` holds shop, tax, inventory, and coupon settings. `data/db.json` is the local store; `docs/` contains diagrams.

## Build, Test, and Development Commands

- `npm start` runs the app on port 3000 by default; set `PORT` to override it.
- `node server.js` starts the same server directly.
- `node --test` runs the in-memory characterization tests in `test/`.
- `npm test` is a placeholder that exits with an error; use `node --test` for verification.

Dependencies are declared in `package.json`. Do not commit generated package-lock files or edit `data/db.json` as part of tests.

## Coding Style & Naming Conventions

Follow the existing CommonJS and Express patterns. Use two spaces for indentation, semicolons, and single-quoted JavaScript strings. Use `camelCase` for functions and variables, and descriptive lowercase filenames such as `inventory.js`. Keep route handlers thin and place reusable business rules in `lib/`. No formatter or linter is configured; match surrounding style.

## Testing Guidelines

Tests use Node's built-in `node:test`; keep cases in `test/` and use in-memory data. Never read or write `data/db.json` from a test. Name deliberate legacy or surprising behavior tests `CURRENT BEHAVIOUR`.

## Commit & Pull Request Guidelines

Recent commits use short, lowercase, imperative-style summaries (for example, `support hsn gst slabs and coupon maxDiscount caps`). Keep commit subjects concise and specific. Pull requests should explain the behavior change, list affected routes or modules, and include relevant UI screenshots for visible changes. Document verification steps and note any data or configuration impact.

## Security & Configuration Tips

Treat `data/db.json` as operational data. Keep credentials and deployment-specific settings out of source control; review `config.js` before exposing the app beyond a trusted local environment. Validate request data on the server and escape user-controlled values rendered in HTML.
