# Conventions for coding agents

This app was scaffolded by ai-app-factory. Follow these rules in every task.

## Stack
- Vite + React 19 + TypeScript (strict). No server: it builds to static files served by nginx.
- Tests: Vitest, files named `src/**/*.test.ts`, run with `npm test`. Type check: `npm run typecheck`.

## Layout
- `src/App.tsx` — top-level screen and simple state-based navigation (add a router only if the spec has many screens).
- `src/app.config.ts` — app name, tagline and colors from the product spec. Read, do not hard-code.
- `src/storage.ts` — the only place that touches localStorage. Create one store per data type with `createStore`.
- Put domain logic in plain `.ts` modules (pure functions) with unit tests next to them. Components stay thin.
- Styles in `src/app.css` using the CSS variables defined at the top (`--primary`, `--fg`, `--muted`, ...).

## Product rules
- UI copy is natural, polite Japanese. Dates in Japanese format (例: 2026年12月9日).
- Mobile first: works at 360px width, tap targets at least 44px, no horizontal scroll.
- Accessible: real buttons and labels, visible focus, color is never the only signal.
- Empty, loading and error states for every list and form.
- No analytics, trackers, external fonts or third-party network calls. Data stays on the device.
- Do not copy any third-party brand, text, icon or design.

## Don'ts
- Do not add heavy dependencies (UI kits, state libraries) without a clear need.
- Do not edit `Dockerfile`, `nginx.conf` or `.env*`.
