# Rules for the AI building this

Pasted from the En Passant build spec (§1), which is the source of truth for implementation.

1. Build one milestone at a time (section 9). Stop when its tests pass and report what you built.
2. Write the tests for a module before or with the module. Never delete or weaken a test to make it pass.
3. If this spec does not cover a decision, ask. Do not invent features, endpoints or thresholds.
4. `src/lib/**` is pure TypeScript: no React, no DOM, except `engine/worker` and `db`.
5. TypeScript strict, no `any`. Validate all outside data with Zod.
6. No backend database, login, analytics or AI text generation in the MVP.
7. Coach text comes only from templates filled with verified Finding data.
8. Check current library docs before using an API. Pin exact versions.

## Project notes

- Stack: Next.js App Router, TypeScript strict, Tailwind CSS, chess.js, react-chessboard with a custom SVG
  arrow layer, Zustand, Dexie, Zod, Vitest, Playwright.
- Stockfish 19 Lite (single-threaded WASM) lives in `public/engine/` and runs in one Web Worker per tab.
- Tuneable numbers live in `src/lib/config.ts`. Bump `ANALYSIS_CONFIG.version` when rules, templates or
  opening data change so cached analyses re-run.
- UI stores live in `src/store/` (not `src/lib/`) so the pure-library rule holds.
- Coach explanations come only from verified `Finding` data via `src/lib/coach/templates.ts`. If a detector
  cannot prove a motif, use the safe fallback sentence. A wrong explanation is a release blocker.
- Run `npm run check` (typecheck, lint, unit tests) on every change. Run `npm run test:e2e` before finishing.
- Never weaken or delete tests to make them pass.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
